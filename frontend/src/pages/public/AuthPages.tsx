import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Eye, EyeOff, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Button, Card, Badge } from '../../components/ui/Primitives';
import { CURRENT_PORTAL, isAuthorizedForPortalRole, PORTAL_CONFIG, PortalMode } from '../../utils/portal';
import { WholesalerRegistrationPage } from '../wholesaler/WholesalerRegistrationPage';
import { RetailerRegistrationPage } from '../shopkeeper/RetailerRegistrationPage';
import { useLanguage } from '../../hooks/useLanguage';
import { translateRole } from '../../i18n/helpers';

function resolveSafeCustomerRedirect(raw: string | null): string {
  if (!raw || typeof raw !== 'string') return '/dashboard/customer';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return '/dashboard/customer';
  const blockedPrefixes = [
    '/dashboard/wholesaler',
    '/dashboard/shopkeeper',
    '/dashboard/business',
    '/dashboard/delivery',
    '/admin',
    '/b2b',
  ];
  if (blockedPrefixes.some((p) => trimmed.startsWith(p))) return '/dashboard/customer';
  return trimmed;
}

async function syncGuestCartAfterLogin() {
  const { guestCart, pincode, clearGuestCart } = useAppStore.getState();
  if (CURRENT_PORTAL !== 'customer' || guestCart.length === 0) return;
  try {
    await api.post('/carts/merge', {
      mode: 'b2c',
      pincode,
      items: guestCart.map((i) => ({ productId: i.productId, variantId: i.variantId, quantity: i.quantity })),
    });
    clearGuestCart();
  } catch {
    // preserve local guest cart if merge fails
  }
}

