import React, { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Phone,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api, getApiError, isTransientConnectionError } from '../../services/api';
import { AuthUser, useAppStore } from '../../store/useAppStore';
import { isAuthorizedAdminUser } from '../../utils/portal';
import { Button } from '../../components/ui/Primitives';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { useLanguage } from '../../hooks/useLanguage';

type AuthMethod = 'password' | 'otp';
type ViewMode = 'login' | 'forgot';
type OtpStage =
  | 'idle'
  | 'generating'
  | 'generated'
  | 'fetching'
  | 'detected'
  | 'verifying'
  | 'success'
  | 'redirecting'
  | 'error';

const SUPER_ADMIN_MOBILE = '8319955741';
const ADMIN_TRUSTED_MOBILE_KEY = 'rashanhub_admin_trusted_mobile';
const ADMIN_REMEMBER_PREF_KEY = 'rashanhub_admin_remember_pref';

const ROLE_LANDING_TAB: Record<string, string> = {
  super_admin: 'overview',
  admin: 'overview',
  operations_manager: 'b2c-orders',
  finance_manager: 'settlements',
  verification_officer: 'seller-verification',
  support_manager: 'reviews-complaints',
  analyst: 'reports-analytics',
};

function resolveLandingTab(user: AuthUser): string {
  const perms = Array.isArray(user?.adminPermissions) ? user.adminPermissions : [];
  const roleKey = user?.adminStaffRole || user?.activeRole || '';
  const preferred = ROLE_LANDING_TAB[roleKey];
  if (preferred) return preferred;
  if (perms.includes('dashboard.view')) return 'overview';
  if (perms.includes('orders.view')) return 'b2c-orders';
  if (perms.includes('reports.view')) return 'reports-analytics';
  return 'overview';
}

