import axios from 'axios';
import { useAppStore } from '../store/useAppStore';

const PROD_FALLBACK_API = 'https://kiranahub.onrender.com/api';

export const API_BASE_URL =
  import.meta.env.VITE_API_BASE_URL?.trim().replace(/\/+$/, '') ||
  (import.meta.env.DEV ? '/api' : PROD_FALLBACK_API);

export const api = axios.create({
  baseURL: API_BASE_URL,
  timeout: 15000,
  withCredentials: true,
});

api.interceptors.request.use((config) => {
  const state = useAppStore.getState();
  if (state.accessToken) {
    config.headers.Authorization = `Bearer ${state.accessToken}`;
  }
  config.headers['Accept-Language'] = state.language === 'hi' ? 'hi' : 'en';
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

api.interceptors.response.use(
  (res) => res,
  async (error) => {
    const original = error.config;
    if (error.response?.status === 401 && !original?._retry && useAppStore.getState().refreshToken) {
      original._retry = true;
      try {
        if (!refreshPromise) {
          refreshPromise = axios
            .post(
              `${API_BASE_URL}/auth/refresh`,
              { refreshToken: useAppStore.getState().refreshToken },
              { withCredentials: true }
            )
            .then((r) => {
              const { accessToken, refreshToken } = r.data.data;
              const user = useAppStore.getState().user;
              if (user) {
                useAppStore.getState().setAuth({ accessToken, refreshToken, user });
              }
              return accessToken as string;
            })
            .catch(() => {
              useAppStore.getState().logout();
              return null;
            })
            .finally(() => {
              refreshPromise = null;
            });
        }
        const newToken = await refreshPromise;
        if (newToken) {
          original.headers.Authorization = `Bearer ${newToken}`;
          return api(original);
        }
      } catch {
        useAppStore.getState().logout();
      }
    }
    return Promise.reject(error);
  }
);

export function getApiError(err: unknown, fallback = 'Something went wrong'): string {
  const e = err as { response?: { data?: { message?: string } }; message?: string };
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