const PORTAL_COVER_COPY_HI: Record<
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
    eyebrow: 'थोक विक्रेता और डिस्ट्रीब्यूटर कमांड',
    headline: 'थोक स्टॉक सप्लाई करें',
    accent: 'भोपाल और म.प्र. भर में।',
    description:
      'मात्रा आधारित स्लैब दरें सेट करें, लाइव RFQ का तुरंत कोटेशन दें, सप्लायर क्रेडिट स्वीकृत करें और बल्क PO डिस्पैच करें।',
    highlights: [
      { title: 'मात्रा मूल्य स्लैब', desc: 'MOQ व कार्टन वॉल्यूम के अनुसार स्वचालित दरें' },
      { title: 'रिवर्स RFQ डेस्क', desc: 'बिज़नेस खरीदारों को रीयल-टाइम कोटेशन भेजें' },
      { title: 'स्वतंत्र बही-खाता', desc: 'सीधा सप्लायर क्रेडिट व सेटलमेंट ट्रैकिंग' },
      { title: 'ऑडिट-सुरक्षित नियंत्रण', desc: 'संशोधन प्रस्तावों पर खरीदार की सहमति आवश्यक' },
    ],
  },
  shopkeeper: {
    eyebrow: 'रिटेल किराना नियंत्रण केंद्र',
    headline: 'अपने स्टोर को सशक्त बनाएँ।',
    accent: 'ऑनलाइन व ऑफ़लाइन बेचें।',
    description:
      '18-मिनट की तेज़ स्थानीय डिलीवरी चलाएँ, POS काउंटर बिलिंग ट्रैक करें और डिजिटल खाता बही को रीयल-टाइम में प्रबंधित करें।',
    highlights: [
      { title: 'POS व इन्वेंटरी सिंक', desc: 'लाइव शेल्फ और बैच समाप्ति ट्रैकिंग' },
      { title: 'अपरिवर्तनीय डिजिटल खाता', desc: '7, 15 व 30 दिन की भरोसेमंद क्रेडिट सीमा' },
      { title: 'कमीशन पारदर्शिता', desc: 'स्पष्ट शुद्ध सेटलमेंट विवरण' },
      { title: 'सीधे मिलों से खरीदें', desc: 'B2B पर सीधे थोक स्टॉक मँगाएँ' },
    ],
  },
  business: {
    eyebrow: 'B2B बिज़नेस खरीदार पोर्टल',
    headline: 'थोक में खरीदें',
    accent: 'अपना मुनाफ़ा बढ़ाएँ।',
    description:
      'सत्यापित डिस्ट्रीब्यूटर्स की तुलना करें, अनुबंध दरें लॉक करें, मल्टी-सप्लायर ऑर्डर विभाजित करें और GST टैक्स इनवॉइस डाउनलोड करें।',
    highlights: [
      { title: 'सत्यापित थोक दरें', desc: 'GST विवरण सहित पारदर्शी स्लैब' },
      { title: 'मल्टी-सप्लायर विभाजन', desc: 'प्रत्येक थोक विक्रेता हेतु स्वतंत्र PO' },
      { title: 'RFQ से PO रूपांतरण', desc: 'स्वीकृत कोटेशन को एक क्लिक में PO में बदलें' },
      { title: 'सप्लायर क्रेडिट लाइन', desc: 'योग्य व्यवसाय नेट भुगतान शर्तें' },
    ],
  },
  delivery: {
    eyebrow: 'डिलीवरी फ़्लीट पार्टनर हब',
    headline: 'तेज़ डिस्पैच।',
    accent: 'तुरंत भुगतान ट्रैकिंग।',
    description:
      'B2C एक्सप्रेस व B2B बल्क डिलीवरी स्वीकार करें, सत्यापित पिकअप/डिलीवरी प्रमाण दर्ज करें और अपनी कमाई लाइव देखें।',
    highlights: [
      { title: 'लाइव रूट कतार', desc: 'भोपाल में निर्धारित पिनकोड पिकअप' },
      { title: 'OTP व प्रमाण कैप्चर', desc: 'सुरक्षित हैंडओवर पुष्टि' },
      { title: 'पारदर्शी कमाई', desc: 'प्रति डिलीवरी पेआउट लेज़र' },
      { title: 'तुरंत अलर्ट', desc: 'रीयल-टाइम डिस्पैच सूचनाएँ' },
    ],
  },
  customer: {
    eyebrow: 'भोपाल B2C किराना और खाता',
    headline: 'ताज़ा किराना।',
    accent: '18 मिनट में डिलीवरी।',
    description:
      'लाइव ऑर्डर ट्रैकिंग, कूपन और डिजिटल खाता सहायता के साथ भोपाल के भरोसेमंद स्थानीय किराना स्टोर से सामान मँगाएँ।',
    highlights: [
      { title: '18-मिनट किराना एक्सप्रेस', desc: 'आपके पिनकोड में सेवा देने वाले स्थानीय स्टोर' },
      { title: 'लाइव ऑर्डर ट्रैकिंग', desc: 'पैकिंग से दरवाज़े तक रीयल-टाइम स्थिति' },
      { title: 'डिजिटल खाता सुविधा', desc: 'भरोसेमंद दुकानों पर साप्ताहिक/मासिक भुगतान' },
      { title: 'सत्यापित स्टोर', desc: 'पारदर्शी MRP और तुरंत बचत' },
    ],
  },
  admin: {
    eyebrow: 'एंटरप्राइज़ कंट्रोल प्लेन',
    headline: 'रशनहब',
    accent: 'ऑपरेशंस हब।',
    description: 'समर्पित एंटरप्राइज़ एडमिन प्रमाणीकरण गेटवे के माध्यम से साइन इन करें।',
    highlights: [
      { title: '37 नियंत्रण मॉड्यूल', desc: 'पूर्ण B2C + B2B शासन' },
      { title: 'KYC व सेटलमेंट', desc: 'रीयल-टाइम ऑडिट अनुपालन' },
    ],
  },
};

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
      className="relative min-h-[calc(100vh-88px)] flex items-start lg:items-center py-5 sm:py-8 lg:py-10 px-3.5 sm:px-6 overflow-x-hidden bg-white"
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

