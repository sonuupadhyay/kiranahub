import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Smartphone, Sparkles } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore, RoleName } from '../../store/useAppStore';
import { Button, Card, Badge } from '../../components/ui/Primitives';
import { CURRENT_PORTAL, PORTAL_CONFIG, PortalMode } from '../../utils/portal';
import { WholesalerRegistrationPage } from '../wholesaler/WholesalerRegistrationPage';

const PORTAL_COVER_COPY: Record<
  PortalMode,
  {
    eyebrow: string;
    headline: string;
    accent: string;
    description: string;
    highlights: { title: string; desc: string }[];
  }
> = {
  wholesaler: {
    eyebrow: 'Wholesaler & Distributor Command',
    headline: 'Supply Bulk Stock',
    accent: 'Across Bhopal & MP.',
    description:
      'Manage tiered quantity slabs, respond to live RFQs with instant quotes, approve supplier credit lines, and dispatch bulk POs cleanly.',
    highlights: [
      { title: 'Quantity Price Slabs', desc: 'Auto-tiered rates by MOQ & carton volume' },
      { title: 'Reverse RFQ Desk', desc: 'Quote business buyers in real time' },
      { title: 'Independent Ledgers', desc: 'Direct supplier credit & settlement tracking' },
      { title: 'Audit-Safe Controls', desc: 'Modification proposals require buyer sign-off' },
    ],
  },
  shopkeeper: {
    eyebrow: 'Retail Kirana Control Center',
    headline: 'Power Your Store.',
    accent: 'Sell Online & Offline.',
    description:
      'Run fast 18-minute neighborhood deliveries, track POS counter billing, and manage verified Digital Khata credit ledgers in real time.',
    highlights: [
      { title: 'POS & Inventory Sync', desc: 'Live shelf & batch expiry tracking' },
      { title: 'Immutable Digital Khata', desc: '7, 15, and 30-day trusted credit lines' },
      { title: 'Commission Clarity', desc: 'Transparent net settlement breakdown' },
      { title: 'Restock From Mills', desc: 'Procure inventory directly on B2B' },
    ],
  },
  business: {
    eyebrow: 'B2B Business Buyer Portal',
    headline: 'Procure Wholesale',
    accent: 'Grow Your Margins.',
    description:
      'Compare verified distributors side-by-side, lock contract prices, auto-split multi-supplier orders, and download GST tax invoices.',
    highlights: [
      { title: 'Verified Wholesale Rates', desc: 'Transparent slabs with GST breakdown' },
      { title: 'Multi-Supplier Split', desc: 'One independent PO per wholesaler' },
      { title: 'RFQ to PO Conversion', desc: 'Convert accepted quotes in one click' },
      { title: 'Supplier Credit Lines', desc: 'Eligible net payment terms' },
    ],
  },
  delivery: {
    eyebrow: 'Delivery Fleet Partner Hub',
    headline: 'Fast Dispatch.',
    accent: 'Instant Payout Tracking.',
    description:
      'Accept B2C express and B2B bulk assignments, capture verified pickup/delivery proof, and track your trip earnings live.',
    highlights: [
      { title: 'Live Route Queue', desc: 'Assigned pincode pickups in Bhopal' },
      { title: 'OTP & Proof Capture', desc: 'Secure handover confirmation' },
      { title: 'Transparent Earnings', desc: 'Per-delivery payout ledger' },
      { title: 'Instant Alerts', desc: 'Real-time dispatch notifications' },
    ],
  },
  customer: {
    eyebrow: 'Bhopal B2C Grocery & Khata',
    headline: 'Fresh Groceries.',
    accent: 'Delivered in 18 Mins.',
    description:
      'Order essentials from trusted neighborhood kiranas across Bhopal with live order tracking, coupons, and Digital Khata support.',
    highlights: [
      { title: '18-Min Kirana Express', desc: 'Local stores serving your pincode' },
      { title: 'Live Order Tracking', desc: 'Real-time status from pack to doorstep' },
      { title: 'Digital Khata Ready', desc: 'Pay weekly/monthly with trusted shops' },
      { title: 'Verified Stores', desc: 'Transparent MRP & instant savings' },
    ],
  },
  admin: {
    eyebrow: 'Enterprise Control Plane',
    headline: 'RashanHub',
    accent: 'Operations Hub.',
    description: 'Sign in through the dedicated Enterprise Admin authentication gateway.',
    highlights: [
      { title: '37 Control Modules', desc: 'Full B2C + B2B governance' },
      { title: 'KYC & Settlements', desc: 'Real-time audit compliance' },
    ],
  },
};

