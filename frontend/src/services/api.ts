import axios from 'axios';
import { useAppStore } from '../store/useAppStore';

const PROD_FALLBACK_API = 'https://kiranahub.onrender.com/api';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') ||
  (import.meta.env.DEV ? '/api' : PROD_FALLBACK_API);

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 30000,
  withCredentials: true,
});

const PUBLIC_ONBOARDING_PATHS = [
  '/auth/refresh',
  '/auth/login',
  '/auth/admin/login',
  '/auth/register',
  '/auth/otp',
  '/auth/forgot-password',
  '/health',
  '/wholesalers/register',
  '/wholesalers/upload-kyc',
  '/wholesalers/verify-kyc-refs',
  '/wholesalers/registration-lookup',
  '/wholesalers/status',
  '/wholesalers/documents',
  '/wholesalers/login',
  '/wholesalers/send-otp',
  '/wholesalers/verify-otp',
];

function isPublicOnboardingUrl(url: string): boolean {
  return PUBLIC_ONBOARDING_PATHS.some((p) => url.includes(p));
}

let refreshPromise: Promise<string | null> | null = null;

function isJwtExpiringSoon(token: string, bufferMs = 30_000): boolean {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return false;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const payload = JSON.parse(atob(base64)) as { exp?: number };
    if (!payload.exp) return false;
    return payload.exp * 1000 - Date.now() <= bufferMs;
  } catch {
    return false;
  }
}

async function refreshSessionToken(): Promise<string | null> {
  const { refreshToken } = useAppStore.getState();
  if (!refreshToken) return null;
  if (!refreshPromise) {
    refreshPromise = axios
      .post(
        `${API_BASE_URL}/auth/refresh`,
        { refreshToken },
        { withCredentials: true, timeout: 30000 }
      )
      .then((r) => {
        const { accessToken: nextAccess, refreshToken: nextRefresh } = r.data.data;
        const user = useAppStore.getState().user;
        if (user) {
          useAppStore.getState().setAuth({
            accessToken: nextAccess,
            refreshToken: nextRefresh,
            user,
          });
        }
        return nextAccess as string;
      })
      .catch((err) => {
        const st = err?.response?.status;
        if (st === 401 || st === 403) {
          useAppStore.getState().logout();
        }
        return null;
      })
      .finally(() => {
        refreshPromise = null;
      });
  }
  return refreshPromise;
}

api.interceptors.request.use(async (config) => {
  let state = useAppStore.getState();
  const url = String(config.url || '');
  const skipAuthRefresh = isPublicOnboardingUrl(url);
  if (!skipAuthRefresh && state.accessToken && state.refreshToken && isJwtExpiringSoon(state.accessToken, 60_000)) {
    await refreshSessionToken();
    state = useAppStore.getState();
  }
  if (state.accessToken && !url.includes('/wholesalers/register') && !url.includes('/wholesalers/upload-kyc')) {
    config.headers.Authorization = `Bearer ${state.accessToken}`;
  }
  if (config.timeout === 30000 || config.timeout === undefined) {
    if (url.includes('/upload')) {
      config.timeout = 90000;
    } else if (url.includes('/register') || url.includes('/export') || url.includes('/documents')) {
      config.timeout = 120000;
    } else if (
      url.includes('/auth/admin/login') ||
      url.includes('/auth/login') ||
      url.includes('/auth/otp') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/forgot-password') ||
      url.includes('/health')
    ) {
      config.timeout = 40000;
    }
  }
  config.headers['Accept-Language'] = state.language === 'hi' ? 'hi' : 'en';
  return config;
});

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    const url = String(original?.url || '');
    if (
      error.response?.status === 401 &&
      !original?._retry &&
      !isPublicOnboardingUrl(url) &&
      useAppStore.getState().refreshToken
    ) {
      original._retry = true;
      try {
        const newToken = await refreshSessionToken();
        if (newToken) {
          original.headers.Authorization = `Bearer ${newToken}`;
          return api(original);
        }
      } catch {
        // handled inside refreshSessionToken
      }
    }
    return Promise.reject(error);
  }
);

export interface ApiValidationErrorItem {
  field: string;
  message: string;
}

export function getApiErrors(err: unknown): ApiValidationErrorItem[] {
  const e = err as {
    response?: {
      data?: {
        errors?: ApiValidationErrorItem[];
        details?: Record<string, unknown>;
      };
    };
  };
  const data = e?.response?.data;
  if (Array.isArray(data?.errors) && data.errors.length > 0) {
    return data.errors.filter((item) => item && typeof item.message === 'string');
  }
  if (data?.details && typeof data.details === 'object' && !Array.isArray(data.details)) {
    const out: ApiValidationErrorItem[] = [];
    for (const [k, v] of Object.entries(data.details)) {
      if (Array.isArray(v) && v.length > 0 && typeof v[0] === 'string') {
        out.push({ field: k, message: v[0] });
      }
    }
    return out;
  }
  return [];
}

export function isTransientConnectionError(err: unknown): boolean {
  const e = err as { code?: string; response?: { status?: number }; message?: string };
  const status = e?.response?.status;
  return (
    e?.code === 'ECONNABORTED' ||
    String(e?.message || '').toLowerCase().includes('timeout') ||
    !e?.response ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

export function getApiError(err: unknown, fallback = 'Something went wrong'): string {
  const e = err as {
    code?: string;
    response?: {
      status?: number;
      data?: {
        message?: string;
        errors?: ApiValidationErrorItem[];
      };
    };
    message?: string;
  };
  if (e?.code === 'ECONNABORTED' || String(e?.message || '').toLowerCase().includes('timeout')) {
    return 'Request timed out while waiting for the authentication server (cold start or slow network). Please retry.';
  }
  if (!e?.response) {
    return 'Unable to connect to authentication server. Please verify your network connection and retry.';
  }
  const st = e.response.status;
  if (st === 502 || st === 503 || st === 504) {
    return e?.response?.data?.message || 'Authentication service is temporarily unavailable. Please retry in a moment.';
  }
  const structuredErrors = getApiErrors(err);
  if (structuredErrors.length > 0) {
    const baseMsg = e?.response?.data?.message;
    if (baseMsg && baseMsg !== 'Validation failed') return baseMsg;
    return structuredErrors.map((it) => (it.field ? `${it.field}: ${it.message}` : it.message)).join(' • ');
  }
  return e?.response?.data?.message || e?.message || fallback;
}

export async function syncLanguagePreference(language: 'en' | 'hi'): Promise<void> {
  if (!useAppStore.getState().accessToken) return;
  try {
    await api.patch('/users/language', { language });
  } catch {
    // Non-blocking account sync
  }
}