export function AdminLoginPage() {
  const { t, isHindi } = useLanguage();
  const { setAuth, user, accessToken, logout } = useAppStore();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const STAGE_TEXT: Record<OtpStage, string> = {
    idle: '',
    generating: t('admin:login.stages.generating'),
    generated: t('admin:login.stages.generated'),
    fetching: t('admin:login.stages.fetching'),
    detected: t('admin:login.stages.detected'),
    verifying: t('admin:login.stages.verifying'),
    success: t('admin:login.stages.success'),
    redirecting: t('admin:login.stages.redirecting'),
    error: t('admin:login.stages.error'),
  };

  const [viewMode, setViewMode] = useState<ViewMode>('login');
  const [method, setMethod] = useState<AuthMethod>('password');
  const [mobile, setMobile] = useState(() => {
    try {
      const pref = localStorage.getItem(ADMIN_REMEMBER_PREF_KEY);
      if (pref === 'false') return '';
      return localStorage.getItem(ADMIN_TRUSTED_MOBILE_KEY) || '';
    } catch {
      return '';
    }
  });
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberDevice, setRememberDevice] = useState(() => {
    try {
      return localStorage.getItem(ADMIN_REMEMBER_PREF_KEY) !== 'false';
    } catch {
      return true;
    }
  });

  // Backend readiness pre-warm status
  const [serverWarmState, setServerWarmState] = useState<'checking' | 'ready' | 'unavailable'>('checking');

  // OTP state
  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSent, setOtpSent] = useState(false);
  const [otpSessionId, setOtpSessionId] = useState<string>('');
  const [resendCooldown, setResendCooldown] = useState(0);
  const [otpExpirySeconds, setOtpExpirySeconds] = useState(0);
  const [devOtpDisplay, setDevOtpDisplay] = useState('');
  const [isDevTestMode, setIsDevTestMode] = useState(false);
  const [otpStage, setOtpStage] = useState<OtpStage>('idle');

  // Forgot password state
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Feedback & loading
  const [loading, setLoading] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);
  const [error, setError] = useState(() =>
    searchParams.get('reason') === 'session_expired'
      ? 'Session expired. Please authenticate again.'
      : ''
  );
  const [recoverableAuthErr, setRecoverableAuthErr] = useState(false);
  const [retryKind, setRetryKind] = useState<'password' | 'otp_request' | 'otp_verify' | null>(null);
  const [success, setSuccess] = useState('');

  const otpRefs = useRef<Array<HTMLInputElement | null>>([]);
  const otpRequestInFlightRef = useRef(false);
  const verifyInFlightRef = useRef(false);
  const passwordLoginInFlightRef = useRef(false);
  const timersRef = useRef<number[]>([]);

  // Redirect already-authenticated admins directly to dashboard (unless explicitly handling expired session)
  useEffect(() => {
    if (searchParams.get('reason') === 'session_expired') {
      logout();
      return;
    }
    if (user && accessToken && isAuthorizedAdminUser(user)) {
      const tab = resolveLandingTab(user);
      navigate(`/admin?tab=${tab}`, { replace: true });
    }
  }, [user, accessToken, navigate, searchParams, logout]);

  // Pre-warm production authentication server immediately on login page mount
  useEffect(() => {
    let active = true;
    setServerWarmState('checking');
    api
      .get('/health', { timeout: 35000 })
      .then(() => {
        if (active) setServerWarmState('ready');
      })
      .catch(() => {
        if (active) setServerWarmState('unavailable');
      });
    return () => {
      active = false;
    };
  }, []);

  const scheduleTimeout = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  const clearScheduledTimers = () => {
    for (const id of timersRef.current) {
      window.clearTimeout(id);
    }
    timersRef.current = [];
  };

  useEffect(() => {
    return () => {
      clearScheduledTimers();
    };
  }, []);

  // Resend 60s countdown timer
  useEffect(() => {
    if (resendCooldown <= 0) return;
    const t = window.setInterval(() => setResendCooldown((s) => Math.max(0, s - 1)), 1000);
    return () => window.clearInterval(t);
  }, [resendCooldown]);

  // 5-minute OTP expiration timer
  useEffect(() => {
    if (otpExpirySeconds <= 0) return;
    const t = window.setInterval(() => {
      setOtpExpirySeconds((s) => Math.max(0, s - 1));
    }, 1000);
    return () => window.clearInterval(t);
  }, [otpExpirySeconds]);

  useEffect(() => {
    if (otpSent && otpExpirySeconds === 0 && otpStage !== 'success' && otpStage !== 'redirecting' && otpStage !== 'verifying') {
      setOtpStage('error');
      setError(t('admin:login.otpExpired'));
    }
  }, [otpSent, otpExpirySeconds, otpStage, t]);

  const cleanMobile = mobile.replace(/\D/g, '').slice(0, 10);
  const isValidMobile = /^[6-9]\d{9}$/.test(cleanMobile);

  const resetMessages = () => {
    setError('');
    setSuccess('');
    setRecoverableAuthErr(false);
    setRetryKind(null);
  };

  const resetOtpState = () => {
    clearScheduledTimers();
    setOtpDigits(['', '', '', '', '', '']);
    setOtpSent(false);
    setOtpSessionId('');
    setResendCooldown(0);
    setOtpExpirySeconds(0);
    setDevOtpDisplay('');
    setIsDevTestMode(false);
    setOtpStage('idle');
    verifyInFlightRef.current = false;
    otpRequestInFlightRef.current = false;
  };

  const completeAdminAuth = (data: { accessToken: string; refreshToken: string; user: AuthUser }) => {
    const roles = Array.isArray(data?.user?.roles) ? data.user.roles : [];
    const perms = Array.isArray(data?.user?.adminPermissions) ? data.user.adminPermissions : [];
    const isAdminUser =
      roles.includes('super_admin') ||
      roles.includes('admin') ||
      data?.user?.activeRole === 'super_admin' ||
      data?.user?.activeRole === 'admin' ||
      perms.length > 0;
    if (!isAdminUser) {
      setOtpStage('error');
      setError(
        isHindi
          ? 'लॉगिन विफल: यह पोर्टल केवल सत्यापित प्रशासकों और स्टाफ के लिए सीमित है।'
          : 'Login failed: This portal is restricted to verified Administrators and Staff.'
      );
      verifyInFlightRef.current = false;
      return;
    }

    try {
      localStorage.setItem(ADMIN_REMEMBER_PREF_KEY, String(rememberDevice));
      if (rememberDevice) {
        localStorage.setItem(ADMIN_TRUSTED_MOBILE_KEY, data.user.mobile);
      } else {
        localStorage.removeItem(ADMIN_TRUSTED_MOBILE_KEY);
      }
    } catch {
      // ignore storage errors
    }

    setAuth({ accessToken: data.accessToken, refreshToken: data.refreshToken, user: data.user });
    setServerWarmState('ready');
    setOtpStage('success');
    setSuccess(`${t('admin:login.stages.success')} ${t('admin:login.stages.redirecting')}`);
    const tab = resolveLandingTab(data.user);

    scheduleTimeout(() => {
      setOtpStage('redirecting');
      navigate(`/admin?tab=${tab}`, { replace: true });
    }, 250);
  };

  const verifyOtpAndLogin = async (
    codeOverride?: string,
    sessionOverride?: string,
    mobileOverride?: string
  ) => {
    if (verifyInFlightRef.current) return;
    const targetMobile = (mobileOverride ?? cleanMobile).replace(/\D/g, '').slice(0, 10);
    const code = codeOverride ?? otpDigits.join('');
    const sessId = sessionOverride ?? otpSessionId;

    if (!/^[6-9]\d{9}$/.test(targetMobile)) {
      setError(t('common:states.invalidMobile'));
      return;
    }
    if (code.length !== 6) {
      setError(isHindi ? 'कृपया OTP के सभी 6 अंक दर्ज करें।' : 'Please enter all 6 digits of the OTP.');
      return;
    }

    verifyInFlightRef.current = true;
    resetMessages();
    setOtpStage('verifying');
    setLoading(true);
    try {
      const res = await api.post(
        '/auth/admin/login',
        {
          mobile: targetMobile,
          otpCode: code,
          ...(sessId ? { otpSessionId: sessId } : {}),
          rememberDevice,
        },
        { timeout: 40000 }
      );
      completeAdminAuth(res.data.data);
    } catch (err) {
      verifyInFlightRef.current = false;
      setOtpStage('error');
      const transient = isTransientConnectionError(err);
      setRecoverableAuthErr(transient);
      if (transient) setRetryKind('otp_verify');
      const e = err as { response?: { data?: { code?: string; message?: string } } };
      const codeKey = e?.response?.data?.code;
      if (codeKey === 'OTP_EXPIRED') {
        setError(t('admin:login.otpExpired'));
      } else if (codeKey === 'INVALID_OTP') {
        setError(isHindi ? 'अमान्य OTP। कृपया 6 अंकों का कोड जांचें और पुनः प्रयास करें।' : 'Invalid OTP. Please verify the 6-digit code and try again.');
      } else {
        setError(getApiError(err, t('admin:login.stages.error')));
      }
    } finally {
      setLoading(false);
    }
  };

  const handleRequestOtp = async (purpose: 'login' | 'forgot_password', mobileOverride?: string) => {
    if (otpRequestInFlightRef.current) return;
    const targetMobile = (mobileOverride ?? cleanMobile).replace(/\D/g, '').slice(0, 10);
    if (!/^[6-9]\d{9}$/.test(targetMobile)) {
      setError(t('common:states.invalidMobile'));
      return;
    }

    clearScheduledTimers();
    otpRequestInFlightRef.current = true;
    verifyInFlightRef.current = false;
    resetMessages();
    setSendingOtp(true);
    setDevOtpDisplay('');
    setIsDevTestMode(false);
    setOtpDigits(['', '', '', '', '', '']);
    setOtpStage('generating');

    try {
      const res = await api.post(
        '/auth/otp/request',
        {
          mobile: targetMobile,
          purpose,
          portal: 'admin',
        },
        { timeout: 40000 }
      );
      const payload = res.data.data as {
        otpSessionId?: string;
        expiresInSeconds?: number;
        resendCooldownSeconds?: number;
        isDevTestMode?: boolean;
        devOtp?: string;
      };

      const sessId = payload.otpSessionId || '';
      setServerWarmState('ready');
      setOtpSessionId(sessId);
      setOtpSent(true);
      setResendCooldown(payload.resendCooldownSeconds ?? 60);
      setOtpExpirySeconds(payload.expiresInSeconds ?? 300);
      setOtpStage('generated');
      setSuccess(t('admin:login.stages.generated'));

      // DEVELOPMENT / TEST MODE ONLY: backend explicitly sends devOtp only when NODE_ENV !== 'production' && OTP_MODE === 'mock'
      if (payload.isDevTestMode && payload.devOtp && /^\d{6}$/.test(payload.devOtp)) {
        const devCode = payload.devOtp;
        setIsDevTestMode(true);
        setDevOtpDisplay(devCode);

        scheduleTimeout(() => {
          setOtpStage('fetching');
          scheduleTimeout(() => {
            setOtpStage('detected');
            setOtpDigits(devCode.split(''));
            if (purpose === 'login') {
              scheduleTimeout(() => {
                void verifyOtpAndLogin(devCode, sessId, targetMobile);
              }, 300);
            }
          }, 260);
        }, 260);
      } else {
        // Production SMS Mode: focus first OTP box cleanly for manual entry (no OTP exposed)
        scheduleTimeout(() => otpRefs.current[0]?.focus(), 80);
      }
    } catch (err) {
      setOtpStage('error');
      const transient = isTransientConnectionError(err);
      setRecoverableAuthErr(transient);
      if (transient) setRetryKind('otp_request');
      setError(getApiError(err, isHindi ? 'OTP डिलीवरी विफल। कृपया पुनः प्रयास करें।' : 'OTP delivery failed. Please retry or use password login.'));
    } finally {
      otpRequestInFlightRef.current = false;
      setSendingOtp(false);
    }
  };

  const handleSelectOtpTab = () => {
    const targetMobile = isValidMobile ? cleanMobile : SUPER_ADMIN_MOBILE;
    if (!isValidMobile) {
      setMobile(SUPER_ADMIN_MOBILE);
    }
    setMethod('otp');
    resetOtpState();
    resetMessages();
    void handleRequestOtp('login', targetMobile);
  };

  const handlePasswordLogin = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (passwordLoginInFlightRef.current || loading) return;
    resetMessages();
    if (!isValidMobile) {
      setError(t('common:states.invalidMobile'));
      return;
    }
    if (password.length < 6) {
      setError(isHindi ? 'कृपया अपना पासवर्ड दर्ज करें (न्यूनतम 6 अक्षर)।' : 'Please enter your administrator password (minimum 6 characters).');
      return;
    }
    passwordLoginInFlightRef.current = true;
    setLoading(true);
    try {
      const res = await api.post(
        '/auth/admin/login',
        {
          mobile: cleanMobile,
          password,
          rememberDevice,
        },
        { timeout: 40000 }
      );
      completeAdminAuth(res.data.data);
    } catch (err) {
      const transient = isTransientConnectionError(err);
      setRecoverableAuthErr(transient);
      if (transient) setRetryKind('password');
      setError(getApiError(err, isHindi ? 'लॉगिन विफल रहा। मोबाइल नंबर और पासवर्ड जांचें।' : 'Invalid mobile number or password.'));
    } finally {
      passwordLoginInFlightRef.current = false;
      setLoading(false);
    }
  };

  const handleOtpDigitChange = (idx: number, raw: string) => {
    const digit = raw.replace(/\D/g, '').slice(-1);
    const next = [...otpDigits];
    next[idx] = digit;
    setOtpDigits(next);

    if (digit && idx < 5) {
      otpRefs.current[idx + 1]?.focus();
    }

    const joined = next.join('');
    if (viewMode === 'login' && method === 'otp' && joined.length === 6 && !verifyInFlightRef.current) {
      void verifyOtpAndLogin(joined);
    }
  };

  const handleOtpKeyDown = (idx: number, e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
      otpRefs.current[idx - 1]?.focus();
    }
  };

  const handleOtpPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6);
    if (!pasted) return;
    e.preventDefault();
    const next = ['', '', '', '', '', ''];
    for (let i = 0; i < pasted.length; i++) next[i] = pasted[i];
    setOtpDigits(next);
    otpRefs.current[Math.min(5, pasted.length)]?.focus();
    if (viewMode === 'login' && method === 'otp' && pasted.length === 6 && !verifyInFlightRef.current) {
      void verifyOtpAndLogin(pasted);
    }
  };

  const handleForgotReset = async (e: React.FormEvent) => {
    e.preventDefault();
    resetMessages();
    const code = otpDigits.join('');
    if (!isValidMobile) {
      setError(t('common:states.invalidMobile'));
      return;
    }
    if (code.length !== 6) {
      setError(isHindi ? 'पहले 6 अंकों का OTP दर्ज करें।' : 'Enter the 6-digit OTP first.');
      return;
    }
    if (newPassword.length < 8) {
      setError(isHindi ? 'नया पासवर्ड कम से कम 8 अक्षरों का होना चाहिए।' : 'New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError(isHindi ? 'नया पासवर्ड और पुष्टि पासवर्ड मेल नहीं खाते।' : 'New password and confirm password do not match.');
      return;
    }
    setLoading(true);
    try {
      await api.post('/auth/forgot-password', {
        mobile: cleanMobile,
        otpCode: code,
        newPassword,
      });
      resetOtpState();
      setNewPassword('');
      setConfirmPassword('');
      setPassword('');
      setViewMode('login');
      setMethod('password');
      setSuccess(isHindi ? 'पासवर्ड अपडेट हो गया। अपने नए पासवर्ड से साइन इन करें।' : 'Password updated & active sessions rotated. Sign in with your new password.');
    } catch (err) {
      setError(getApiError(err, isHindi ? 'पासवर्ड रीसेट नहीं हो सका। अपना OTP जांचें।' : 'Could not reset password. Verify your OTP and try again.'));
    } finally {
      setLoading(false);
    }
  };

  const formatTimer = (secs: number) => {
    const m = Math.floor(secs / 60);
    const s = secs % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const stageProgressPct: Record<OtpStage, number> = {
    idle: 0,
    generating: 20,
    generated: 40,
    fetching: 60,
    detected: 75,
    verifying: 90,
    success: 100,
    redirecting: 100,
    error: 0,
  };

  return (
    <div
      className="min-h-screen w-full relative flex items-center justify-center py-5 px-3 sm:p-6 overflow-x-hidden overflow-y-auto bg-slate-50 text-slate-900"
      style={{
        backgroundImage: `url('/images/admin-auth-bg.jpg')`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      {/* Light Daylight White + Mouse-Responsive Sky Blue & Gold Overlay */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(640px circle at var(--rh-page-x, 50%) var(--rh-page-y, 45%), rgba(248, 203, 70, 0.12) 0%, rgba(219, 234, 254, 0.55) 45%, rgba(226, 232, 240, 0.85) 100%)',
        }}
      />

      {/* Centered Light-Theme Glassmorphism Authentication Card */}
      <div className="relative z-10 w-full max-w-md">
        <div className="flex justify-end mb-2.5">
          <LanguageSwitcher />
        </div>
        <div
          data-rh-glow="card"
          className="rh-card-interactive backdrop-blur-2xl bg-gradient-to-b from-white/95 via-white/90 to-blue-50/85 border border-white rounded-3xl shadow-[0_24px_70px_rgba(30,58,138,0.12)] ring-1 ring-slate-200/70 p-6 sm:p-8 text-slate-900"
        >
          {/* Header & RasahanHub Brand */}
          <div className="flex flex-col items-center text-center space-y-2.5 mb-6">
            <div className="relative flex items-center justify-center px-4 py-2 rounded-2xl bg-blue-50/70 border border-blue-100 shadow-xs">
              <img
                src="/images/rashanhub-logo.png"
                alt="RashanHub"
                className="h-12 w-auto object-contain drop-shadow-sm"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            </div>
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200 text-[11px] font-semibold tracking-wide text-blue-700">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />
              <span>{t('admin:login.portalBadge')}</span>
              <span
                className={`ml-1 inline-block w-2 h-2 rounded-full ${
                  serverWarmState === 'ready'
                    ? 'bg-emerald-500'
                    : serverWarmState === 'checking'
                    ? 'bg-amber-400 animate-pulse'
                    : 'bg-rose-500'
                }`}
                title={
                  serverWarmState === 'ready'
                    ? 'Authentication server connected'
                    : serverWarmState === 'checking'
                    ? 'Connecting to authentication server...'
                    : 'Authentication server unreachable — click Retry when logging in'
                }
              />
            </div>
            <div>
              <h1 className="text-2xl font-black tracking-tight text-slate-900">{t('admin:brand.title')}</h1>
              <p className="text-xs text-slate-500 mt-0.5 font-medium">{t('admin:login.subheading')}</p>
            </div>
          </div>

          {/* Alerts */}
          {error && (
            <div
              role="alert"
              className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 space-y-2 font-medium"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
                <span className="flex-1">{error}</span>
              </div>
              {recoverableAuthErr && retryKind && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={loading || sendingOtp}
                    onClick={() => {
                      if (retryKind === 'password') void handlePasswordLogin();
                      else if (retryKind === 'otp_request') void handleRequestOtp('login');
                      else if (retryKind === 'otp_verify') void verifyOtpAndLogin();
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-bold disabled:opacity-60"
                  >
                    <RefreshCw className="w-3 h-3" />
                    {isHindi ? 'पुनः प्रयास करें' : 'Retry Request'}
                  </button>
                </div>
              )}
            </div>
          )}

          {success && otpStage === 'idle' && (
            <div
              role="status"
              className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-700 flex items-start gap-2 font-medium"
            >
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              <span>{success}</span>
            </div>
          )}

          {/* Smooth Auto-OTP Status Progress Banner */}
          {otpStage !== 'idle' && otpStage !== 'error' && (
            <div className="mb-4 p-3 rounded-2xl bg-blue-50/90 border border-blue-200 space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs font-bold text-blue-900">
                <span className="flex items-center gap-2">
                  {otpStage === 'success' || otpStage === 'redirecting' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : (
                    <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                  )}
                  <span>{STAGE_TEXT[otpStage]}</span>
                </span>
                <span className="text-[11px] font-semibold text-blue-700">{stageProgressPct[otpStage]}%</span>
              </div>
              <div className="w-full h-1.5 rounded-full bg-blue-100 overflow-hidden">
                <div
                  className="h-full bg-blue-600 transition-all duration-300 rounded-full"
                  style={{ width: `${stageProgressPct[otpStage]}%` }}
                />
              </div>
            </div>
          )}

          {/* DEVELOPMENT / TEST MODE Dynamic OTP Indicator (Rendered only when backend explicitly issues devOtp in mock mode) */}
          {isDevTestMode && devOtpDisplay && (
            <div className="mb-4 p-3 rounded-2xl bg-amber-50 border border-amber-300 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-amber-600 shrink-0" />
                <div>
                  <p className="text-[10px] font-extrabold uppercase tracking-wider text-amber-800">
                    {t('admin:login.devBadge')}
                  </p>
                  <p className="text-xs text-amber-900 font-medium">
                    {isHindi ? 'सत्र का जनरेट किया गया OTP' : 'Generated Session OTP'}
                  </p>
                </div>
              </div>
              <span className="px-3 py-1 rounded-xl bg-white border border-amber-300 font-mono text-sm font-black tracking-widest text-amber-950 shadow-xs">
                {devOtpDisplay}
              </span>
            </div>
          )}

          {viewMode === 'login' ? (
            <>
              {/* Dual Authentication Method Switcher */}
              <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-slate-100 border border-slate-200 mb-5">
                <button
                  type="button"
                  onClick={() => {
                    setMethod('password');
                    resetOtpState();
                    resetMessages();
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
                    method === 'password'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  {t('admin:login.methodPassword')}
                </button>
                <button
                  type="button"
                  onClick={handleSelectOtpTab}
                  className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold transition-all ${
                    method === 'otp'
                      ? 'bg-blue-600 text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  {t('admin:login.methodOtp')}
                </button>
              </div>

              {/* METHOD A: Phone Number + Password */}
              {method === 'password' && (
                <form onSubmit={handlePasswordLogin} className="space-y-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      {t('admin:login.mobileLabel')}
                    </label>
                    <div className="relative flex items-center">
                      <span className="absolute left-3.5 text-xs font-bold text-slate-500 select-none flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-blue-600" /> +91
                      </span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder={t('customer:auth.mobilePlaceholder')}
                        autoComplete="username"
                        required
                        className="w-full pl-16 pr-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                      />
                    </div>
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600">
                        {t('admin:login.passwordLabel')}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          resetMessages();
                          resetOtpState();
                          setViewMode('forgot');
                        }}
                        className="text-[11px] font-semibold text-blue-600 hover:text-blue-700 hover:underline"
                      >
                        {t('admin:login.forgotPassword')}
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        type={showPassword ? 'text' : 'password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={t('customer:auth.passwordPlaceholder')}
                        autoComplete="current-password"
                        required
                        className="w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((s) => !s)}
                        aria-label={showPassword ? 'Hide password' : 'Show password'}
                        className="absolute right-3 top-2.5 text-slate-400 hover:text-slate-700"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <label className="flex items-center gap-2 text-xs text-slate-600 select-none cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberDevice}
                      onChange={(e) => setRememberDevice(e.target.checked)}
                      className="rounded border-slate-300 bg-white text-blue-600 focus:ring-blue-500"
                    />
                    <span>{t('admin:login.rememberDevice')}</span>
                  </label>

                  <Button
                    type="submit"
                    loading={loading}
                    className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md shadow-blue-600/20"
                  >
                    <Lock className="w-4 h-4" />
                    {t('admin:login.signInBtn')}
                  </Button>
                </form>
              )}

              {/* METHOD B: Phone Number + Auto-OTP */}
              {method === 'otp' && (
                <div className="space-y-4">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1.5">
                      {t('admin:login.mobileLabel')}
                    </label>
                    <div className="flex gap-2">
                      <div className="relative flex-1 flex items-center">
                        <span className="absolute left-3.5 text-xs font-bold text-slate-500 select-none flex items-center gap-1">
                          <Phone className="w-3.5 h-3.5 text-blue-600" /> +91
                        </span>
                        <input
                          type="tel"
                          inputMode="numeric"
                          maxLength={10}
                          value={mobile}
                          onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                          placeholder={t('customer:auth.mobilePlaceholder')}
                          className="w-full pl-16 pr-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm font-semibold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20"
                        />
                      </div>
                      <Button
                        type="button"
                        size="sm"
                        loading={sendingOtp}
                        disabled={resendCooldown > 0}
                        onClick={() => void handleRequestOtp('login')}
                        className="shrink-0 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white"
                      >
                        {otpSent ? (resendCooldown > 0 ? `${resendCooldown}s` : t('admin:login.resendOtpBtn')) : t('admin:login.sendOtpBtn')}
                      </Button>
                    </div>
                  </div>

                  <div className="space-y-3 pt-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-bold uppercase tracking-wider text-slate-600">
                        {isHindi ? '6-अंकों का सत्यापन OTP' : '6-Digit Verification OTP'}
                      </span>
                      <span className={`font-mono font-semibold ${otpExpirySeconds > 0 && otpExpirySeconds < 60 ? 'text-rose-600' : 'text-blue-600'}`}>
                        {otpSent
                          ? otpExpirySeconds > 0
                            ? `${isHindi ? 'समाप्ति:' : 'Expires in'} ${formatTimer(otpExpirySeconds)}`
                            : t('admin:login.otpExpired')
                          : isHindi ? 'OTP की प्रतीक्षा' : 'Waiting for OTP'}
                      </span>
                    </div>

                    <div className="grid grid-cols-6 gap-2">
                      {otpDigits.map((digit, idx) => (
                        <input
                          key={idx}
                          ref={(el) => {
                            otpRefs.current[idx] = el;
                          }}
                          type="text"
                          inputMode="numeric"
                          maxLength={1}
                          value={digit}
                          onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                          onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                          onPaste={handleOtpPaste}
                          aria-label={`OTP digit ${idx + 1}`}
                          className="h-12 text-center text-lg font-black rounded-xl bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/25 shadow-xs"
                        />
                      ))}
                    </div>

                    <div className="flex items-center justify-between text-[11px] text-slate-600">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rememberDevice}
                          onChange={(e) => setRememberDevice(e.target.checked)}
                          className="rounded border-slate-300 bg-white text-blue-600"
                        />
                        <span>{t('admin:login.rememberDevice')}</span>
                      </label>
                      <button
                        type="button"
                        disabled={resendCooldown > 0 || sendingOtp}
                        onClick={() => void handleRequestOtp('login')}
                        className="inline-flex items-center gap-1 font-semibold text-blue-600 disabled:text-slate-400 hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        {resendCooldown > 0 ? t('admin:login.resendOtpIn', { sec: resendCooldown }) : t('admin:login.resendOtpBtn')}
                      </button>
                    </div>

                    <Button
                      type="button"
                      loading={loading}
                      disabled={otpDigits.join('').length !== 6 || otpExpirySeconds <= 0}
                      onClick={() => void verifyOtpAndLogin()}
                      className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl shadow-md shadow-blue-600/20"
                    >
                      <ShieldCheck className="w-4 h-4" />
                      {t('admin:login.verifyOtpBtn')}
                    </Button>
                  </div>
                </div>
              )}
            </>
          ) : (
            /* FORGOT / SET ADMIN PASSWORD VIA OTP OWNERSHIP VERIFICATION */
            <form onSubmit={handleForgotReset} className="space-y-4">
              <button
                type="button"
                onClick={() => {
                  resetMessages();
                  resetOtpState();
                  setViewMode('login');
                }}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-600 hover:text-blue-700"
              >
                <ArrowLeft className="w-3.5 h-3.5" /> {isHindi ? 'एडमिन लॉगिन पर वापस जाएँ' : 'Back to Admin Sign In'}
              </button>

              <div>
                <h2 className="text-base font-extrabold text-slate-900">{t('customer:auth.resetTitle')}</h2>
                <p className="text-[11px] text-slate-500">
                  {isHindi ? 'सिंगल-यूज़ OTP से पंजीकृत मोबाइल नंबर सत्यापित करें।' : 'Verify registered mobile ownership with single-use OTP.'}
                </p>
              </div>

              <div className="flex gap-2">
                <div className="relative flex-1 flex items-center">
                  <span className="absolute left-3.5 text-xs font-bold text-slate-500 select-none">+91</span>
                      <input
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        value={mobile}
                        onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                        placeholder={isHindi ? 'एडमिन 10-अंकीय मोबाइल' : 'Admin 10-digit mobile'}
                        className="w-full pl-12 pr-3 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-600"
                      />
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      loading={sendingOtp}
                      disabled={resendCooldown > 0}
                      onClick={() => void handleRequestOtp('forgot_password')}
                    >
                      {otpSent
                        ? resendCooldown > 0
                          ? `${resendCooldown}${isHindi ? 'से' : 's'}`
                          : t('admin:login.resendOtpBtn')
                        : isHindi
                        ? 'OTP भेजें'
                        : 'Send OTP'}
                    </Button>
                  </div>

                  {otpSent && (
                    <>
                      <div className="grid grid-cols-6 gap-2">
                        {otpDigits.map((digit, idx) => (
                          <input
                            key={idx}
                            ref={(el) => {
                              otpRefs.current[idx] = el;
                            }}
                            type="text"
                            inputMode="numeric"
                            maxLength={1}
                            value={digit}
                            onChange={(e) => handleOtpDigitChange(idx, e.target.value)}
                            onKeyDown={(e) => handleOtpKeyDown(idx, e)}
                            onPaste={handleOtpPaste}
                            className="h-11 text-center text-base font-black rounded-xl bg-white border border-slate-300 text-slate-900 focus:outline-none focus:border-blue-600"
                          />
                        ))}
                      </div>
                      <input
                        type="password"
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        placeholder={isHindi ? 'नया पासवर्ड (न्यूनतम 8 अक्षर)' : 'New password (min 8 chars)'}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400"
                      />
                      <input
                        type="password"
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder={isHindi ? 'नए पासवर्ड की पुष्टि करें' : 'Confirm new password'}
                        required
                        className="w-full px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400"
                      />
                      <Button type="submit" loading={loading} className="w-full py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl">
                        {isHindi ? 'OTP सत्यापित करें और पासवर्ड अपडेट करें' : 'Verify OTP & Update Password'}
                      </Button>
                </>
              )}
            </form>
          )}

          <div className="mt-6 pt-4 border-t border-slate-200 flex items-center justify-between text-[11px] text-slate-500 font-medium">
            <span>{isHindi ? 'सभी एडमिन सत्र ऑडिट किए जाते हैं' : 'All Admin sessions are audited'}</span>
            <span>TLS • JWT + Rotation</span>
          </div>
        </div>
      </div>
    </div>
  );
}
