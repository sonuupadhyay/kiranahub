import React, { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { api, getApiError } from '../../services/api';
import { useAppStore, RoleName } from '../../store/useAppStore';
import { Button, Card, Badge } from '../../components/ui/Primitives';
import { CURRENT_PORTAL, PORTAL_CONFIG } from '../../utils/portal';

const ROLE_HOME: Record<RoleName, string> = {
  customer: '/dashboard/customer',
  business_buyer: '/dashboard/business',
  retail_shopkeeper: '/dashboard/shopkeeper',
  wholesaler: '/dashboard/wholesaler',
  delivery_partner: '/dashboard/delivery',
  admin: '/admin',
  super_admin: '/admin',
};

const DEMO_USERS = [
  { label: 'Customer (Aarav)', mobile: '9826000001', role: 'Customer' },
  { label: 'Shopkeeper (Mahesh)', mobile: '9827000001', role: 'Shopkeeper + POS + Khata' },
  { label: 'Business Buyer (Ankit)', mobile: '9828000001', role: 'Business Buyer' },
  { label: 'Wholesaler (Bansal)', mobile: '9829000001', role: 'Wholesaler' },
  { label: 'Delivery Partner (Ravi)', mobile: '9825000001', role: 'Delivery' },
  { label: 'Super Admin', mobile: '9999000001', role: 'Super Admin' },
];

export function LoginPage() {
  const navigate = useNavigate();
  const { setAuth } = useAppStore();
  const portalMeta = PORTAL_CONFIG[CURRENT_PORTAL];
  const [authTab, setAuthTab] = useState<'password' | 'otp'>('password');
  const [mobile, setMobile] = useState(portalMeta.defaultMobile);
  const [password, setPassword] = useState('Password@123');
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const requestOtp = async () => {
    setError('');
    try {
      const res = await api.post('/auth/otp/request', { mobile, purpose: 'login' });
      setDevOtpHint(res.data.data.devModeHint || 'OTP dispatched');
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError('');
    try {
      const payload = authTab === 'password' ? { mobile, password } : { mobile, otpCode };
      const res = await api.post('/auth/login', payload);
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      if (CURRENT_PORTAL !== 'customer') {
        navigate(portalMeta.homePath);
      } else {
        navigate(ROLE_HOME[user.activeRole as RoleName] || '/dashboard/customer');
      }
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-lg mx-auto px-4 py-12">
      <Card className="p-6 sm:p-8 space-y-5">
        <div>
          <Badge tone="green">SECURE AUTHENTICATION • {portalMeta.label.toUpperCase()}</Badge>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-2">Sign in to {portalMeta.label}</h1>
          <p className="text-xs text-slate-500 mt-1">Access B2C shopping, Digital Khata, B2B Wholesale, POS, or Admin</p>
        </div>

        <div className="flex bg-surface p-1 rounded-xl border border-slate-200">
          <button
            type="button"
            onClick={() => setAuthTab('password')}
            className={`flex-1 py-2 text-xs font-bold rounded-lg ${authTab === 'password' ? 'bg-white shadow text-slate-900' : 'text-slate-500'}`}
          >
            Password Login
          </button>
          <button
            type="button"
            onClick={() => setAuthTab('otp')}
            className={`flex-1 py-2 text-xs font-bold rounded-lg ${authTab === 'otp' ? 'bg-white shadow text-slate-900' : 'text-slate-500'}`}
          >
            Mobile OTP Login
          </button>
        </div>

        <form onSubmit={handleLogin} className="space-y-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1">Mobile Number</label>
            <input
              type="text"
              maxLength={10}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
              required
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-semibold"
              placeholder="10-digit Indian mobile"
            />
          </div>

          {authTab === 'password' ? (
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Password</label>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
              />
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ''))}
                  required
                  placeholder="Enter 6-digit OTP"
                  className="flex-1 px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-bold"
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
            Sign In
          </Button>
        </form>

        <div className="flex items-center justify-between text-xs text-slate-600">
          <Link to="/register" className="font-bold text-blue-600 hover:underline">
            New user? Create Account
          </Link>
          <Link to="/forgot-password" className="hover:underline">
            Forgot Password?
          </Link>
        </div>

        {/* Local Dev Quick Demo Switcher */}
        <div className="pt-4 border-t border-slate-100">
          <p className="text-[11px] font-bold uppercase text-slate-400 mb-2">
            Local Dev Quick-Fill (Password: Password@123)
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {DEMO_USERS.map((d) => (
              <button
                key={d.mobile}
                type="button"
                onClick={() => {
                  setMobile(d.mobile);
                  setPassword('Password@123');
                  setAuthTab('password');
                }}
                className="text-left p-2 rounded-xl bg-surface hover:bg-blue-50 border border-slate-200/70 text-[11px]"
              >
                <div className="font-bold text-slate-800">{d.label}</div>
                <div className="text-slate-500">{d.mobile} • {d.role}</div>
              </button>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}

export function RegisterPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setAuth } = useAppStore();

  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    password: '',
    addressLine1: '',
    pincode: '462001',
    requestedRole: params.get('role') || 'customer',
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
    <div className="max-w-lg mx-auto px-4 py-10">
      <Card className="p-6 sm:p-8 space-y-5">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Create RashanHub Account</h1>
          <p className="text-xs text-slate-500 mt-1">Register for B2C Grocery, Business Buying, or Seller Onboarding</p>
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
              <option value="business_buyer">Business Buyer (Kirana / Restaurant / Hotel)</option>
              <option value="retail_shopkeeper">Retail Shopkeeper (Kirana Store Owner)</option>
              <option value="wholesaler">Wholesaler / Distributor</option>
              <option value="delivery_partner">Delivery Partner</option>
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
    <div className="max-w-md mx-auto px-4 py-12">
      <Card className="p-6 space-y-4">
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
  );
}