function PortalCoverWrapper({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-rh-glow="hero"
      className="relative min-h-[calc(100vh-88px)] flex items-center py-10 px-4 sm:px-6 overflow-hidden bg-white"
      style={{
        backgroundImage: `url('/images/portal-login-cover.jpg')`,
        backgroundSize: 'cover',
        backgroundPosition: 'center',
      }}
    >
      {/* Smooth Mouse-Responsive Sky-Blue & Warm-Gold Daylight Veil Fading to White */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          background:
            'radial-gradient(680px circle at var(--rh-page-x, 68%) var(--rh-page-y, 34%), rgba(56, 189, 248, 0.16), rgba(248, 203, 70, 0.10) 40%, transparent 72%), linear-gradient(115deg, rgba(255, 255, 255, 0.72) 0%, rgba(240, 249, 255, 0.56) 52%, rgba(255, 255, 255, 0.78) 100%)',
        }}
      />
      <div
        className="absolute inset-x-0 bottom-0 h-24 pointer-events-none"
        style={{
          background: 'linear-gradient(180deg, rgba(255,255,255,0) 0%, #ffffff 100%)',
        }}
      />
      <div className="relative z-10 w-full max-w-6xl mx-auto">{children}</div>
    </div>
  );
}

const ROLE_HOME: Record<RoleName, string> = {
  customer: '/dashboard/customer',
  business_buyer: '/dashboard/business',
  retail_shopkeeper: '/dashboard/shopkeeper',
  wholesaler: '/dashboard/wholesaler',
  delivery_partner: '/dashboard/delivery',
  admin: '/admin',
  super_admin: '/admin',
};

