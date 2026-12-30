import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCheck2,
  Landmark,
  MapPin,
  Navigation,
  Save,
  ScrollText,
  Store,
  Upload,
  UserCheck,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { ServiceablePincodeInput } from '../../components/ui/ServiceablePincodeInput';
import {
  BankIfscSelector,
  doesSelectedBankMatchIfsc,
  IfscLookupResult,
  IfscState,
} from '../../components/ui/BankIfscSelector';

interface OnboardingMetadata {
  states: Array<{ _id: string; name: string; nameHi?: string; state?: string }>;
  cities: Array<{ _id: string; name: string; state?: string; district?: string; pincodes?: string[] }>;
  areas: Array<{ _id: string; name: string; city?: string; state?: string; pincodes?: string[] }>;
  serviceablePincodes: Array<{ pincode: string; areaName?: string; city?: string; state?: string }>;
  agreements: Array<{
    _id: string;
    code: string;
    title: string;
    titleHi?: string;
    body: string;
    bodyHi?: string;
    version: string;
    isMandatory?: boolean;
  }>;
  storeTypes: string[];
  businessTypes: string[];
}

interface UploadedDocItem {
  docId?: string;
  docType: string;
  name: string;
  url: string;
  fileKey?: string;
  publicId?: string;
  storageType?: 'cloudinary' | 'local_private';
  mimeType?: string;
  sizeBytes?: number;
}

const STEP_LABELS = [
  { id: 1, en: 'Owner Details', hi: 'मालिक का विवरण', icon: <UserCheck className="w-4 h-4" /> },
  { id: 2, en: 'Shop Details', hi: 'दुकान का विवरण', icon: <Store className="w-4 h-4" /> },
  { id: 3, en: 'Business Reg.', hi: 'व्यापार पंजीकरण', icon: <Building2 className="w-4 h-4" /> },
  { id: 4, en: 'Address & PIN', hi: 'पता व पिनकोड', icon: <MapPin className="w-4 h-4" /> },
  { id: 5, en: 'Service Areas', hi: 'सेवा क्षेत्र', icon: <Navigation className="w-4 h-4" /> },
  { id: 6, en: 'Bank Details', hi: 'बैंक विवरण', icon: <Landmark className="w-4 h-4" /> },
  { id: 7, en: 'KYC Documents', hi: 'KYC दस्तावेज़', icon: <FileCheck2 className="w-4 h-4" /> },
  { id: 8, en: 'Agreements', hi: 'अनुबंध व सबमिट', icon: <ScrollText className="w-4 h-4" /> },
];

