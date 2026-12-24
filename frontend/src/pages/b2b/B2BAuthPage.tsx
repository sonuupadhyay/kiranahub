import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Building2, Eye, EyeOff, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Button, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';

export function B2BAuthPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const { setAuth, setShoppingMode } = useAppStore();

  const [mode, setMode] = useState<'password' | 'otp'>('password');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [showPwd, setShowPwd] = useState(false);

  const [otpDigits, setOtpDigits] = useState<string[]>(['', '', '', '', '', '']);
  const [otpSessionId, setOtpSessionId] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [countdown, setCountdown] = useState(0);
  const otpRefs = useRef<(HTMLInputElement | null)[]>([]);

  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [loading, setLoading] = useState(false);
  const verifyInFlightRef = useRef(false);
  const autoTimersRef = useRef<number[]>([]);

  useEffect(() => {
    return () => {
      for (const id of autoTimersRef.current) window.clearTimeout(id);
      autoTimersRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (countdown <= 0) return;
    const t = window.setInterval(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => window.clearInterval(t);
  }, [countdown]);

  const handleGateError = (error: unknown) => {
    const errObj = error as {
      response?: {
        status?: number;
        data?: {
          code?: string;
          message?: string;
          details?: Record<string, unknown>;
        };
      };
    };
    const code = errObj?.response?.data?.code;
    const details = errObj?.response?.data?.details;
    if (code === 'B2B_ACCOUNT_NOT_APPROVED' && details) {
      sessionStorage.setItem('rashanhub_b2b_pending', JSON.stringify(details));
      navigate('/b2b/pending-approval');
      return;
    }
    setErr(getApiError(error));
  };

  const handlePasswordLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setErr('Enter a valid 10-digit registered mobile number');
      return;
    }
    try {
      setLoading(true);
      const res = await api.post('/business-buyers/login', { mobile, password });
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      setShoppingMode('b2b');
      navigate('/b2b/dashboard');
    } catch (error) {
      handleGateError(error);
    } finally {
      setLoading(false);
    }
  };

  const submitOtpLogin = async (otpCode: string, sessionIdOverride?: string) => {
    if (otpCode.length !== 6 || verifyInFlightRef.current) {
      if (otpCode.length !== 6) setErr('Enter all 6 OTP digits');
      return;
    }
    verifyInFlightRef.current = true;
    setErr('');
    try {
      setLoading(true);
      const res = await api.post('/business-buyers/verify-otp', {
        mobile,
        otpCode,
        otpSessionId: sessionIdOverride ?? otpSessionId,
      });
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      setShoppingMode('b2b');
      navigate('/b2b/dashboard');
    } catch (error) {
      verifyInFlightRef.current = false;
      handleGateError(error);
    } finally {
      setLoading(false);
    }
  };

  const handleSendOtp = async () => {
    setErr('');
    setInfo('');
    if (!/^[6-9]\d{9}$/.test(mobile)) {
      setErr('Enter a valid 10-digit registered business mobile number');
      return;
    }
    verifyInFlightRef.current = false;
    try {
      setLoading(true);
      const res = await api.post('/business-buyers/send-otp', { mobile });
      const d = res.data.data;
      const nextSessionId = d.otpSessionId || '';
      setOtpSessionId(nextSessionId);
      setCountdown(d.cooldownSeconds || 60);
      if (d.isDevTestMode && d.devOtp && /^\d{6}$/.test(String(d.devOtp))) {
        const devCode = String(d.devOtp);
        setDevOtpHint(`DEV TEST OTP: ${devCode}`);
        setOtpDigits(devCode.split(''));
        setInfo(
          isHindi
            ? 'OTP बॉक्स में भर दिया गया है — ऑटोमैटिक लॉगिन हो रहा है...'
            : 'OTP fetched into inbox — signing you in automatically...'
        );
        const id = window.setTimeout(() => {
          void submitOtpLogin(devCode, nextSessionId);
        }, 250);
        autoTimersRef.current.push(id);
      } else {
        setInfo('6-digit OTP generated (valid 5 minutes).');
        setDevOtpHint('');
        otpRefs.current[0]?.focus();
      }
    } catch (error) {
      setErr(getApiError(error));
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    await submitOtpLogin(otpDigits.join(''));
  };

  return (
    <div
      className="min-h-[82vh] relative flex items-center justify-center p-4 overflow-hidden bg-white"
      data-rh-glow="hero"
      style={{
        backgroundImage: `url('/images/portal-login-cover.jpg')`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(640px circle at var(--rh-page-x, 55%) var(--rh-page-y, 40%), rgba(56, 189, 248, 0.16), rgba(248, 203, 70, 0.1) 42%, transparent 72%), linear-gradient(125deg, rgba(255,255,255,0.72) 0%, rgba(240,249,255,0.58) 52%, rgba(255,255,255,0.82) 100%)',
        }}
      />
      <div className="w-full max-w-md space-y-4 relative z-10">
        <Link to="/b2b" className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1">
          <ArrowLeft className="w-3.5 h-3.5" /> {isHindi ? 'B2B थोक होम पर वापस जाएँ' : 'Back to B2B Wholesale Home'}
        </Link>

        <Card className="p-6 sm:p-7 space-y-5 shadow-xl border-slate-200/80">
          <div className="text-center space-y-1.5">
            <div className="w-12 h-12 rounded-2xl bg-blue-600 text-white flex items-center justify-center mx-auto shadow-md shadow-blue-600/20">
              <Building2 className="w-6 h-6" />
            </div>
            <h1 className="text-xl font-black text-slate-900">{t('customer:b2b.buyerLoginBtn')}</h1>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'थोक स्लैब दरें, बल्क कार्ट चेकआउट, RFQ और GST परचेज़ ऑर्डर एक्सेस करें'
                : 'Access wholesale slab pricing, bulk cart checkout, RFQs & GST purchase orders'}
            </p>
          </div>

          <div className="grid grid-cols-2 bg-slate-100 p-1 rounded-xl">
            <button
              type="button"
              onClick={() => {
                setMode('password');
                setErr('');
              }}
              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                mode === 'password' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600'
              }`}
            >
              <KeyRound className="w-3.5 h-3.5" /> {t('customer:auth.passwordTab')}
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('otp');
                setErr('');
              }}
              className={`py-2 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 transition-all ${
                mode === 'otp' ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5" /> {t('customer:auth.otpTab')}
            </button>
          </div>

          {err && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">{err}</div>}
          {info && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-800 text-xs font-semibold">{info}</div>}

          {mode === 'password' ? (
            <form onSubmit={handlePasswordLogin} className="space-y-3.5 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'पंजीकृत व्यवसाय मोबाइल नंबर' : 'Registered Business Mobile'}
                </label>
                <input
                  value={mobile}
                  onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                  placeholder={t('customer:auth.mobilePlaceholder')}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                  required
                />
              </div>
              <div>
                <div className="flex justify-between mb-1">
                  <label className="font-bold text-slate-700">{t('customer:auth.passwordLabel')}</label>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('otp');
                      setInfo(isHindi ? 'सुरक्षित लॉगिन के लिए नीचे फ़ोन + OTP का उपयोग करें।' : 'Use Phone + OTP below to sign in securely or reset access.');
                    }}
                    className="text-blue-700 font-bold hover:underline"
                  >
                    {t('customer:auth.forgotPassword')}
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showPwd ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder={t('customer:auth.passwordPlaceholder')}
                    className="w-full px-3.5 py-2.5 pr-10 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPwd((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                  >
                    {showPwd ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>
              <Button type="submit" disabled={loading} className="w-full py-2.5">
                {loading ? t('common:states.loading') : t('customer:auth.signInBtn')}
              </Button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'पंजीकृत व्यवसाय मोबाइल नंबर' : 'Registered Business Mobile'}
                </label>
                <div className="flex gap-2">
                  <input
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                    placeholder={t('customer:auth.mobilePlaceholder')}
                    className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                    required
                  />
                  <Button
                    type="button"
                    variant="outline"
                    disabled={loading || countdown > 0}
                    onClick={handleSendOtp}
                  >
                    {countdown > 0 ? `${countdown}s` : otpSessionId ? t('customer:auth.resendOtpBtn') : t('customer:auth.sendOtpBtn')}
                  </Button>
                </div>
              </div>

              {devOtpHint && (
                <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-amber-900 font-bold text-center">
                  {devOtpHint}
                </div>
              )}

              <div>
                <label className="font-bold text-slate-700 block mb-1.5">
                  {isHindi ? '6 अंकों का OTP दर्ज करें' : 'Enter 6-Digit OTP'}
                </label>
                <div className="grid grid-cols-6 gap-2">
                  {otpDigits.map((digit, idx) => (
                    <input
                      key={idx}
                      ref={(el) => {
                        otpRefs.current[idx] = el;
                      }}
                      value={digit}
                      maxLength={1}
                      inputMode="numeric"
                      onChange={(e) => {
                        const val = e.target.value.replace(/\D/g, '').slice(-1);
                        const next = [...otpDigits];
                        next[idx] = val;
                        setOtpDigits(next);
                        if (val && idx < 5) otpRefs.current[idx + 1]?.focus();
                        const joined = next.join('');
                        if (joined.length === 6 && !verifyInFlightRef.current) {
                          void submitOtpLogin(joined);
                        }
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Backspace' && !otpDigits[idx] && idx > 0) {
                          otpRefs.current[idx - 1]?.focus();
                        }
                      }}
                      className="h-11 text-center text-base font-black rounded-xl border border-slate-300 focus:ring-2 focus:ring-blue-500 outline-none"
                    />
                  ))}
                </div>
              </div>

              <Button type="submit" disabled={loading} className="w-full py-2.5">
                {loading ? t('common:states.loading') : t('customer:auth.verifyOtpBtn')}
              </Button>
            </form>
          )}

          <div className="pt-3 border-t border-slate-100 flex flex-col gap-2 text-center text-xs">
            <p className="text-slate-600">
              {t('customer:auth.newUser')}{' '}
              <Link to="/b2b/register" className="text-blue-700 font-extrabold hover:underline">
                {t('customer:b2b.registerBusinessBtn')} →
              </Link>
            </p>
            <p className="text-[11px] text-slate-400 inline-flex items-center justify-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />{' '}
              {isHindi ? 'थोक ऑर्डर से पहले एडमिन KYC अनुमोदन आवश्यक' : 'Admin KYC approval verified before bulk ordering'}
            </p>
          </div>
        </Card>
      </div>
    </div>
  );
}