export function LoginPage() {
  const navigate = useNavigate();
  const { setAuth } = useAppStore();
  const portalMeta = PORTAL_CONFIG[CURRENT_PORTAL];
  const cover = PORTAL_COVER_COPY[CURRENT_PORTAL] || PORTAL_COVER_COPY.customer;
  const [authTab, setAuthTab] = useState<'password' | 'otp'>('password');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const requestOtp = async () => {
    setError('');
    try {
      if (CURRENT_PORTAL === 'wholesaler') {
        const res = await api.post('/wholesalers/send-otp', { mobile });
        const devOtp = res.data.data?.devOtp;
        setDevOtpHint(devOtp ? `DEV OTP: ${devOtp} (Valid 5 mins)` : 'OTP dispatched to your registered mobile');
      } else {
        const res = await api.post('/auth/otp/request', { mobile, purpose: 'login' });
        setDevOtpHint(res.data.data.devModeHint || 'OTP dispatched');
      }
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      if (CURRENT_PORTAL === 'wholesaler') {
        const res =
          authTab === 'password'
            ? await api.post('/wholesalers/login', { mobile, password })
            : await api.post('/wholesalers/verify-otp', { mobile, otp: otpCode });
        const { user, accessToken, refreshToken } = res.data.data;
        setAuth({ user, accessToken, refreshToken });
        navigate('/dashboard/wholesaler');
        return;
      }

      const payload = authTab === 'password' ? { mobile, password } : { mobile, otpCode };
      const res = await api.post('/auth/login', payload);
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      if (CURRENT_PORTAL !== 'customer') {
        navigate(portalMeta.homePath);
      } else {
        navigate(ROLE_HOME[user.activeRole as RoleName] || '/dashboard/customer');
      }
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { code?: string; details?: unknown } } };
      if (CURRENT_PORTAL === 'wholesaler' && apiErr?.response?.data?.code === 'WHOLESALER_ACCOUNT_NOT_APPROVED') {
        sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(apiErr.response.data.details || {}));
        navigate('/registration-status');
        return;
      }
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalCoverWrapper>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-10 items-center">
        {/* Left Editorial Cover Column */}
        <div className="lg:col-span-7 space-y-5">
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-white/95 border border-sky-200/80 text-blue-800 text-xs font-extrabold shadow-xs">
            <Sparkles className="w-3.5 h-3.5 text-[#eab308]" />
            <span>{cover.eyebrow}</span>
          </div>

          <h1 className="text-3xl sm:text-5xl font-black tracking-tight text-slate-950 leading-[1.06]">
            {cover.headline}
            <span className="block bg-gradient-to-r from-sky-600 via-blue-600 to-blue-700 bg-clip-text text-transparent">
              {cover.accent}
            </span>
          </h1>

          <p className="text-sm sm:text-base text-slate-700 max-w-xl leading-relaxed font-medium">
            {cover.description}
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            {cover.highlights.map((h) => (
              <div
                key={h.title}
                data-rh-glow="card"
                className="rh-card-interactive backdrop-blur-md bg-white/85 border border-sky-100/90 rounded-2xl p-3.5 shadow-card"
              >
                <div className="flex items-center gap-1.5 text-xs font-black text-slate-900">
                  <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" />
                  <span>{h.title}</span>
                </div>
                <p className="text-[11px] text-slate-600 mt-1 pl-5.5">{h.desc}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-3 text-xs font-bold text-slate-600 pt-1">
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200/80">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" /> RBAC &amp; JWT Refresh Rotation
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200/80">
              Bhopal Live Ecosystem • Port {portalMeta.port}
            </span>
          </div>
        </div>

        {/* Right Floating Glassmorphism Sign-In Card */}
        <div className="lg:col-span-5">
          <Card className="backdrop-blur-2xl bg-white/92 border border-white rounded-3xl shadow-[0_24px_65px_-14px_rgba(30,58,138,0.16)] ring-1 ring-sky-100 p-6 sm:p-8 space-y-5">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center justify-center px-3.5 py-1.5 rounded-2xl bg-sky-50/80 border border-sky-100">
                <img
                  src="/images/rashanhub-logo.png?v=3d"
                  alt="RashanHub"
                  className="h-10 w-auto object-contain"
                />
              </div>
              <div>
                <Badge tone="blue">{portalMeta.label.toUpperCase()}</Badge>
              </div>
              <h2 className="text-2xl font-black text-slate-900">Sign in to {portalMeta.label}</h2>
              <p className="text-xs text-slate-500">Authenticated access to your RashanHub workspace</p>
            </div>

            <div className="flex bg-slate-100/90 p-1 rounded-xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setAuthTab('password')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 transition-all ${
                  authTab === 'password'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" /> Password Login
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('otp')}
                className={`flex-1 py-2 text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 transition-all ${
                  authTab === 'otp'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5" /> Mobile OTP Login
              </button>
            </div>

            <form onSubmit={handleLogin} autoComplete="off" className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number</label>
                <div className="flex items-center border border-slate-300 rounded-xl bg-white overflow-hidden focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-500/20">
                  <span className="px-3 py-2.5 text-xs font-bold text-slate-500 bg-slate-50 border-r border-slate-200">
                    +91
                  </span>
                  <input
                    name="rashanhub_mobile"
                    type="tel"
                    inputMode="numeric"
                    autoComplete="off"
                    maxLength={10}
                    value={mobile}
                    onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
                    required
                    className="w-full px-3 py-2.5 text-sm font-semibold outline-none bg-transparent"
                    placeholder="10-digit Indian mobile"
                  />
                </div>
              </div>

              {authTab === 'password' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Password</label>
                  <div className="relative">
                    <input
                      name="rashanhub_password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-10 border border-slate-300 rounded-xl text-sm bg-white"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                      required
                      placeholder="Enter 6-digit OTP"
                      className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-bold bg-white"
                    />
                    <Button type="button" variant="outline" onClick={requestOtp}>
                      Send OTP
                    </Button>
                  </div>
                  {devOtpHint && (
                    <p className="text-xs font-bold text-amber-800 bg-amber-50 p-2 rounded-lg border border-amber-200">
                      {devOtpHint}
                    </p>
                  )}
                </div>
              )}

              {error && <p className="text-xs font-bold text-rose-600 bg-rose-50 p-2.5 rounded-xl">{error}</p>}

              <Button type="submit" loading={loading} className="w-full" size="lg">
                Sign In to {portalMeta.label}
              </Button>
            </form>

            <div className="flex items-center justify-between text-xs text-slate-600 pt-1">
              <Link to="/register" className="font-bold text-blue-600 hover:underline">
                New user? Create Account
              </Link>
              <Link to="/forgot-password" className="hover:underline">
                Forgot Password?
              </Link>
            </div>
          </Card>
        </div>
      </div>
    </PortalCoverWrapper>
  );
}

export function RegisterPage() {
  if (CURRENT_PORTAL === 'wholesaler') {
    return <WholesalerRegistrationPage />;
  }
  return <CustomerRegisterView />;
}

function CustomerRegisterView() {
  const navigate = useNavigate();
  const { setAuth } = useAppStore();

  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    password: '',
    addressLine1: '',
    pincode: '462001',
    requestedRole: 'customer',
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/auth/register', form);
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      navigate('/dashboard/customer');
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalCoverWrapper>
      <div className="max-w-lg mx-auto">
        <Card className="backdrop-blur-2xl bg-white/92 border border-white rounded-3xl shadow-[0_24px_65px_-14px_rgba(30,58,138,0.16)] p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Create RashanHub Account</h1>
          <p className="text-xs text-slate-500 mt-1">Register for B2C Household Grocery Shopping</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <input
            required
            placeholder="Full Name"
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            maxLength={10}
            placeholder="10-digit Mobile Number"
            value={form.mobile}
            onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, '') })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            type="email"
            placeholder="Email (Optional)"
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder="Password (min 6 chars)"
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              required
              placeholder="Address Line"
              value={form.addressLine1}
              onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
              className="col-span-2 px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            <input
              required
              maxLength={6}
              placeholder="Pincode"
              value={form.pincode}
              onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
              className="px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-bold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Account Purpose</label>
            <select
              value={form.requestedRole}
              onChange={(e) => setForm({ ...form, requestedRole: e.target.value })}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm bg-white"
            >
              <option value="customer">Household Customer (B2C)</option>
            </select>
          </div>
          {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
          <Button type="submit" loading={loading} className="w-full" size="lg">
            Register & Continue
          </Button>
        </form>
        <p className="text-xs text-center text-slate-500">
          Already registered?{' '}
          <Link to="/login" className="text-blue-600 font-bold hover:underline">
            Sign in
          </Link>
        </p>
      </Card>
      </div>
    </PortalCoverWrapper>
  );
}

export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const [mobile, setMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [hint, setHint] = useState('');
  const [msg, setMsg] = useState('');

  const sendOtp = async () => {
    try {
      const r = await api.post('/auth/otp/request', { mobile, purpose: 'forgot_password' });
      setHint(r.data.data.devModeHint || 'OTP sent');
    } catch (err) {
      setMsg(getApiError(err));
    }
  };

  const resetPwd = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/auth/forgot-password', { mobile, otpCode, newPassword });
      setMsg('Password reset! Redirecting to login...');
      setTimeout(() => navigate('/login'), 1200);
    } catch (err) {
      setMsg(getApiError(err));
    }
  };

  return (
    <PortalCoverWrapper>
      <div className="max-w-md mx-auto">
        <Card className="backdrop-blur-2xl bg-white/92 border border-white rounded-3xl shadow-[0_24px_65px_-14px_rgba(30,58,138,0.16)] p-6 space-y-4">
        <h1 className="text-xl font-extrabold text-slate-900">Reset Password via OTP</h1>
        <form onSubmit={resetPwd} className="space-y-3">
          <div className="flex gap-2">
            <input
              required
              maxLength={10}
              placeholder="Mobile Number"
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
              className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm"
            />
            <Button type="button" variant="outline" onClick={sendOtp}>
              Send OTP
            </Button>
          </div>
          {hint && <p className="text-xs font-bold text-amber-800 bg-amber-50 p-2 rounded-lg">{hint}</p>}
          <input
            required
            maxLength={6}
            placeholder="6-digit OTP"
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder="New Password"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
          />
          {msg && <p className="text-xs font-semibold text-blue-700">{msg}</p>}
          <Button type="submit" className="w-full">
            Reset Password
          </Button>
        </form>
      </Card>
      </div>
    </PortalCoverWrapper>
  );
}
