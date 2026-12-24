import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Laptop,
  Lock,
  LogOut,
  RefreshCcw,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sliders,
  Trash2,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

type SecurityTab =
  | 'overview'
  | 'password'
  | 'twoFactor'
  | 'sessions'
  | 'devices'
  | 'history'
  | 'policy';

const TRUSTED_DEVICE_STORAGE_KEY = 'rh_ws_trusted_device_id';

export function WholesalerSecurityModule({ notify }: { notify: (msg: string) => void }) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const refreshToken = useAppStore((s) => s.refreshToken);
  const logout = useAppStore((s) => s.logout);

  const [subTab, setSubTab] = useState<SecurityTab>('overview');
  const [errorMsg, setErrorMsg] = useState('');

  // Password Change State
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showCurrPw, setShowCurrPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);
  const [revokeOthersOnPw, setRevokeOthersOnPw] = useState(true);
  const [savingPw, setSavingPw] = useState(false);

  // 2FA State
  const [channel, setChannel] = useState<'otp_sms' | 'email' | 'authenticator'>('otp_sms');
  const [twoFactorOtpSessionId, setTwoFactorOtpSessionId] = useState('');
  const [twoFactorDevOtp, setTwoFactorDevOtp] = useState('');
  const [authManualKey, setAuthManualKey] = useState('');
  const [twoFactorOtpInput, setTwoFactorOtpInput] = useState('');
  const [plainRecoveryCodes, setPlainRecoveryCodes] = useState<string[]>([]);
  const [reauthPassword, setReauthPassword] = useState('');
  const [twoFactorBusy, setTwoFactorBusy] = useState(false);

  // Trusted Devices State
  const [deviceLabelInput, setDeviceLabelInput] = useState('');
  const [deviceBusy, setDeviceBusy] = useState(false);

  // Login History Filters
  const [histStatus, setHistStatus] = useState('all');
  const [histDevice, setHistDevice] = useState('');
  const [histFrom, setHistFrom] = useState('');
  const [histTo, setHistTo] = useState('');

  // Protection Policy Draft
  const [policyDraft, setPolicyDraft] = useState<{
    maxLoginAttempts: number;
    lockoutMinutes: number;
    sessionExpiryHours: number;
    idleTimeoutMinutes: number;
    newDeviceVerification: boolean;
    suspiciousLoginDetection: boolean;
    loginAlertsEnabled: boolean;
  } | null>(null);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const secHeaders = useMemo(
    () => (refreshToken ? { 'x-refresh-token': refreshToken } : undefined),
    [refreshToken]
  );

  const { data: overview, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['ws-security', 'overview'],
    queryFn: async () =>
      (await api.get('/wholesalers/security/overview', { headers: secHeaders })).data.data,
    refetchOnWindowFocus: true,
  });

  const historyParams = new URLSearchParams({
    ...(histStatus !== 'all' ? { status: histStatus } : {}),
    ...(histDevice.trim() ? { device: histDevice.trim() } : {}),
    ...(histFrom ? { from: histFrom } : {}),
    ...(histTo ? { to: histTo } : {}),
  }).toString();

  const { data: loginHistoryRes, isFetching: histFetching } = useQuery({
    queryKey: ['ws-security', 'history', histStatus, histDevice, histFrom, histTo],
    queryFn: async () =>
      (await api.get(`/wholesalers/security/login-history?${historyParams}`)).data.data,
    enabled: subTab === 'history' || subTab === 'overview',
  });

  const invalidateSecurity = () => {
    void qc.invalidateQueries({ queryKey: ['ws-security'] });
    void qc.invalidateQueries({ queryKey: ['ws-notifications'] });
  };

  // Password complexity evaluation
  const pwRules = [
    { ok: newPassword.length >= 8, label: isHindi ? 'कम से कम 8 अक्षर' : 'At least 8 characters' },
    { ok: /[A-Z]/.test(newPassword), label: isHindi ? 'एक बड़ा अक्षर (A-Z)' : 'One uppercase letter (A-Z)' },
    { ok: /[a-z]/.test(newPassword), label: isHindi ? 'एक छोटा अक्षर (a-z)' : 'One lowercase letter (a-z)' },
    { ok: /\d/.test(newPassword), label: isHindi ? 'एक संख्या (0-9)' : 'One number (0-9)' },
    { ok: /[^A-Za-z0-9]/.test(newPassword), label: isHindi ? 'एक विशेष चिह्न (@#$%...)' : 'One special character (@#$%...)' },
  ];
  const pwStrengthScore = pwRules.filter((r) => r.ok).length;

  const handlePasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (newPassword !== confirmPassword) {
      setErrorMsg(isHindi ? 'नया पासवर्ड और पुष्टि पासवर्ड मेल नहीं खाते।' : 'New password and confirmation do not match.');
      return;
    }
    setSavingPw(true);
    try {
      const res = await api.post(
        '/wholesalers/security/change-password',
        {
          currentPassword,
          newPassword,
          revokeOtherSessions: revokeOthersOnPw,
        },
        { headers: secHeaders }
      );
      const rev = res.data?.data?.revokedOtherSessions ?? 0;
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      invalidateSecurity();
      notify(
        isHindi
          ? `पासवर्ड सुरक्षित रूप से बदला गया${rev > 0 ? ` (${rev} अन्य सेशन लॉगआउट हुए)` : ''}।`
          : `Password changed securely${rev > 0 ? ` (${rev} other session(s) signed out)` : ''}.`
      );
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setSavingPw(false);
    }
  };

  const handleInitiate2FA = async () => {
    setErrorMsg('');
    setTwoFactorBusy(true);
    try {
      const res = await api.post('/wholesalers/security/2fa/initiate', { channel });
      const d = res.data.data || {};
      setTwoFactorOtpSessionId(String(d.otpSessionId || ''));
      setTwoFactorDevOtp(String(d.devOtp || ''));
      setAuthManualKey(d.authenticatorSetup?.manualKey || '');
      notify(
        isHindi
          ? '2FA सत्यापन OTP भेजा गया है। 2FA चालू करने के लिए 6 अंकों का कोड दर्ज करें।'
          : '2FA verification OTP sent. Enter the 6-digit code below to activate 2FA.'
      );
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleConfirm2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setTwoFactorBusy(true);
    try {
      const res = await api.post('/wholesalers/security/2fa/confirm-enable', {
        otpCode: twoFactorOtpInput.trim(),
        otpSessionId: twoFactorOtpSessionId || undefined,
        channel,
      });
      const codes: string[] = res.data?.data?.recoveryCodes || [];
      setPlainRecoveryCodes(codes);
      setTwoFactorOtpInput('');
      setTwoFactorOtpSessionId('');
      setTwoFactorDevOtp('');
      invalidateSecurity();
      notify(isHindi ? '2FA सफलतापूर्वक सक्रिय हो गया! बैकअप रिकवरी कोड सहेज लें।' : 'Two-Factor Authentication enabled! Save your backup recovery codes.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleDisable2FA = async () => {
    setErrorMsg('');
    if (!reauthPassword.trim()) {
      setErrorMsg(isHindi ? '2FA बंद करने के लिए वर्तमान पासवर्ड दर्ज करें।' : 'Enter your current password to disable 2FA.');
      return;
    }
    setTwoFactorBusy(true);
    try {
      await api.post('/wholesalers/security/2fa/disable', { currentPassword: reauthPassword });
      setReauthPassword('');
      setPlainRecoveryCodes([]);
      invalidateSecurity();
      notify(isHindi ? '2FA बंद कर दिया गया है।' : 'Two-Factor Authentication disabled.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleRegenerateCodes = async () => {
    setErrorMsg('');
    if (!reauthPassword.trim()) {
      setErrorMsg(isHindi ? 'रिकवरी कोड दोबारा बनाने के लिए वर्तमान पासवर्ड दर्ज करें।' : 'Enter your current password to regenerate backup recovery codes.');
      return;
    }
    setTwoFactorBusy(true);
    try {
      const res = await api.post('/wholesalers/security/2fa/recovery-codes/regenerate', {
        currentPassword: reauthPassword,
      });
      setPlainRecoveryCodes(res.data?.data?.recoveryCodes || []);
      setReauthPassword('');
      invalidateSecurity();
      notify(isHindi ? '8 नए बैकअप रिकवरी कोड तैयार हो गए।' : '8 new backup recovery codes generated.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setTwoFactorBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setErrorMsg('');
    try {
      await api.delete(`/wholesalers/security/sessions/${sessionId}`);
      invalidateSecurity();
      notify(isHindi ? 'चयनित सेशन समाप्त किया गया।' : 'Session revoked cleanly.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    }
  };

  const handleRevokeOtherSessions = async () => {
    setErrorMsg('');
    try {
      const res = await api.post('/wholesalers/security/sessions/revoke-others', {}, { headers: secHeaders });
      invalidateSecurity();
      notify(
        isHindi
          ? `${res.data?.data?.revokedCount || 0} अन्य सेशन लॉगआउट किए गए।`
          : `Signed out ${res.data?.data?.revokedCount || 0} other active session(s).`
      );
    } catch (err) {
      setErrorMsg(getApiError(err));
    }
  };

  const handleRevokeAllSessions = async () => {
    if (
      !window.confirm(
        isHindi
          ? 'क्या आप वाकई सभी सक्रिय सेशन (वर्तमान डिवाइस सहित) समाप्त करना चाहते हैं?'
          : 'Terminate ALL active sessions including this browser? You will be asked to log in again.'
      )
    ) {
      return;
    }
    try {
      await api.post('/wholesalers/security/sessions/revoke-all');
      logout();
      navigate('/login');
    } catch (err) {
      setErrorMsg(getApiError(err));
    }
  };

  const handleRegisterDevice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setDeviceBusy(true);
    try {
      const res = await api.post('/wholesalers/security/trusted-devices', {
        ...(deviceLabelInput.trim() ? { deviceName: deviceLabelInput.trim() } : {}),
      });
      const devId = res.data?.data?.deviceId;
      if (devId) localStorage.setItem(TRUSTED_DEVICE_STORAGE_KEY, devId);
      setDeviceLabelInput('');
      invalidateSecurity();
      notify(isHindi ? 'यह डिवाइस विश्वसनीय सूची में जोड़ा गया।' : 'Current device registered as a trusted device.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setDeviceBusy(false);
    }
  };

  const handleRevokeDevice = async (deviceId: string) => {
    setErrorMsg('');
    try {
      await api.delete(`/wholesalers/security/trusted-devices/${deviceId}`);
      if (localStorage.getItem(TRUSTED_DEVICE_STORAGE_KEY) === deviceId) {
        localStorage.removeItem(TRUSTED_DEVICE_STORAGE_KEY);
      }
      invalidateSecurity();
      notify(isHindi ? 'विश्वसनीय डिवाइस हटाया गया।' : 'Trusted device authorization revoked.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    }
  };

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!policyDraft) return;
    setErrorMsg('');
    setSavingPolicy(true);
    try {
      await api.put('/wholesalers/security/policy', policyDraft);
      invalidateSecurity();
      setPolicyDraft(null);
      notify(isHindi ? 'लॉगिन सुरक्षा नीति सहेजी गई।' : 'Login protection & session policy saved.');
    } catch (err) {
      setErrorMsg(getApiError(err));
    } finally {
      setSavingPolicy(false);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-24 rounded-2xl bg-slate-200/70" />
        <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-slate-200/60" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !overview) {
    return (
      <Card className="p-6 text-center space-y-3 border-rose-200 bg-rose-50/40">
        <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
        <p className="text-sm font-bold text-slate-900">{error ? getApiError(error) : 'Unable to load security overview'}</p>
        <Button size="sm" onClick={() => refetch()}>
          <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.refresh')}
        </Button>
      </Card>
    );
  }

  const acc = overview.account || {};
  const twoFa = overview.twoFactor || {};
  const sessions: Array<{
    _id: string;
    deviceName: string;
    deviceType: string;
    browser: string;
    os: string;
    ipAddress: string;
    approximateLocation: string;
    loginAt?: string;
    lastActivity?: string;
    isCurrent?: boolean;
  }> = overview.sessions || [];
  const trustedDevices: Array<{
    deviceId: string;
    deviceName: string;
    browser?: string;
    os?: string;
    ipAddress?: string;
    registeredAt?: string;
    lastUsedAt?: string;
    revokedAt?: string;
    isActive: boolean;
  }> = overview.trustedDevices || [];
  const activePolicy = policyDraft || overview.protectionPolicy;
  const floor = overview.platformMandatoryFloor || { maxAllowedLoginAttempts: 5, minLockoutMinutes: 15 };
  const currentStoredDeviceId = localStorage.getItem(TRUSTED_DEVICE_STORAGE_KEY);

  const histEvents: Array<{
    _id: string;
    createdAt?: string;
    loginStatus: string;
    failureReason?: string;
    ipAddress?: string;
    browser?: string;
    os?: string;
    device?: string;
    mobile?: string;
  }> = loginHistoryRes?.events || overview.loginHistory || [];

  const subTabs: Array<{ id: SecurityTab; icon: React.ReactNode; label: string }> = [
    { id: 'overview', icon: <ShieldCheck className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.overview') },
    { id: 'password', icon: <KeyRound className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.password') },
    { id: 'twoFactor', icon: <Smartphone className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.twoFactor') },
    { id: 'sessions', icon: <Laptop className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.sessions') },
    { id: 'devices', icon: <Lock className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.devices') },
    { id: 'history', icon: <History className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.history') },
    { id: 'policy', icon: <Sliders className="w-3.5 h-3.5" />, label: t('wholesaler:erp.security.tabs.policy') },
  ];

  return (
    <div className="space-y-5">
      {/* Header Card */}
      <Card className="p-5 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-0 shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-amber-300">
              <ShieldCheck className="w-3.5 h-3.5" /> {acc.wholesalerCode} • {acc.companyName}
            </div>
            <h2 className="text-lg font-black">{t('wholesaler:erp.security.title')}</h2>
            <p className="text-xs text-blue-100/80 max-w-2xl">{t('wholesaler:erp.security.subtitle')}</p>
          </div>
          <div className="flex items-center gap-3">
            <div className="px-4 py-2 rounded-2xl bg-white/10 border border-white/15 text-center">
              <div className="text-[10px] font-bold uppercase text-blue-200">{t('wholesaler:erp.security.scoreLabel')}</div>
              <div className="text-2xl font-black text-amber-300 tabular-nums">{acc.securityScore ?? 0}%</div>
            </div>
            <Button
              size="sm"
              variant="outline"
              onClick={() => refetch()}
              loading={isFetching}
              className="bg-white/10 border-white/20 text-white hover:bg-white/20"
            >
              <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.refresh')}
            </Button>
          </div>
        </div>
      </Card>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white p-1.5 rounded-2xl border border-slate-200 shadow-xs">
        {subTabs.map((st) => (
          <button
            key={st.id}
            type="button"
            onClick={() => {
              setErrorMsg('');
              setSubTab(st.id);
            }}
            className={`px-3 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
              subTab === st.id
                ? 'bg-blue-600 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {st.icon}
            <span>{st.label}</span>
          </button>
        ))}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* 1. OVERVIEW TAB */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="p-4 space-y-1">
              <div className="text-[11px] font-bold text-slate-500 uppercase">
                {isHindi ? 'सत्यापन व खाता स्थिति' : 'Account & KYC Status'}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Badge tone="green">{acc.verificationStatus || 'approved'}</Badge>
                <Badge tone="blue">{acc.accountStatus || 'active'}</Badge>
              </div>
              <div className="text-[11px] text-slate-500 pt-1">
                {isHindi ? 'संदिग्ध अलर्ट' : 'Suspicious alerts'}: <b>{acc.suspiciousAlertsCount ?? 0}</b>
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="text-[11px] font-bold text-slate-500 uppercase">
                {isHindi ? 'द्वि-चरणीय सुरक्षा (2FA)' : 'Two-Factor Auth (2FA)'}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <Badge tone={twoFa.enabled ? 'green' : 'amber'}>
                  {twoFa.enabled ? t('wholesaler:erp.security.labels.enabled') : t('wholesaler:erp.security.labels.disabled')}
                </Badge>
                {twoFa.enabled && <span className="text-[11px] text-slate-600">{twoFa.channel}</span>}
              </div>
              <div className="text-[11px] text-slate-500 pt-1">
                {isHindi ? 'शेष बैकअप कोड' : 'Recovery codes left'}: <b>{twoFa.recoveryCodesRemaining ?? 0}</b>
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="text-[11px] font-bold text-slate-500 uppercase">
                {isHindi ? 'सक्रिय सेशन और डिवाइस' : 'Sessions & Trusted Devices'}
              </div>
              <div className="text-xl font-black text-slate-900 tabular-nums">
                {acc.activeSessionsCount ?? 0} <span className="text-xs font-semibold text-slate-500">sessions</span> ·{' '}
                {acc.trustedDevicesCount ?? 0} <span className="text-xs font-semibold text-slate-500">devices</span>
              </div>
              <div className="text-[11px] text-slate-500">
                {isHindi ? 'अंतिम पासवर्ड परिवर्तन' : 'Password updated'}:{' '}
                {acc.passwordLastChangedAt ? formatDateIST(acc.passwordLastChangedAt) : isHindi ? 'सेट है' : 'Configured'}
              </div>
            </Card>

            <Card className="p-4 space-y-1">
              <div className="text-[11px] font-bold text-slate-500 uppercase">
                {isHindi ? 'अंतिम लॉगिन गतिविधि' : 'Last Sign-In Telemetry'}
              </div>
              <div className="text-xs font-bold text-emerald-700">
                {isHindi ? 'सफल' : 'Success'}:{' '}
                {acc.lastSuccessfulLogin?.at ? formatDateIST(acc.lastSuccessfulLogin.at) : '—'}
              </div>
              <div className="text-xs font-semibold text-rose-600">
                {isHindi ? 'विफल' : 'Failed'}:{' '}
                {acc.lastFailedLogin?.at ? `${formatDateIST(acc.lastFailedLogin.at)} (${acc.lastFailedLogin.reason || 'failed'})` : isHindi ? 'कोई नहीं' : 'None recorded'}
              </div>
            </Card>
          </div>

          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Activity className="w-4 h-4 text-blue-600" />
                {isHindi ? 'हालिया सुरक्षा गतिविधि लॉग' : 'Recent Security Activity Timeline'}
              </h3>
            </div>
            {(overview.recentSecurityActivity || []).length === 0 ? (
              <p className="text-xs text-slate-500">{isHindi ? 'अभी तक कोई सुरक्षा बदलाव दर्ज नहीं।' : 'No recent security configuration events yet.'}</p>
            ) : (
              <div className="space-y-2 max-h-64 overflow-y-auto">
                {(overview.recentSecurityActivity as Array<{ action: string; summary: string; ipAddress?: string; createdAt?: string }>).map(
                  (ev, idx) => (
                    <div key={idx} className="p-2.5 rounded-xl bg-slate-50 border flex flex-wrap items-center justify-between gap-2 text-xs">
                      <div>
                        <span className="font-bold text-slate-900">{ev.summary}</span>
                        <span className="ml-2 font-mono text-[10px] text-slate-500">{ev.action}</span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {ev.ipAddress ? `${ev.ipAddress} · ` : ''}
                        {ev.createdAt ? formatDateIST(ev.createdAt) : ''}
                      </div>
                    </div>
                  )
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 2. PASSWORD TAB */}
      {subTab === 'password' && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'पासवर्ड और प्रमाणीकरण सुरक्षा' : 'Change Portal Password & Session Policy'}
          </h3>
          <form onSubmit={handlePasswordChange} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isHindi ? 'वर्तमान पासवर्ड' : 'Current Password'}
              </label>
              <div className="relative">
                <input
                  type={showCurrPw ? 'text' : 'password'}
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full h-10 px-3 pr-10 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowCurrPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showCurrPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isHindi ? 'नया मज़बूत पासवर्ड' : 'New Strong Password'}
              </label>
              <div className="relative">
                <input
                  type={showNewPw ? 'text' : 'password'}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full h-10 px-3 pr-10 rounded-xl border border-slate-300 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPw((v) => !v)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400"
                >
                  {showNewPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="mt-2 h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    pwStrengthScore >= 5 ? 'bg-emerald-600' : pwStrengthScore >= 3 ? 'bg-amber-500' : 'bg-rose-500'
                  }`}
                  style={{ width: `${(pwStrengthScore / 5) * 100}%` }}
                />
              </div>
              <div className="mt-2 grid sm:grid-cols-2 gap-1 text-[11px]">
                {pwRules.map((r) => (
                  <div key={r.label} className={`flex items-center gap-1.5 ${r.ok ? 'text-emerald-700 font-semibold' : 'text-slate-500'}`}>
                    <CheckCircle2 className={`w-3.5 h-3.5 ${r.ok ? 'text-emerald-600' : 'text-slate-300'}`} />
                    <span>{r.label}</span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                {isHindi ? 'नए पासवर्ड की पुष्टि करें' : 'Confirm New Password'}
              </label>
              <input
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={revokeOthersOnPw}
                onChange={(e) => setRevokeOthersOnPw(e.target.checked)}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>
                {isHindi
                  ? 'पासवर्ड बदलने के बाद अन्य सभी सक्रिय डिवाइस से सेशन समाप्त करें'
                  : 'Automatically revoke all other active sessions after password change'}
              </span>
            </label>

            <Button type="submit" loading={savingPw} disabled={pwStrengthScore < 5}>
              {t('wholesaler:erp.security.actions.updatePassword')}
            </Button>
          </form>
        </Card>
      )}

      {/* 3. TWO-FACTOR AUTHENTICATION TAB */}
      {subTab === 'twoFactor' && (
        <div className="space-y-4 max-w-3xl">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {isHindi ? 'द्वि-चरणीय सुरक्षा (2FA)' : 'Two-Factor Authentication (2FA)'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'सक्रिय होने पर पासवर्ड लॉगिन के साथ सत्यापन कोड या बैकअप कोड अनिवार्य होगा।'
                    : 'When active, every password sign-in requires a 6-digit OTP or single-use backup code (even on trusted devices).'}
                </p>
              </div>
              <Badge tone={twoFa.enabled ? 'green' : 'amber'}>
                {twoFa.enabled ? t('wholesaler:erp.security.labels.enabled') : t('wholesaler:erp.security.labels.disabled')}
              </Badge>
            </div>

            {!twoFa.enabled ? (
              <div className="space-y-4 border-t pt-4">
                <div className="grid sm:grid-cols-3 gap-2">
                  {(['otp_sms', 'email', 'authenticator'] as const).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      onClick={() => setChannel(ch)}
                      className={`p-3 rounded-xl border text-left text-xs font-bold ${
                        channel === ch ? 'border-blue-600 bg-blue-50 text-blue-900' : 'border-slate-200 text-slate-700'
                      }`}
                    >
                      {ch === 'otp_sms'
                        ? isHindi
                          ? 'SMS मोबाइल OTP'
                          : 'SMS Mobile OTP'
                        : ch === 'email'
                        ? isHindi
                          ? 'ईमेल OTP'
                          : 'Email Verification'
                        : isHindi
                        ? 'ऑथेंटिकेटर ऐप'
                        : 'Authenticator Key'}
                    </button>
                  ))}
                </div>

                <Button type="button" onClick={handleInitiate2FA} loading={twoFactorBusy}>
                  {t('wholesaler:erp.security.actions.enable2fa')}
                </Button>

                {twoFactorOtpSessionId && (
                  <form onSubmit={handleConfirm2FA} className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 space-y-3">
                    {twoFactorDevOtp && (
                      <div className="text-xs font-bold text-amber-800 bg-amber-50 border border-amber-200 px-3 py-1.5 rounded-lg">
                        DEV OTP: <span className="font-mono">{twoFactorDevOtp}</span>
                      </div>
                    )}
                    {authManualKey && (
                      <div className="text-xs font-mono text-slate-700 bg-white border px-3 py-1.5 rounded-lg">
                        Authenticator Setup Key: <b>{authManualKey}</b>
                      </div>
                    )}
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        required
                        value={twoFactorOtpInput}
                        onChange={(e) => setTwoFactorOtpInput(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder={isHindi ? '6-अंकों का OTP लिखें' : 'Enter 6-digit OTP'}
                        className="h-10 px-3 rounded-xl border border-slate-300 bg-white text-sm font-mono tracking-widest"
                      />
                      <Button type="submit" loading={twoFactorBusy}>
                        {t('wholesaler:erp.security.actions.confirmEnable2fa')}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            ) : (
              <div className="space-y-4 border-t pt-4">
                <div className="text-xs text-slate-600">
                  {isHindi ? 'चयनित माध्यम' : 'Channel'}: <b>{twoFa.channel}</b> ·{' '}
                  {isHindi ? 'शेष बैकअप कोड' : 'Remaining backup codes'}: <b>{twoFa.recoveryCodesRemaining}</b>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="password"
                    value={reauthPassword}
                    onChange={(e) => setReauthPassword(e.target.value)}
                    placeholder={isHindi ? 'पुष्टि हेतु वर्तमान पासवर्ड' : 'Current password to authorize'}
                    className="h-10 px-3 rounded-xl border border-slate-300 text-xs min-w-[240px]"
                  />
                  <Button type="button" variant="outline" onClick={handleRegenerateCodes} loading={twoFactorBusy}>
                    {t('wholesaler:erp.security.actions.regenerateCodes')}
                  </Button>
                  <Button type="button" variant="danger" onClick={handleDisable2FA} loading={twoFactorBusy}>
                    {t('wholesaler:erp.security.actions.disable2fa')}
                  </Button>
                </div>
              </div>
            )}

            {plainRecoveryCodes.length > 0 && (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-black text-amber-900">
                    {t('wholesaler:erp.security.labels.recoveryWarning')}
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(plainRecoveryCodes.join('\n'));
                      notify(isHindi ? 'बैकअप कोड कॉपी हो गए।' : 'Backup recovery codes copied to clipboard.');
                    }}
                  >
                    <Copy className="w-3.5 h-3.5 mr-1" /> Copy All
                  </Button>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {plainRecoveryCodes.map((c) => (
                    <div key={c} className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 font-mono text-xs font-bold text-center">
                      {c}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 4. ACTIVE SESSIONS TAB */}
      {subTab === 'sessions' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                {isHindi ? 'सक्रिय लॉगिन सेशन प्रबंधन' : 'Active Devices & Sessions'}
              </h3>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'अज्ञात डिवाइस को तुरंत लॉगआउट करें या अन्य सभी सेशन समाप्त करें।'
                  : 'Inspect every active login session and revoke suspicious devices individually or all at once.'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={handleRevokeOtherSessions}>
                {t('wholesaler:erp.security.actions.logoutOthers')}
              </Button>
              <Button size="sm" variant="danger" onClick={handleRevokeAllSessions}>
                <LogOut className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.security.actions.logoutAll')}
              </Button>
            </div>
          </div>

          <div className="space-y-2.5">
            {sessions.map((s) => (
              <div key={s._id} className="p-3.5 rounded-xl border bg-slate-50/70 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-xs font-black text-slate-900">{s.deviceName}</span>
                    {s.isCurrent && <Badge tone="green">{t('wholesaler:erp.security.labels.currentSession')}</Badge>}
                    <Badge tone="blue">{s.deviceType}</Badge>
                  </div>
                  <div className="text-[11px] text-slate-600">
                    IP: <span className="font-mono">{s.ipAddress}</span> · {s.approximateLocation}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {isHindi ? 'लॉगिन' : 'Login'}: {s.loginAt ? formatDateIST(s.loginAt) : '—'} ·{' '}
                    {isHindi ? 'अंतिम गतिविधि' : 'Last Active'}: {s.lastActivity ? formatDateIST(s.lastActivity) : '—'}
                  </div>
                </div>
                {!s.isCurrent && (
                  <Button size="sm" variant="outline" onClick={() => handleRevokeSession(s._id)}>
                    <Trash2 className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.security.actions.revokeSession')}
                  </Button>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 5. TRUSTED DEVICES TAB */}
      {subTab === 'devices' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  {isHindi ? 'विश्वसनीय डिवाइस प्रबंधन' : 'Trusted Devices Registry'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'विश्वसनीय डिवाइस केवल अनजान-डिवाइस अलर्ट कम करते हैं; 2FA सक्षम होने पर 2FA अनिवार्य रहेगा।'
                    : 'Recognized browsers avoid false new-device alerts, while 2FA still remains enforced when active.'}
                </p>
              </div>
            </div>

            <form onSubmit={handleRegisterDevice} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={deviceLabelInput}
                onChange={(e) => setDeviceLabelInput(e.target.value)}
                placeholder={isHindi ? 'डिवाइस नाम (उदा. ऑफिस लैपटॉप Chrome)' : 'Device label (e.g. Warehouse Office Chrome)'}
                className="flex-1 min-w-[220px] h-10 px-3 rounded-xl border border-slate-300 text-xs"
              />
              <Button type="submit" loading={deviceBusy}>
                {t('wholesaler:erp.security.actions.trustThisDevice')}
              </Button>
            </form>

            <div className="space-y-2">
              {trustedDevices.length === 0 ? (
                <p className="text-xs text-slate-500">{t('wholesaler:erp.common.noRecords')}</p>
              ) : (
                trustedDevices.map((d) => (
                  <div key={d.deviceId} className="p-3 rounded-xl border bg-slate-50 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{d.deviceName}</span>
                        <Badge tone={d.isActive ? 'green' : 'slate'}>{d.isActive ? 'Active' : 'Revoked'}</Badge>
                        {currentStoredDeviceId === d.deviceId && <Badge tone="blue">This Browser</Badge>}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        ID: <span className="font-mono">{d.deviceId}</span> · IP: {d.ipAddress || '—'} ·{' '}
                        {d.registeredAt ? formatDateIST(d.registeredAt) : ''}
                      </div>
                    </div>
                    {d.isActive && (
                      <Button size="sm" variant="outline" onClick={() => handleRevokeDevice(d.deviceId)}>
                        {t('wholesaler:erp.security.actions.revokeDevice')}
                      </Button>
                    )}
                  </div>
                ))
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 6. LOGIN HISTORY TAB */}
      {subTab === 'history' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'लॉगिन इतिहास और सुरक्षा ऑडिट' : 'Login History & Attempt Audit'}
            </h3>
            {histFetching && <span className="text-[11px] text-blue-600 font-semibold">Updating...</span>}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select
              value={histStatus}
              onChange={(e) => setHistStatus(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-300 text-xs bg-white"
            >
              <option value="all">{isHindi ? 'सभी स्थिति' : 'All Statuses'}</option>
              <option value="success">{isHindi ? 'सफल' : 'Success'}</option>
              <option value="failed">{isHindi ? 'विफल' : 'Failed'}</option>
              <option value="locked">{isHindi ? 'लॉक' : 'Locked'}</option>
            </select>
            <input
              type="text"
              value={histDevice}
              onChange={(e) => setHistDevice(e.target.value)}
              placeholder={isHindi ? 'ब्राउज़र / डिवाइस फ़िल्टर' : 'Filter browser / device...'}
              className="h-9 px-2.5 rounded-xl border border-slate-300 text-xs"
            />
            <input
              type="date"
              value={histFrom}
              onChange={(e) => setHistFrom(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-300 text-xs"
            />
            <input
              type="date"
              value={histTo}
              onChange={(e) => setHistTo(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-300 text-xs"
            />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b text-[11px] font-black text-slate-500 uppercase">
                  <th className="py-2 pr-3">{isHindi ? 'दिनांक / समय' : 'Timestamp (IST)'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'स्थिति' : 'Status'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'डिवाइस' : 'Device & Browser'}</th>
                  <th className="py-2 pr-3">IP</th>
                  <th className="py-2">{isHindi ? 'विवरण / अलर्ट' : 'Notes / Flags'}</th>
                </tr>
              </thead>
              <tbody>
                {histEvents.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-6 text-center text-slate-500">
                      {t('wholesaler:erp.common.noRecords')}
                    </td>
                  </tr>
                ) : (
                  histEvents.map((ev) => (
                    <tr key={ev._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 whitespace-nowrap">
                        {ev.createdAt ? formatDateIST(ev.createdAt) : '—'}
                      </td>
                      <td className="py-2 pr-3">
                        <Badge tone={ev.loginStatus === 'success' ? 'green' : 'amber'}>{ev.loginStatus}</Badge>
                      </td>
                      <td className="py-2 pr-3">
                        {ev.browser || 'Client'} · {ev.os || 'OS'} ({ev.device || 'Desktop'})
                      </td>
                      <td className="py-2 pr-3 font-mono text-[11px]">{ev.ipAddress || '—'}</td>
                      <td className="py-2 text-slate-600">{ev.failureReason || '—'}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 7. PROTECTION POLICY TAB */}
      {subTab === 'policy' && activePolicy && (
        <Card className="p-5 max-w-2xl space-y-4">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'लॉगिन सुरक्षा और सेशन समाप्ति नीति' : 'Login Protection & Mandatory Security Policy'}
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              {t('wholesaler:erp.security.labels.platformFloor')}: max failed attempts ≤ {floor.maxAllowedLoginAttempts}, lockout ≥{' '}
              {floor.minLockoutMinutes} min, critical security alerts locked ON.
            </p>
          </div>

          <form onSubmit={handleSavePolicy} className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isHindi ? `अधिकतम विफल प्रयास (≤ ${floor.maxAllowedLoginAttempts})` : `Max Failed Attempts (≤ ${floor.maxAllowedLoginAttempts})`}
                </label>
                <input
                  type="number"
                  min={3}
                  max={floor.maxAllowedLoginAttempts}
                  value={activePolicy.maxLoginAttempts}
                  onChange={(e) =>
                    setPolicyDraft({ ...activePolicy, maxLoginAttempts: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isHindi ? `लॉकआउट अवधि मिनट (≥ ${floor.minLockoutMinutes})` : `Lockout Duration Minutes (≥ ${floor.minLockoutMinutes})`}
                </label>
                <input
                  type="number"
                  min={floor.minLockoutMinutes}
                  max={120}
                  value={activePolicy.lockoutMinutes}
                  onChange={(e) =>
                    setPolicyDraft({ ...activePolicy, lockoutMinutes: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isHindi ? 'सेशन समाप्ति (घंटे)' : 'Session Expiry (Hours)'}
                </label>
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={activePolicy.sessionExpiryHours}
                  onChange={(e) =>
                    setPolicyDraft({ ...activePolicy, sessionExpiryHours: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">
                  {isHindi ? 'निष्क्रिय टाइमआउट (मिनट)' : 'Idle Timeout (Minutes)'}
                </label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={activePolicy.idleTimeoutMinutes}
                  onChange={(e) =>
                    setPolicyDraft({ ...activePolicy, idleTimeoutMinutes: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
            </div>

            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(activePolicy.newDeviceVerification)}
                  onChange={(e) => setPolicyDraft({ ...activePolicy, newDeviceVerification: e.target.checked })}
                />
                <span>{isHindi ? 'नए डिवाइस लॉगिन की पहचान और सत्यापन अलर्ट' : 'New-device recognition & login alerts'}</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean(activePolicy.suspiciousLoginDetection)}
                  onChange={(e) => setPolicyDraft({ ...activePolicy, suspiciousLoginDetection: e.target.checked })}
                />
                <span>{isHindi ? 'संदिग्ध IP / स्थान लॉगिन जांच सक्रिय रखें' : 'Suspicious login / IP change anomaly alerts'}</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-500">
                <input type="checkbox" checked disabled />
                <span>
                  {isHindi
                    ? 'गंभीर सुरक्षा सूचनाएँ (पासवर्ड / 2FA / सेशन रद्द) — अनिवार्य रूप से चालू'
                    : 'Critical security notifications (password, 2FA, session revocation) — Mandatory ON'}
                </span>
              </label>
            </div>

            <Button type="submit" loading={savingPolicy}>
              {t('wholesaler:erp.security.actions.savePolicy')}
            </Button>
          </form>
        </Card>
      )}
    </div>
  );
}