export function LoginPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const safeCustomerRedirect = resolveSafeCustomerRedirect(searchParams.get('redirect'));
  const { user: storedUser, accessToken: storedToken, setAuth, logout } = useAppStore();
  const portalMeta = PORTAL_CONFIG[CURRENT_PORTAL];
  const requiredPortalRole = portalMeta.requiredRole || (CURRENT_PORTAL === 'customer' ? 'customer' : undefined);
  const cover = (isHindi ? PORTAL_COVER_COPY_HI[CURRENT_PORTAL] : PORTAL_COVER_COPY[CURRENT_PORTAL]) || PORTAL_COVER_COPY.customer;
  const [authTab, setAuthTab] = useState<'password' | 'otp'>('password');
  const [mobile, setMobile] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [devOtpHint, setDevOtpHint] = useState('');
  const [otpStatusMsg, setOtpStatusMsg] = useState('');
  const [sendingOtp, setSendingOtp] = useState(false);
  const [twoFactorRequired, setTwoFactorRequired] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [twoFactorDevOtp, setTwoFactorDevOtp] = useState('');
  const [useRecoveryCode, setUseRecoveryCode] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const verifyInFlightRef = useRef(false);
  const autoTimersRef = useRef<number[]>([]);

  const clearAutoTimers = () => {
    for (const id of autoTimersRef.current) {
      window.clearTimeout(id);
    }
    autoTimersRef.current = [];
  };

  useEffect(() => {
    if (
      storedUser &&
      storedToken &&
      (!isAuthorizedForPortalRole(storedUser, requiredPortalRole) ||
        (CURRENT_PORTAL === 'customer' && storedUser.activeRole !== 'customer'))
    ) {
      logout();
    }
    return () => clearAutoTimers();
  }, [storedUser, storedToken, requiredPortalRole, logout]);

  const performOtpLogin = async (code: string, targetMobile: string) => {
    const cleanPhone = targetMobile.replace(/\D/g, '').slice(0, 10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone) || !/^\d{6}$/.test(code) || verifyInFlightRef.current) {
      return;
    }
    verifyInFlightRef.current = true;
    setLoading(true);
    setError('');
    setOtpStatusMsg(isHindi ? 'OTP सत्यापित कर रहे हैं और लॉगिन हो रहा है...' : 'Verifying OTP & signing you in automatically...');
    try {
      if (CURRENT_PORTAL === 'wholesaler') {
        const trustedDeviceId = localStorage.getItem('rh_ws_trusted_device_id') || undefined;
        const res = await api.post('/wholesalers/verify-otp', {
          mobile: cleanPhone,
          otp: code,
          ...(trustedDeviceId ? { trustedDeviceId } : {}),
        });
        const { user, accessToken, refreshToken } = res.data.data;
        setAuth({ user, accessToken, refreshToken });
        navigate('/dashboard/wholesaler');
        return;
      }

      const res = await api.post('/auth/login', { mobile: cleanPhone, otpCode: code, portal: CURRENT_PORTAL });
      const { user, accessToken, refreshToken } = res.data.data;
      if (!isAuthorizedForPortalRole(user, requiredPortalRole)) {
        logout();
        setOtpStatusMsg('');
        setError(
          isHindi
            ? `यह खाता ${portalMeta.label} पोर्टल के लिए अधिकृत नहीं है। कृपया सही पोर्टल से लॉगिन करें।`
            : `This account is not authorized for ${portalMeta.label}. Please sign in from the matching portal.`
        );
        verifyInFlightRef.current = false;
        return;
      }
      setAuth({ user, accessToken, refreshToken });
      await syncGuestCartAfterLogin();
      navigate(CURRENT_PORTAL === 'customer' ? safeCustomerRedirect : portalMeta.homePath, { replace: true });
    } catch (err: unknown) {
      verifyInFlightRef.current = false;
      setOtpStatusMsg('');
      const apiErr = err as { response?: { data?: { code?: string; details?: unknown } } };
      if (CURRENT_PORTAL === 'wholesaler' && apiErr?.response?.data?.code === 'WHOLESALER_ACCOUNT_NOT_APPROVED') {
        sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(apiErr.response.data.details || {}));
        navigate('/registration-status');
        return;
      }
      if (CURRENT_PORTAL === 'shopkeeper' && apiErr?.response?.data?.code === 'SHOP_ACCOUNT_NOT_APPROVED') {
        sessionStorage.setItem('rashanhub_shop_pending', JSON.stringify(apiErr.response.data.details || {}));
        navigate('/registration-status');
        return;
      }
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  const requestOtp = async () => {
    const cleanPhone = mobile.replace(/\D/g, '').slice(0, 10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      setError(t('common:states.invalidMobile'));
      return;
    }
    clearAutoTimers();
    verifyInFlightRef.current = false;
    setSendingOtp(true);
    setError('');
    setOtpCode('');
    setDevOtpHint('');
    setOtpStatusMsg(isHindi ? '6-अंकों का OTP जनरेट हो रहा है...' : 'Generating 6-digit OTP...');
    try {
      let devOtp = '';
      if (CURRENT_PORTAL === 'wholesaler') {
        const res = await api.post('/wholesalers/send-otp', { mobile: cleanPhone });
        const data = res.data.data || {};
        devOtp = String(data.devOtp || '').trim();
        setDevOtpHint(devOtp ? `DEV OTP: ${devOtp} (Valid 5 mins)` : 'OTP dispatched to your registered mobile');
      } else {
        const res = await api.post('/auth/otp/request', { mobile: cleanPhone, purpose: 'login' });
        const data = res.data.data || {};
        devOtp = String(data.devOtp || '').trim();
        setDevOtpHint(data.devModeHint || 'OTP dispatched');
      }

      if (/^\d{6}$/.test(devOtp)) {
        setOtpStatusMsg(
          isHindi
            ? 'OTP प्राप्त हुआ — बॉक्स में भरकर ऑटोमैटिक लॉगिन किया जा रहा है...'
            : 'OTP fetched into inbox — filling & signing in automatically...'
        );
        const t1 = window.setTimeout(() => {
          setOtpCode(devOtp);
          const t2 = window.setTimeout(() => {
            void performOtpLogin(devOtp, cleanPhone);
          }, 260);
          autoTimersRef.current.push(t2);
        }, 200);
        autoTimersRef.current.push(t1);
      } else {
        setOtpStatusMsg(isHindi ? 'कृपया अपने फ़ोन पर प्राप्त 6-अंकों का OTP दर्ज करें।' : 'Enter the 6-digit OTP sent to your mobile.');
      }
    } catch (err) {
      setOtpStatusMsg('');
      setError(getApiError(err));
    } finally {
      setSendingOtp(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (authTab === 'otp') {
      await performOtpLogin(otpCode.replace(/\D/g, '').slice(0, 6), mobile);
      return;
    }
    setLoading(true);
    setError('');
    try {
      if (CURRENT_PORTAL === 'wholesaler') {
        const trustedDeviceId = localStorage.getItem('rh_ws_trusted_device_id') || undefined;
        const clean2fa = twoFactorCode.trim();
        const res = await api.post('/wholesalers/login', {
          identifier: mobile,
          mobile,
          password,
          ...(trustedDeviceId ? { trustedDeviceId } : {}),
          ...(twoFactorRequired && clean2fa
            ? useRecoveryCode
              ? { recoveryCode: clean2fa }
              : { otpCode: clean2fa }
            : {}),
        });
        const { user, accessToken, refreshToken } = res.data.data;
        setAuth({ user, accessToken, refreshToken });
        navigate('/dashboard/wholesaler');
        return;
      }

      const res = await api.post('/auth/login', {
        identifier: mobile,
        ...( /^\d{10}$/.test(mobile.trim()) ? { mobile: mobile.trim() } : {} ),
        password,
        portal: CURRENT_PORTAL,
      });
      const { user, accessToken, refreshToken } = res.data.data;
      if (!isAuthorizedForPortalRole(user, requiredPortalRole)) {
        logout();
        setError(
          isHindi
            ? `यह खाता ${portalMeta.label} पोर्टल के लिए अधिकृत नहीं है। कृपया सही पोर्टल से लॉगिन करें।`
            : `This account is not authorized for ${portalMeta.label}. Please sign in from the matching portal.`
        );
        return;
      }
      setAuth({ user, accessToken, refreshToken });
      await syncGuestCartAfterLogin();
      navigate(CURRENT_PORTAL === 'customer' ? safeCustomerRedirect : portalMeta.homePath, { replace: true });
    } catch (err: unknown) {
      const apiErr = err as { response?: { data?: { code?: string; details?: Record<string, unknown> } } };
      if (CURRENT_PORTAL === 'wholesaler' && apiErr?.response?.data?.code === 'WHOLESALER_ACCOUNT_NOT_APPROVED') {
        sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(apiErr.response.data.details || {}));
        navigate('/registration-status');
        return;
      }
      if (CURRENT_PORTAL === 'shopkeeper' && apiErr?.response?.data?.code === 'SHOP_ACCOUNT_NOT_APPROVED') {
        sessionStorage.setItem('rashanhub_shop_pending', JSON.stringify(apiErr.response.data.details || {}));
        navigate('/registration-status');
        return;
      }
      if (CURRENT_PORTAL === 'wholesaler' && apiErr?.response?.data?.code === 'TWO_FACTOR_REQUIRED') {
        setTwoFactorRequired(true);
        setTwoFactorDevOtp(String(apiErr.response.data.details?.devOtp || ''));
        setError('');
        return;
      }
      setError(getApiError(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <PortalCoverWrapper>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-7 lg:gap-10 items-center">
        {/* Left Editorial Cover Column (shown below form on compact mobile so Login stays front-and-center) */}
        <div className="lg:col-span-7 space-y-5 order-2 lg:order-1">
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
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" /> {isHindi ? 'RBAC व JWT सुरक्षा' : 'RBAC & JWT Refresh Rotation'}
            </span>
            <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-slate-200/80">
              {isHindi ? 'भोपाल लाइव इकोसिस्टम • पोर्ट' : 'Bhopal Live Ecosystem • Port'} {portalMeta.port}
            </span>
          </div>
        </div>

        {/* Right Floating Glassmorphism Sign-In Card */}
        <div className="lg:col-span-5 order-1 lg:order-2">
          <Card className="backdrop-blur-2xl bg-gradient-to-b from-white/96 via-white/94 to-sky-50/60 border border-white rounded-3xl shadow-[0_24px_65px_-14px_rgba(30,58,138,0.16)] ring-1 ring-sky-100/90 p-5 sm:p-8 space-y-4 sm:space-y-5">
            <div className="text-center space-y-2">
              <div className="inline-flex items-center justify-center px-3.5 py-1.5 rounded-2xl bg-sky-50/90 border border-sky-100 shadow-xs">
                <img
                  src="/images/rashanhub-logo.png?v=3d"
                  alt="RashanHub"
                  className="h-9 sm:h-10 w-auto object-contain"
                />
              </div>
              <div>
                <Badge tone="blue">{translateRole(CURRENT_PORTAL, t).toUpperCase()}</Badge>
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900 leading-snug tracking-tight">
                {isHindi ? `${translateRole(CURRENT_PORTAL, t)} में साइन इन करें` : `Sign in to ${portalMeta.label}`}
              </h2>
              <p className="text-xs text-slate-500 leading-relaxed">{t('customer:auth.signInSubtitle')}</p>
            </div>

            <div className="flex bg-slate-100/90 p-1 rounded-xl border border-slate-200/80 gap-1">
              <button
                type="button"
                onClick={() => setAuthTab('password')}
                className={`flex-1 py-2.5 px-2 text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all ${
                  authTab === 'password'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5 shrink-0" /> {t('customer:auth.passwordTab')}
              </button>
              <button
                type="button"
                onClick={() => setAuthTab('otp')}
                className={`flex-1 py-2.5 px-2 text-xs font-bold rounded-lg inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all ${
                  authTab === 'otp'
                    ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white shadow-sm'
                    : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
              >
                <Smartphone className="w-3.5 h-3.5 shrink-0" /> {t('customer:auth.otpTab')}
              </button>
            </div>

            <form onSubmit={handleLogin} autoComplete="off" className="space-y-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  {(CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password'
                    ? isHindi
                      ? 'मोबाइल नंबर या ईमेल पता'
                      : 'Mobile Number or Email Address'
                    : t('customer:auth.mobileLabel')}
                </label>
                <div className="flex items-center h-11 border border-slate-300 rounded-xl bg-white overflow-hidden focus-within:border-blue-600 focus-within:ring-2 focus-within:ring-blue-500/20 transition">
                  {!((CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password') && (
                    <span className="h-full flex items-center px-3 text-xs font-bold text-slate-500 bg-slate-50 border-r border-slate-200 select-none">
                      +91
                    </span>
                  )}
                  <input
                    name="rashanhub_mobile"
                    type={(CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password' ? 'text' : 'tel'}
                    inputMode={(CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password' ? 'email' : 'numeric'}
                    autoComplete="off"
                    maxLength={(CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password' ? 100 : 10}
                    value={mobile}
                    onChange={(e) =>
                      setMobile(
                        (CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password'
                          ? e.target.value.trimStart()
                          : e.target.value.replace(/\D/g, ''),
                      )
                    }
                    required
                    className="w-full h-full px-3 text-sm font-semibold outline-none bg-transparent"
                    placeholder={
                      (CURRENT_PORTAL === 'wholesaler' || CURRENT_PORTAL === 'shopkeeper') && authTab === 'password'
                        ? isHindi
                          ? '9876543210 या owner@store.com'
                          : '9876543210 or owner@store.com'
                        : t('customer:auth.mobilePlaceholder')
                    }
                  />
                </div>
              </div>

              {authTab === 'password' ? (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1.5">{t('customer:auth.passwordLabel')}</label>
                  <div className="relative">
                    <input
                      name="rashanhub_password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="new-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      required
                      placeholder={t('customer:auth.passwordPlaceholder')}
                      className="w-full h-11 px-3.5 pr-10 border border-slate-300 rounded-xl text-sm bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition"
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
                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={otpCode}
                      onChange={(e) => {
                        const cleanOtp = e.target.value.replace(/\D/g, '').slice(0, 6);
                        setOtpCode(cleanOtp);
                        if (cleanOtp.length === 6 && !verifyInFlightRef.current) {
                          void performOtpLogin(cleanOtp, mobile);
                        }
                      }}
                      required
                      placeholder={isHindi ? '6 अंकों का OTP दर्ज करें' : 'Enter 6-digit OTP'}
                      className="flex-1 min-w-0 h-11 px-3.5 border border-slate-300 rounded-xl text-sm font-bold tracking-[0.18em] bg-white focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition"
                    />
                    <Button
                      type="button"
                      variant="outline"
                      loading={sendingOtp}
                      onClick={() => void requestOtp()}
                      className="h-11 px-3.5 sm:px-4 whitespace-nowrap shrink-0 text-xs font-extrabold rounded-xl"
                    >
                      <span className="sm:hidden">{isHindi ? 'OTP भेजें' : 'Send OTP'}</span>
                      <span className="hidden sm:inline">{t('customer:auth.sendOtpBtn')}</span>
                    </Button>
                  </div>
                  {otpStatusMsg && (
                    <p className="text-xs font-bold text-blue-800 bg-blue-50 px-3 py-2 rounded-xl border border-blue-200">
                      {otpStatusMsg}
                    </p>
                  )}
                  {devOtpHint && (
                    <p className="text-xs font-bold text-amber-800 bg-amber-50 px-3 py-2 rounded-xl border border-amber-200 text-center">
                      {devOtpHint}
                    </p>
                  )}
                </div>
              )}

              {twoFactorRequired && authTab === 'password' && (
                <div className="p-3.5 rounded-xl bg-blue-50/90 border border-blue-200 space-y-2.5">
                  <div className="flex items-center justify-between text-xs font-bold text-blue-950">
                    <span>
                      {useRecoveryCode
                        ? isHindi
                          ? 'बैकअप रिकवरी कोड दर्ज करें'
                          : 'Enter Backup Recovery Code'
                        : isHindi
                        ? '2FA सत्यापन कोड दर्ज करें'
                        : 'Enter 2FA Verification Code'}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setUseRecoveryCode((v) => !v);
                        setTwoFactorCode('');
                      }}
                      className="text-[11px] font-bold text-blue-700 hover:underline"
                    >
                      {useRecoveryCode
                        ? isHindi
                          ? 'OTP कोड का उपयोग करें'
                          : 'Use 6-digit OTP'
                        : isHindi
                        ? 'बैकअप रिकवरी कोड उपयोग करें'
                        : 'Use Backup Code'}
                    </button>
                  </div>
                  {twoFactorDevOtp && !useRecoveryCode && (
                    <div className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                      DEV 2FA OTP: <span className="font-mono">{twoFactorDevOtp}</span>
                    </div>
                  )}
                  <input
                    type="text"
                    required
                    value={twoFactorCode}
                    onChange={(e) => setTwoFactorCode(e.target.value)}
                    placeholder={useRecoveryCode ? 'XXXX-XXXX' : '6-digit verification code'}
                    className="w-full h-10 px-3 rounded-xl border border-blue-300 bg-white text-sm font-mono tracking-widest"
                  />
                </div>
              )}

              {error && <p className="text-xs font-bold text-rose-600 bg-rose-50 px-3 py-2.5 rounded-xl border border-rose-200">{error}</p>}

              <Button type="submit" loading={loading} className="w-full h-11 rounded-xl shadow-md shadow-blue-600/20" size="lg">
                {t('customer:auth.signInBtn')}
              </Button>
            </form>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 pt-2 border-t border-slate-100">
              <Link to="/register" className="font-bold text-blue-600 hover:underline">
                {t('customer:auth.newUser')}
              </Link>
              <Link to="/forgot-password" className="font-semibold text-slate-600 hover:text-blue-600 hover:underline">
                {t('customer:auth.forgotPassword')}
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
  if (CURRENT_PORTAL === 'shopkeeper') {
    return <RetailerRegistrationPage />;
  }
  return <CustomerRegisterView />;
}

function CustomerRegisterView() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const safeCustomerRedirect = resolveSafeCustomerRedirect(searchParams.get('redirect'));
  const { setAuth } = useAppStore();

  const [form, setForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    password: '',
    addressLine1: '',
    pincode: '462001',
    requestedRole: 'customer',
    referralCode: '',
    termsAccepted: true,
  });
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (/^\+?\d[\d\s()-]{6,16}$/.test(form.fullName.trim())) {
      setError(isHindi ? 'कृपया फ़ोन नंबर की जगह अपना पूरा नाम दर्ज करें।' : 'Please enter your full name, not a phone number.');
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await api.post('/auth/register', form);
      const { user, accessToken, refreshToken } = res.data.data;
      setAuth({ user, accessToken, refreshToken });
      await syncGuestCartAfterLogin();
      navigate(safeCustomerRedirect);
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
          <h1 className="text-2xl font-extrabold text-slate-900">{t('customer:auth.createAccountTitle')}</h1>
          <p className="text-xs text-slate-500 mt-1">{t('customer:auth.createAccountSubtitle')}</p>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <input
            required
            placeholder={t('customer:auth.fullNameLabel')}
            value={form.fullName}
            onChange={(e) => setForm({ ...form, fullName: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            maxLength={10}
            placeholder={t('customer:auth.mobileLabel')}
            value={form.mobile}
            onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, '') })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            type="email"
            placeholder={t('customer:auth.emailLabel')}
            value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder={isHindi ? 'पासवर्ड (न्यूनतम 6 अक्षर)' : 'Password (min 6 chars)'}
            value={form.password}
            onChange={(e) => setForm({ ...form, password: e.target.value })}
            className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
          />
          <div className="grid grid-cols-3 gap-2">
            <input
              required
              placeholder={t('customer:auth.addressLabel')}
              value={form.addressLine1}
              onChange={(e) => setForm({ ...form, addressLine1: e.target.value })}
              className="col-span-2 px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            <input
              required
              maxLength={6}
              placeholder={t('customer:auth.pincodeLabel')}
              value={form.pincode}
              onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })}
              className="px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm font-bold"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">{t('customer:auth.accountPurposeLabel')}</label>
            <select
              value={form.requestedRole}
              onChange={(e) => setForm({ ...form, requestedRole: e.target.value })}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm bg-white"
            >
              <option value="customer">{t('common:roles.customer')} (B2C)</option>
            </select>
          </div>
          <div>
            <input
              placeholder={isHindi ? 'रेफ़रल कोड (वैकल्पिक)' : 'Referral Code (Optional)'}
              value={form.referralCode}
              onChange={(e) => setForm({ ...form, referralCode: e.target.value.toUpperCase() })}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm uppercase"
            />
          </div>
          <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
            <input
              type="checkbox"
              checked={form.termsAccepted}
              onChange={(e) => setForm({ ...form, termsAccepted: e.target.checked })}
              required
              className="mt-0.5"
            />
            <span>
              {isHindi ? (
                <>
                  मैं <Link to="/page/terms" className="text-blue-600 underline font-semibold">सेवा की शर्तों</Link> और{' '}
                  <Link to="/page/privacy" className="text-blue-600 underline font-semibold">गोपनीयता नीति</Link> से सहमत हूँ।
                </>
              ) : (
                <>
                  I agree to the{' '}
                  <Link to="/page/terms" className="text-blue-600 underline font-semibold">Terms of Service</Link> and{' '}
                  <Link to="/page/privacy" className="text-blue-600 underline font-semibold">Privacy Policy</Link>.
                </>
              )}
            </span>
          </label>
          {error && <p className="text-xs font-bold text-rose-600">{error}</p>}
          <Button type="submit" loading={loading} className="w-full" size="lg">
            {isHindi ? 'पंजीकरण करें व आगे बढ़ें' : 'Register & Continue'}
          </Button>
        </form>
        <p className="text-xs text-center text-slate-500">
          {t('customer:auth.haveAccount')}{' '}
          <Link to="/login" className="text-blue-600 font-bold hover:underline">
            {t('common:nav.login')}
          </Link>
        </p>
      </Card>
      </div>
    </PortalCoverWrapper>
  );
}

export function ForgotPasswordPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [mobile, setMobile] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [hint, setHint] = useState('');
  const [msg, setMsg] = useState('');

  const sendOtp = async () => {
    try {
      const r = await api.post('/auth/otp/request', { mobile, purpose: 'forgot_password' });
      const devOtp = String(r.data.data?.devOtp || '').trim();
      if (/^\d{6}$/.test(devOtp)) {
        setOtpCode(devOtp);
      }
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
        <h1 className="text-xl font-extrabold text-slate-900">{t('customer:auth.resetTitle')}</h1>
        <form onSubmit={resetPwd} className="space-y-3">
          <div className="flex gap-2">
            <input
              required
              maxLength={10}
              placeholder={t('customer:auth.mobileLabel')}
              value={mobile}
              onChange={(e) => setMobile(e.target.value.replace(/\D/g, ''))}
              className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm"
            />
            <Button type="button" variant="outline" onClick={sendOtp}>
              {t('customer:auth.sendOtpBtn')}
            </Button>
          </div>
          {hint && <p className="text-xs font-bold text-amber-800 bg-amber-50 p-2 rounded-lg">{hint}</p>}
          <input
            required
            maxLength={6}
            placeholder={isHindi ? '6-अंकों का OTP' : '6-digit OTP'}
            value={otpCode}
            onChange={(e) => setOtpCode(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
          />
          <input
            required
            type="password"
            minLength={6}
            placeholder={t('customer:auth.newPasswordLabel')}
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full px-3 py-2 border border-slate-300 rounded-xl text-sm"
          />
          {msg && <p className="text-xs font-semibold text-blue-700">{msg}</p>}
          <Button type="submit" className="w-full">
            {t('customer:auth.resetPasswordBtn')}
          </Button>
        </form>
      </Card>
      </div>
    </PortalCoverWrapper>
  );
}