export function RetailerRegistrationPage() {
  const { user, accessToken: token, setAuth } = useAppStore();
  const { isHindi } = useLanguage();
  const navigate = useNavigate();

  const [step, setStep] = useState(1);
  const [meta, setMeta] = useState<OnboardingMetadata | null>(null);
  const [error, setError] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [uploadingDocType, setUploadingDocType] = useState<string | null>(null);

  const [form, setForm] = useState({
    ownerFullName: user?.fullName || '',
    mobile: user?.mobile || '',
    secondaryMobile: '',
    ownerEmail: user?.email || '',
    password: '',
    ownerResidentialAddress: '',
    name: '',
    shopType: 'Kirana / General Store',
    description: '',
    yearsInOperation: '2',
    openTime: '07:00',
    closeTime: '22:00',
    weeklyOffDays: [] as string[],
    businessName: '',
    businessType: 'Proprietorship',
    gstRegistered: false,
    gstin: '',
    panNumber: '',
    businessRegistrationNumber: '',
    fssaiNumber: '',
    country: 'India',
    state: 'Madhya Pradesh',
    city: 'Bhopal',
    district: 'Bhopal',
    areaName: '',
    pincode: '462001',
    address: '',
    lat: 23.2599,
    lng: 77.4126,
    serviceablePincodes: ['462001'] as string[],
    deliveryRadiusKm: '6',
    estimatedDeliveryMins: '25',
    minOrderRupees: '99',
    creditEnabled: true,
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    bankName: '',
    bankCode: '',
    upiId: '',
    ifscDetails: null as IfscLookupResult | null,
    documents: [] as UploadedDocItem[],
    acceptedAgreementIds: [] as string[],
    termsAccepted: false,
  });
  const [step6IfscState, setStep6IfscState] = useState<IfscState>('idle');
  const [step6BankValid, setStep6BankValid] = useState(false);
  const [step6BankReason, setStep6BankReason] = useState<string | undefined>(undefined);

  useEffect(() => {
    void (async () => {
      try {
        const res = await api.get('/shopkeeper/onboarding/metadata');
        setMeta(res.data.data);
      } catch {
        // Non-blocking fallback
      }
      if (token) {
        try {
          const dRes = await api.get('/shopkeeper/onboarding/draft');
          const { draft, existingShop } = dRes.data.data || {};
          if (existingShop && ['approved'].includes(existingShop.approvalStatus)) {
            navigate('/dashboard/shopkeeper', { replace: true });
            return;
          }
          if (existingShop && ['pending', 'under_review'].includes(existingShop.approvalStatus)) {
            navigate('/registration-status', { replace: true });
            return;
          }
          if (draft?.formData) {
            setForm((p) => ({ ...p, ...draft.formData }));
            if (draft.currentStep) setStep(Number(draft.currentStep));
          } else if (existingShop) {
            setForm((p) => ({
              ...p,
              name: existingShop.name || p.name,
              businessName: existingShop.businessName || p.businessName,
              businessType: existingShop.businessType || p.businessType,
              shopType: existingShop.shopType || p.shopType,
              address: existingShop.address || p.address,
              pincode: existingShop.pincode || p.pincode,
              city: existingShop.city || p.city,
              state: existingShop.state || p.state,
              serviceablePincodes: existingShop.serviceablePincodes?.length
                ? existingShop.serviceablePincodes
                : p.serviceablePincodes,
              documents: existingShop.documents || p.documents,
            }));
          }
        } catch {
          // Safe fallback
        }
      }
    })();
  }, [token, navigate]);

  const adminPinSet = useMemo(
    () => new Set((meta?.serviceablePincodes || []).map((p) => p.pincode)),
    [meta]
  );

  const ensureAuthenticatedAccount = async () => {
    if (token) return true;
    if (!/^[6-9]\d{9}$/.test(form.mobile)) {
      setError(isHindi ? 'वैध 10-अंकीय मोबाइल नंबर दर्ज करें।' : 'Enter a valid 10-digit Indian mobile number.');
      return false;
    }
    if (!form.password || form.password.length < 6) {
      setError(
        isHindi
          ? 'पंजीकरण शुरू करने के लिए कम से कम 6 अक्षरों का पासवर्ड सेट करें।'
          : 'Set a password (min 6 characters) to create your retailer account and save progress.'
      );
      return false;
    }
    try {
      const regRes = await api.post('/auth/register', {
        fullName: form.ownerFullName.trim() || form.name.trim() || 'Retailer Owner',
        mobile: form.mobile.trim(),
        email: form.ownerEmail.trim() || undefined,
        password: form.password,
        addressLine1: form.ownerResidentialAddress.trim() || form.address.trim() || 'Retail Store Address',
        pincode: /^\d{6}$/.test(form.pincode) ? form.pincode : '462001',
        city: form.city || 'Bhopal',
        state: form.state || 'Madhya Pradesh',
        requestedRole: 'retail_shopkeeper',
        termsAccepted: true,
      });
      const { user: u, accessToken, refreshToken } = regRes.data.data;
      setAuth({ user: u, accessToken, refreshToken });
      return true;
    } catch (e: unknown) {
      const apiErr = e as { response?: { status?: number; data?: { code?: string } } };
      if (apiErr?.response?.data?.code === 'MOBILE_EXISTS' || apiErr?.response?.status === 409) {
        try {
          const loginRes = await api.post('/auth/login', { mobile: form.mobile.trim(), password: form.password });
          const { user: u, accessToken, refreshToken } = loginRes.data.data;
          setAuth({ user: u, accessToken, refreshToken });
          return true;
        } catch (le) {
          setError(getApiError(le));
          return false;
        }
      }
      setError(getApiError(e));
      return false;
    }
  };

  const handleSaveDraft = async () => {
    setError('');
    setStatusMsg('');
    const authed = await ensureAuthenticatedAccount();
    if (!authed) return;
    setSavingDraft(true);
    try {
      await api.put('/shopkeeper/onboarding/draft', {
        currentStep: step,
        formData: { ...form, password: '' },
      });
      setStatusMsg(isHindi ? `चरण ${step} का ड्राफ्ट सुरक्षित रूप से सेव हो गया।` : `Step ${step} draft saved securely.`);
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setSavingDraft(false);
    }
  };

  const handleUploadDoc = async (docType: string, label: string, file?: File) => {
    if (!file) return;
    const authed = await ensureAuthenticatedAccount();
    if (!authed) return;
    setUploadingDocType(docType);
    setError('');
    try {
      const fd = new FormData();
      fd.append('docType', docType);
      fd.append('name', `${label} (${file.name})`);
      fd.append('file', file);
      const res = await api.post('/shopkeeper/onboarding/upload-doc', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const uploaded = res.data.data as UploadedDocItem;
      setForm((prev) => ({
        ...prev,
        documents: [...prev.documents.filter((d) => d.docType !== docType), uploaded],
      }));
      setStatusMsg(isHindi ? `${label} अपलोड हो गया।` : `${label} uploaded securely.`);
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setUploadingDocType(null);
    }
  };

  const handleDetectGps = () => {
    if (!navigator.geolocation) {
      setError(isHindi ? 'ब्राउज़र GPS का समर्थन नहीं करता।' : 'Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setForm((p) => ({ ...p, lat: Number(pos.coords.latitude.toFixed(6)), lng: Number(pos.coords.longitude.toFixed(6)) }));
        setStatusMsg(isHindi ? 'स्टोर GPS लोकेशन कैप्चर हो गई।' : 'Store GPS coordinates captured.');
      },
      () => setError(isHindi ? 'GPS अनुमति अस्वीकृत हुई।' : 'Location permission declined.')
    );
  };

  const validateCurrentStep = () => {
    setError('');
    if (step === 1) {
      if (!form.ownerFullName.trim() || !/^[6-9]\d{9}$/.test(form.mobile.trim()) || !form.ownerResidentialAddress.trim()) {
        setError(isHindi ? 'कृपया मालिक का नाम, वैध मोबाइल नंबर और पता दर्ज करें।' : 'Enter owner name, valid 10-digit mobile, and residential address.');
        return false;
      }
      if (!token && (!form.password || form.password.length < 6)) {
        setError(isHindi ? 'कृपया 6+ अक्षरों का पासवर्ड दर्ज करें।' : 'Set an account password (min 6 characters).');
        return false;
      }
    } else if (step === 2) {
      if (!form.name.trim() || !form.shopType.trim()) {
        setError(isHindi ? 'दुकान का नाम और प्रकार आवश्यक है।' : 'Shop name and type are required.');
        return false;
      }
    } else if (step === 3) {
      if (!form.businessName.trim()) {
        setError(isHindi ? 'व्यापार का कानूनी नाम दर्ज करें।' : 'Legal business name is required.');
        return false;
      }
      if (form.gstRegistered && form.gstin.trim().length !== 15) {
        setError(isHindi ? 'वैध 15-अंकीय GSTIN दर्ज करें।' : 'Enter a valid 15-character GSTIN.');
        return false;
      }
      if (form.panNumber && !/^[A-Z]{5}\d{4}[A-Z]$/i.test(form.panNumber.trim())) {
        setError(isHindi ? 'वैध 10-अंकीय PAN नंबर दर्ज करें (जैसे ABCDE1234F)।' : 'Enter a valid 10-character PAN (e.g., ABCDE1234F).');
        return false;
      }
    } else if (step === 4) {
      if (!/^\d{6}$/.test(form.pincode.trim()) || !form.address.trim()) {
        setError(isHindi ? 'पूर्ण पता और 6-अंकीय पिनकोड आवश्यक है।' : 'Complete store address and 6-digit PIN code are required.');
        return false;
      }
    } else if (step === 5) {
      if (!form.serviceablePincodes.length) {
        setError(isHindi ? 'कम से कम एक डिलीवरी पिनकोड चुनें।' : 'Add at least one serviceable delivery PIN code.');
        return false;
      }
      if (adminPinSet.size > 0) {
        const unsupported = form.serviceablePincodes.filter((p) => !adminPinSet.has(p));
        if (unsupported.length > 0) {
          setError(
            isHindi
              ? `एडमिन द्वारा स्वीकृत पिनकोड ही जोड़ें। अस्वीकृत: ${unsupported.join(', ')}`
              : `Only Admin-serviceable PIN codes are permitted. Unsupported: ${unsupported.join(', ')}`
          );
          return false;
        }
      }
    } else if (step === 6) {
      if (!form.accountHolderName.trim() || !/^\d{9,18}$/.test(form.accountNumber.trim()) || !form.bankName.trim()) {
        setError(
          isHindi
            ? 'खाताधारक का नाम, 9–18 अंकों का खाता नंबर और बैंक चुनें।'
            : 'Enter account holder name, valid 9–18 digit account number, and select a bank.'
        );
        return false;
      }
      if (form.accountNumber.trim() !== form.confirmAccountNumber.trim()) {
        setError(isHindi ? 'बैंक खाता संख्या मेल नहीं खाती।' : 'Account number and confirmation do not match.');
        return false;
      }
      if (step6IfscState !== 'verified' || !form.ifscDetails) {
        setError(step6BankReason || (isHindi ? 'कृपया वैध IFSC कोड सत्यापित करें।' : 'Please enter and verify a valid 11-character IFSC code.'));
        return false;
      }
      if (!doesSelectedBankMatchIfsc(form.bankName, form.bankCode, form.ifscDetails)) {
        setError(
          isHindi
            ? 'चयनित बैंक इस IFSC कोड से जुड़े बैंक से मेल नहीं खाता।'
            : 'The selected bank does not match the bank associated with this IFSC code.'
        );
        return false;
      }
    }
    return true;
  };

  const handleNext = async () => {
    if (!validateCurrentStep()) return;
    if (step === 1 && !token) {
      const okAuth = await ensureAuthenticatedAccount();
      if (!okAuth) return;
    }
    setStep((s) => Math.min(8, s + 1));
    setStatusMsg('');
  };

  const handleSubmitApplication = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.termsAccepted) {
      setError(isHindi ? 'आवेदन सबमिट करने से पहले नियम व अनुबंध स्वीकार करें।' : 'Accept the retailer agreements and platform policy before submitting.');
      return;
    }
    const authed = await ensureAuthenticatedAccount();
    if (!authed) return;
    setSubmitting(true);
    setError('');
    try {
      const res = await api.post('/shopkeeper/onboarding/submit', {
        ownerFullName: form.ownerFullName.trim(),
        mobile: form.mobile.trim(),
        secondaryMobile: form.secondaryMobile.trim(),
        ownerEmail: form.ownerEmail.trim(),
        password: form.password || undefined,
        ownerResidentialAddress: form.ownerResidentialAddress.trim(),
        name: form.name.trim(),
        shopType: form.shopType,
        description: form.description.trim(),
        yearsInOperation: Number(form.yearsInOperation) || 1,
        operatingHours: { open: form.openTime, close: form.closeTime },
        weeklyOffDays: form.weeklyOffDays,
        businessName: form.businessName.trim(),
        businessType: form.businessType,
        gstRegistered: form.gstRegistered,
        gstin: form.gstRegistered ? form.gstin.trim().toUpperCase() : '',
        panNumber: form.panNumber.trim().toUpperCase(),
        businessRegistrationNumber: form.businessRegistrationNumber.trim(),
        fssaiNumber: form.fssaiNumber.trim(),
        country: form.country,
        state: form.state,
        city: form.city,
        district: form.district,
        areaName: form.areaName,
        pincode: form.pincode.trim(),
        address: form.address.trim(),
        lat: form.lat,
        lng: form.lng,
        serviceablePincodes: form.serviceablePincodes,
        deliveryRadiusKm: Number(form.deliveryRadiusKm) || 6,
        estimatedDeliveryMins: Number(form.estimatedDeliveryMins) || 25,
        minOrderPaise: Math.max(0, Math.round((Number(form.minOrderRupees) || 0) * 100)),
        creditEnabled: form.creditEnabled,
        bankDetails: {
          accountHolderName: form.accountHolderName.trim(),
          accountNumber: form.accountNumber.trim(),
          ifscCode: form.ifscCode.trim().toUpperCase(),
          bankName: form.bankName.trim(),
          bankCode: form.bankCode.trim() || undefined,
          upiId: form.upiId.trim(),
        },
        documents: form.documents,
        acceptedAgreementIds: form.acceptedAgreementIds,
        termsAccepted: form.termsAccepted,
      });
      sessionStorage.setItem(
        'rashanhub_shop_pending',
        JSON.stringify({
          name: res.data?.data?.name,
          retailerCode: res.data?.data?.retailerCode,
          approvalStatus: res.data?.data?.approvalStatus || 'pending',
          accountStatus: res.data?.data?.accountStatus || 'inactive',
        })
      );
      navigate('/registration-status', { replace: true });
    } catch (e) {
      setError(getApiError(e));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Badge tone="blue">{isHindi ? '8-चरणीय रिटेलर ऑनबोर्डिंग' : '8-STEP RETAILER ONBOARDING'}</Badge>
          <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
            {isHindi ? 'RasahanHub पर अपना किराना स्टोर पंजीकृत करें' : 'Register Your Kirana & Grocery Store'}
          </h1>
          <p className="text-xs text-slate-600 mt-0.5">
            {isHindi
              ? 'ग्राहक बिक्री (B2C), काउंटर POS और थोक खरीद (B2B) के लिए एकीकृत स्टोर खाता।'
              : 'Unified B2C storefront, Counter POS, Digital Khata, and B2B Wholesale procurement account.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" loading={savingDraft} onClick={() => void handleSaveDraft()}>
            <Save className="w-3.5 h-3.5 mr-1.5" />
            {isHindi ? 'ड्राफ्ट सेव करें' : 'Save Draft'}
          </Button>
          <Link to="/login">
            <Button variant="ghost" size="sm">
              {isHindi ? 'पहले से खाता है? लॉगिन' : 'Already Registered? Login'}
            </Button>
          </Link>
        </div>
      </div>

      {/* 8-Step Progress Bar */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
        {STEP_LABELS.map((s) => {
          const active = s.id === step;
          const completed = s.id < step;
          return (
            <button
              key={s.id}
              type="button"
              onClick={() => s.id < step && setStep(s.id)}
              className={`p-2.5 rounded-2xl border text-left transition-all ${
                active
                  ? 'bg-gradient-to-br from-blue-600 to-blue-700 text-white border-blue-700 shadow-md'
                  : completed
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-white border-slate-200 text-slate-500'
              }`}
            >
              <div className="flex items-center justify-between text-[11px] font-black">
                <span>
                  {isHindi ? `चरण ${s.id}` : `Step ${s.id}`}
                </span>
                {completed ? <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> : s.icon}
              </div>
              <div className="text-[11px] font-bold mt-1 truncate">{isHindi ? s.hi : s.en}</div>
            </button>
          );
        })}
      </div>

      {error && <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700">{error}</div>}
      {statusMsg && <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">{statusMsg}</div>}

      <Card className="p-6 sm:p-8 rounded-3xl border border-sky-100 shadow-lg bg-white space-y-6">
        <form onSubmit={handleSubmitApplication} className="space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 1: मालिक का विवरण' : 'Step 1: Owner Details'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'मालिक का पूरा नाम *' : 'Owner Full Name *'}</label>
                  <input required value={form.ownerFullName} onChange={(e) => setForm({ ...form, ownerFullName: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'प्राथमिक मोबाइल नंबर *' : 'Primary Mobile (+91) *'}</label>
                  <input required maxLength={10} value={form.mobile} onChange={(e) => setForm({ ...form, mobile: e.target.value.replace(/\D/g, '') })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'वैकल्पिक मोबाइल' : 'Alternate Mobile'}</label>
                  <input maxLength={10} value={form.secondaryMobile} onChange={(e) => setForm({ ...form, secondaryMobile: e.target.value.replace(/\D/g, '') })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'ईमेल पता' : 'Email Address'}</label>
                  <input type="email" value={form.ownerEmail} onChange={(e) => setForm({ ...form, ownerEmail: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                {!token && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'खाता पासवर्ड (न्यूनतम 6 अक्षर) *' : 'Account Password (min 6 chars) *'}</label>
                    <input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                  </div>
                )}
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'मालिक का आवासीय पता *' : 'Owner Residential Address *'}</label>
                  <input required value={form.ownerResidentialAddress} onChange={(e) => setForm({ ...form, ownerResidentialAddress: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 2: दुकान का विवरण' : 'Step 2: Shop Profile & Operating Hours'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'दुकान / स्टोर का नाम *' : 'Shop Display Name *'}</label>
                  <input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'स्टोर प्रकार *' : 'Store Category / Type *'}</label>
                  <select value={form.shopType} onChange={(e) => setForm({ ...form, shopType: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm bg-white">
                    {(meta?.storeTypes || ['Kirana / General Store', 'Supermarket / Mini Mart', 'Dairy & Bakery']).map((st) => (
                      <option key={st} value={st}>{st}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'संचालन के वर्ष' : 'Years in Operation'}</label>
                  <input type="number" min={0} value={form.yearsInOperation} onChange={(e) => setForm({ ...form, yearsInOperation: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'खुलने का समय' : 'Opening Time'}</label>
                    <input type="time" value={form.openTime} onChange={(e) => setForm({ ...form, openTime: e.target.value })} className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'बंद होने का समय' : 'Closing Time'}</label>
                    <input type="time" value={form.closeTime} onChange={(e) => setForm({ ...form, closeTime: e.target.value })} className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm" />
                  </div>
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'स्टोर विवरण' : 'Store Description'}</label>
                  <textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full p-3 rounded-xl border border-slate-300 text-sm" />
                </div>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 3: व्यापार और कर पंजीकरण' : 'Step 3: Business Registration & Tax'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'व्यापार का कानूनी नाम *' : 'Legal Business Name *'}</label>
                  <input required value={form.businessName} onChange={(e) => setForm({ ...form, businessName: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'व्यापार का स्वरूप *' : 'Business Entity Type *'}</label>
                  <select value={form.businessType} onChange={(e) => setForm({ ...form, businessType: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm bg-white">
                    {(meta?.businessTypes || ['Proprietorship', 'Partnership', 'Private Limited', 'LLP']).map((bt) => (
                      <option key={bt} value={bt}>{bt}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'PAN नंबर' : 'PAN Number'}</label>
                  <input maxLength={10} value={form.panNumber} onChange={(e) => setForm({ ...form, panNumber: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'FSSAI / गुमास्ता लाइसेंस नंबर' : 'FSSAI / Shop Act Number'}</label>
                  <input value={form.fssaiNumber} onChange={(e) => setForm({ ...form, fssaiNumber: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div className="sm:col-span-2 flex items-center gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
                  <input type="checkbox" id="gst-reg" checked={form.gstRegistered} onChange={(e) => setForm({ ...form, gstRegistered: e.target.checked })} className="w-4 h-4" />
                  <label htmlFor="gst-reg" className="text-xs font-bold text-slate-800">
                    {isHindi ? 'मेरा स्टोर GST पंजीकृत है' : 'My store has an active GST Registration (GSTIN)'}
                  </label>
                </div>
                {form.gstRegistered && (
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">15-Character GSTIN *</label>
                    <input maxLength={15} value={form.gstin} onChange={(e) => setForm({ ...form, gstin: e.target.value.toUpperCase() })} placeholder="23ABCDE1234F1Z5" className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono uppercase" />
                  </div>
                )}
              </div>
            </div>
          )}

          {step === 4 && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 4: स्टोर पता व पिनकोड' : 'Step 4: Store Address & GPS Coordinates'}</h2>
                <Button type="button" variant="outline" size="sm" onClick={handleDetectGps}>
                  <Navigation className="w-3.5 h-3.5 mr-1.5" />
                  {isHindi ? 'GPS से लोकेशन लें' : 'Detect Store GPS'}
                </Button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'राज्य *' : 'State *'}</label>
                  <input value={form.state} onChange={(e) => setForm({ ...form, state: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'शहर *' : 'City *'}</label>
                  <input value={form.city} onChange={(e) => setForm({ ...form, city: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'पिनकोड *' : 'Store PIN Code *'}</label>
                  <input maxLength={6} value={form.pincode} onChange={(e) => setForm({ ...form, pincode: e.target.value.replace(/\D/g, '') })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono" />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'पूरा दुकान पता *' : 'Complete Shop Address *'}</label>
                  <input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div className="sm:col-span-3 text-xs text-slate-500">
                  GPS: <span className="font-mono font-bold text-slate-800">{form.lat}, {form.lng}</span>
                </div>
              </div>
            </div>
          )}

          {step === 5 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 5: सेवा योग्य डिलीवरी क्षेत्र' : 'Step 5: Serviceable Delivery Locations'}</h2>
              <ServiceablePincodeInput
                pincodes={form.serviceablePincodes}
                onChange={(next) => setForm({ ...form, serviceablePincodes: next })}
                businessPincode={form.pincode}
              />
              {meta?.serviceablePincodes && meta.serviceablePincodes.length > 0 && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="text-xs font-bold text-slate-700">
                    {isHindi ? 'एडमिन द्वारा स्वीकृत पिनकोड (क्लिक कर जोड़ें):' : 'Admin-Approved Serviceable PINs (click to add):'}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {meta.serviceablePincodes.slice(0, 20).map((p) => (
                      <button
                        key={p.pincode}
                        type="button"
                        onClick={() =>
                          !form.serviceablePincodes.includes(p.pincode) &&
                          setForm((prev) => ({ ...prev, serviceablePincodes: [...prev.serviceablePincodes, p.pincode] }))
                        }
                        className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-xs font-mono hover:border-blue-500 hover:text-blue-700"
                      >
                        {p.pincode} {p.areaName ? `• ${p.areaName}` : ''}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'डिलीवरी दायरा (km)' : 'Delivery Radius (km)'}</label>
                  <input type="number" min={1} max={100} value={form.deliveryRadiusKm} onChange={(e) => setForm({ ...form, deliveryRadiusKm: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'अनुमानित डिलीवरी (मिनट)' : 'Est. Delivery Time (mins)'}</label>
                  <input type="number" min={5} max={240} value={form.estimatedDeliveryMins} onChange={(e) => setForm({ ...form, estimatedDeliveryMins: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">{isHindi ? 'न्यूनतम ऑर्डर (₹)' : 'Minimum Order Value (₹)'}</label>
                  <input type="number" min={0} value={form.minOrderRupees} onChange={(e) => setForm({ ...form, minOrderRupees: e.target.value })} className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm" />
                </div>
              </div>
            </div>
          )}

          {step === 6 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 6: बैंक और पेआउट विवरण' : 'Step 6: Settlement Bank Account Details'}</h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'पूर्ण भारतीय बैंक सूची से अपना बैंक चुनें या IFSC कोड दर्ज कर शाखा विवरण स्वचालित प्राप्त करें। खाता नंबर एन्क्रिप्टेड रूप में सुरक्षित रहेगा।'
                  : 'Select your bank from the complete Indian bank directory or enter your IFSC code for automatic RBI branch lookup. Account numbers are encrypted at rest.'}
              </p>
              <BankIfscSelector
                value={{
                  accountHolderName: form.accountHolderName,
                  accountNumber: form.accountNumber,
                  confirmAccountNumber: form.confirmAccountNumber,
                  bankName: form.bankName,
                  bankCode: form.bankCode,
                  ifscCode: form.ifscCode,
                  upiId: form.upiId,
                  ifscDetails: form.ifscDetails,
                }}
                onChange={(nextBank) =>
                  setForm((prev) => ({
                    ...prev,
                    accountHolderName: nextBank.accountHolderName,
                    accountNumber: nextBank.accountNumber,
                    confirmAccountNumber: nextBank.confirmAccountNumber,
                    bankName: nextBank.bankName,
                    bankCode: nextBank.bankCode || '',
                    ifscCode: nextBank.ifscCode,
                    upiId: nextBank.upiId || '',
                    ifscDetails: nextBank.ifscDetails ?? null,
                  }))
                }
                onIfscStateChange={setStep6IfscState}
                onValidityChange={(valid, reason) => {
                  setStep6BankValid(valid);
                  setStep6BankReason(reason);
                }}
              />
            </div>
          )}

          {step === 7 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 7: निजी KYC और व्यापार दस्तावेज़' : 'Step 7: Private KYC Document Uploads'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {[
                  { docType: 'identity_proof', en: 'Owner Identity Proof (Aadhaar/Passport)', hi: 'मालिक पहचान पत्र (आधार)' },
                  { docType: 'pan_card', en: 'PAN Card Copy', hi: 'PAN कार्ड कॉपी' },
                  { docType: 'shop_license', en: 'Shop Act / Trade / FSSAI License', hi: 'दुकान / ट्रेड / FSSAI लाइसेंस' },
                  { docType: 'gst_certificate', en: 'GST Certificate (if applicable)', hi: 'GST प्रमाणपत्र (यदि लागू हो)' },
                  { docType: 'bank_proof', en: 'Cancelled Cheque / Passbook Frontpage', hi: 'रद्द चेक / पासबुक' },
                  { docType: 'storefront_photo', en: 'Shop Front Photo', hi: 'दुकान के बाहर की फ़ोटो' },
                ].map((item) => {
                  const uploaded = form.documents.find((d) => d.docType === item.docType);
                  return (
                    <div key={item.docType} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold text-slate-800">{isHindi ? item.hi : item.en}</span>
                        {uploaded ? <Badge tone="green">Uploaded</Badge> : <Badge tone="slate">Optional / Pending</Badge>}
                      </div>
                      {uploaded && <p className="text-[11px] text-emerald-700 truncate">{uploaded.name}</p>}
                      <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-white border border-slate-300 text-xs font-bold text-blue-700 cursor-pointer hover:bg-sky-50">
                        <Upload className="w-3.5 h-3.5" />
                        {uploadingDocType === item.docType ? (isHindi ? 'अपलोड हो रहा है...' : 'Uploading...') : isHindi ? 'फ़ाइल चुनें (PDF/JPG/PNG)' : 'Choose File (PDF/JPG/PNG)'}
                        <input
                          type="file"
                          accept=".pdf,.png,.jpg,.jpeg,.webp"
                          className="hidden"
                          onChange={(e) => void handleUploadDoc(item.docType, item.en, e.target.files?.[0])}
                        />
                      </label>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {step === 8 && (
            <div className="space-y-4">
              <h2 className="text-lg font-black text-slate-900">{isHindi ? 'चरण 8: समीक्षा और अनुबंध स्वीकृति' : 'Step 8: Final Review & Digital Agreements'}</h2>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 rounded-2xl bg-sky-50/60 border border-sky-200 text-xs">
                <div><span className="text-slate-500">Shop Name:</span> <strong className="text-slate-900">{form.name}</strong></div>
                <div><span className="text-slate-500">Owner Mobile:</span> <strong className="text-slate-900">+91 {form.mobile}</strong></div>
                <div><span className="text-slate-500">Legal Entity:</span> <strong className="text-slate-900">{form.businessName} ({form.businessType})</strong></div>
                <div><span className="text-slate-500">City & PIN:</span> <strong className="text-slate-900">{form.city}, {form.pincode}</strong></div>
                <div><span className="text-slate-500">Serviceable PINs:</span> <strong className="text-slate-900">{form.serviceablePincodes.join(', ')}</strong></div>
                <div><span className="text-slate-500">KYC Documents Attached:</span> <strong className="text-slate-900">{form.documents.length}</strong></div>
              </div>

              {meta?.agreements && meta.agreements.length > 0 && (
                <div className="space-y-2.5">
                  <div className="text-xs font-extrabold text-slate-800">{isHindi ? 'रिटेलर अनुबंध:' : 'Platform & Commission Agreements:'}</div>
                  {meta.agreements.map((ag) => {
                    const checked = form.acceptedAgreementIds.includes(ag._id);
                    return (
                      <div key={ag._id} className="p-3.5 rounded-2xl border border-slate-200 space-y-1.5">
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={(e) =>
                              setForm((prev) => ({
                                ...prev,
                                acceptedAgreementIds: e.target.checked
                                  ? [...prev.acceptedAgreementIds, ag._id]
                                  : prev.acceptedAgreementIds.filter((id) => id !== ag._id),
                              }))
                            }
                            className="mt-1"
                          />
                          <div>
                            <div className="text-xs font-bold text-slate-900">
                              {isHindi && ag.titleHi ? ag.titleHi : ag.title} <span className="text-slate-500">(v{ag.version})</span>
                            </div>
                            <div className="text-[11px] text-slate-600 line-clamp-3 mt-0.5">
                              {(isHindi && ag.bodyHi ? ag.bodyHi : ag.body).replace(/<[^>]+>/g, '')}
                            </div>
                          </div>
                        </label>
                      </div>
                    );
                  })}
                </div>
              )}

              <label className="flex items-start gap-2.5 p-4 rounded-2xl bg-amber-50/70 border border-amber-200 cursor-pointer text-xs font-bold text-slate-900">
                <input
                  type="checkbox"
                  checked={form.termsAccepted}
                  onChange={(e) => setForm({ ...form, termsAccepted: e.target.checked })}
                  className="mt-0.5"
                />
                <span>
                  {isHindi
                    ? 'मैं प्रमाणित करता हूँ कि सभी विवरण व दस्तावेज़ सत्य हैं और मैं RasahanHub रिटेलर नियम व शर्तों को स्वीकार करता हूँ।'
                    : 'I certify that all information and KYC documents provided are accurate and accept the RasahanHub Retailer Platform Policies.'}
                </span>
              </label>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-slate-100">
            <Button
              type="button"
              variant="outline"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1))}
            >
              <ArrowLeft className="w-4 h-4 mr-1.5" />
              {isHindi ? 'पिछला चरण' : 'Previous'}
            </Button>

            {step < 8 ? (
              <Button
                type="button"
                disabled={step === 6 && !step6BankValid}
                onClick={() => void handleNext()}
              >
                {isHindi ? 'अगला चरण' : 'Save & Continue'}
                <ArrowRight className="w-4 h-4 ml-1.5" />
              </Button>
            ) : (
              <Button type="submit" loading={submitting}>
                <CheckCircle2 className="w-4 h-4 mr-1.5" />
                {isHindi ? 'सुपर एडमिन स्वीकृति के लिए सबमिट करें' : 'Submit Application for Admin Approval'}
              </Button>
            )}
          </div>
        </form>
      </Card>
    </div>
  );
}
