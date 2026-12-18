import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCheck2,
  FileText,
  Lock,
  ShieldCheck,
  Trash2,
  UploadCloud,
  UserCheck,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { useLanguage } from '../../hooks/useLanguage';

interface UploadedDoc {
  url: string;
  previewUrl: string;
  fileKey?: string;
  storageType?: 'cloudinary' | 'local_private';
  mimeType?: string;
  sizeBytes?: number;
  name: string;
}

type DocSlotKey = 'panCard' | 'businessCertificate' | 'gstCertificate' | 'shopPhoto' | 'ownerPhoto';

const FALLBACK_TYPES = [
  { name: 'Kirana Stores', requiresGstin: false },
  { name: 'Retail Grocery Stores', requiresGstin: false },
  { name: 'Restaurants', requiresGstin: false },
  { name: 'Hotels', requiresGstin: true },
  { name: 'Cafes', requiresGstin: false },
  { name: 'Cloud Kitchens', requiresGstin: false },
  { name: 'Canteens', requiresGstin: false },
  { name: 'Sweet Shops', requiresGstin: false },
  { name: 'Bakeries', requiresGstin: false },
  { name: 'Caterers', requiresGstin: false },
  { name: 'Hostels', requiresGstin: false },
  { name: 'Supermarkets', requiresGstin: true },
  { name: 'Food Businesses', requiresGstin: false },
  { name: 'Other Registered Businesses', requiresGstin: false },
];

export function B2BRegistrationPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);
  const [err, setErr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadingSlot, setUploadingSlot] = useState<DocSlotKey | null>(null);

  const catsQ = useQuery({
    queryKey: ['b2b-public-categories'],
    queryFn: async () => (await api.get('/b2b/categories')).data.data,
  });

  const businessTypes: { name: string; requiresGstin: boolean }[] =
    catsQ.data?.businessBuyerCategories?.length > 0
      ? catsQ.data.businessBuyerCategories
      : FALLBACK_TYPES;

  const [biz, setBiz] = useState({
    businessName: '',
    businessType: 'Kirana Stores',
    businessMobile: '',
    businessEmail: '',
    businessAddress: '',
    pincode: '462001',
    city: 'Bhopal',
    district: 'Bhopal',
    state: 'Madhya Pradesh',
    gstin: '',
    registrationNumber: '',
    password: '',
    confirmPassword: '',
  });

  const [owner, setOwner] = useState({
    sameAsBusiness: true,
    ownerName: '',
    ownerMobile: '',
    ownerEmail: '',
    ownerAddress: '',
    ownerPincode: '462001',
    ownerDistrict: 'Bhopal',
    ownerState: 'Madhya Pradesh',
    panNumber: '',
  });

  const [docs, setDocs] = useState<Partial<Record<DocSlotKey, UploadedDoc>>>({});
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);

  const selectedTypeCfg = businessTypes.find((t) => t.name === biz.businessType);
  const isGstinRequired = Boolean(selectedTypeCfg?.requiresGstin);

  const handleFileUpload = async (slot: DocSlotKey, file: File | undefined) => {
    if (!file) return;
    setErr('');
    if (file.size > 5 * 1024 * 1024) {
      setErr('File size must be under 5 MB');
      return;
    }
    const allowed = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/pdf'];
    if (!allowed.includes(file.type)) {
      setErr('Only JPG, JPEG, PNG, WEBP, or PDF files are allowed');
      return;
    }

    try {
      setUploadingSlot(slot);
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/business-buyers/upload-kyc', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const d = res.data.data;
      setDocs((prev) => ({
        ...prev,
        [slot]: {
          url: d.url,
          previewUrl: d.previewUrl || d.url,
          fileKey: d.fileKey,
          storageType: d.storageType,
          mimeType: d.mimeType,
          sizeBytes: d.sizeBytes,
          name: d.name || file.name,
        },
      }));
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setUploadingSlot(null);
    }
  };

  const validateStep1 = () => {
    setErr('');
    if (biz.businessName.trim().length < 2) return setErr('Enter valid Business Name'), false;
    if (!/^[6-9]\d{9}$/.test(biz.businessMobile)) return setErr('Enter a valid 10-digit Business Mobile number'), false;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(biz.businessEmail)) return setErr('Enter a valid Business Email address'), false;
    if (biz.businessAddress.trim().length < 5) return setErr('Enter complete Business Address'), false;
    if (!/^\d{6}$/.test(biz.pincode)) return setErr('Enter valid 6-digit Business Pincode'), false;
    if (isGstinRequired && !biz.gstin.trim()) {
      return setErr(`GSTIN is mandatory for ${biz.businessType}. Please enter your 15-character GSTIN.`), false;
    }
    if (biz.gstin.trim() && !/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/.test(biz.gstin.trim().toUpperCase())) {
      return setErr('GSTIN format looks invalid (must be 15 characters, e.g. 23AABCG1234F1Z5)'), false;
    }
    if (biz.password.length < 6) return setErr('Set an account password (min 6 characters) for B2B login'), false;
    if (biz.password !== biz.confirmPassword) return setErr('Passwords do not match'), false;
    if (owner.sameAsBusiness) {
      setOwner((prev) => ({
        ...prev,
        ownerMobile: prev.ownerMobile || biz.businessMobile,
        ownerEmail: prev.ownerEmail || biz.businessEmail,
        ownerAddress: prev.ownerAddress || biz.businessAddress,
        ownerPincode: prev.ownerPincode || biz.pincode,
        ownerDistrict: prev.ownerDistrict || biz.district,
        ownerState: prev.ownerState || biz.state,
      }));
    }
    return true;
  };

  const validateStep2 = () => {
    setErr('');
    if (owner.ownerName.trim().length < 2) return setErr('Enter Owner Full Name'), false;
    const mob = owner.sameAsBusiness ? owner.ownerMobile || biz.businessMobile : owner.ownerMobile;
    if (!/^[6-9]\d{9}$/.test(mob)) return setErr('Enter valid 10-digit Owner Mobile number'), false;
    const pin = owner.sameAsBusiness ? owner.ownerPincode || biz.pincode : owner.ownerPincode;
    if (!/^\d{6}$/.test(pin)) return setErr('Enter valid 6-digit Owner Pincode'), false;
    if (owner.panNumber.trim() && !/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(owner.panNumber.trim().toUpperCase())) {
      return setErr('PAN number must be 10 characters (e.g. ABCDE1234F)'), false;
    }
    return true;
  };

  const validateStep3 = () => {
    setErr('');
    if (!docs.panCard) return setErr('PAN Card upload is required'), false;
    if (!docs.shopPhoto) return setErr('Shop / Store Photograph upload is required'), false;
    if (!docs.ownerPhoto) return setErr('Owner Photograph upload is required'), false;
    return true;
  };

  const handleSubmit = async () => {
    setErr('');
    if (!validateStep3()) return;
    if (!termsAccepted || !privacyAccepted) {
      setErr('Please accept both the Terms & Conditions and Privacy Policy before submitting.');
      return;
    }

    try {
      setSubmitting(true);
      const res = await api.post('/business-buyers/register', {
        businessName: biz.businessName.trim(),
        businessType: biz.businessType,
        businessMobile: biz.businessMobile.trim(),
        businessEmail: biz.businessEmail.trim().toLowerCase(),
        businessAddress: biz.businessAddress.trim(),
        pincode: biz.pincode.trim(),
        city: biz.city.trim(),
        district: biz.district.trim(),
        state: biz.state.trim(),
        gstin: biz.gstin.trim().toUpperCase(),
        registrationNumber: biz.registrationNumber.trim(),
        password: biz.password,
        ownerName: owner.ownerName.trim(),
        ownerMobile: (owner.sameAsBusiness ? owner.ownerMobile || biz.businessMobile : owner.ownerMobile).trim(),
        ownerEmail: (owner.ownerEmail || biz.businessEmail).trim().toLowerCase(),
        ownerAddress: (owner.ownerAddress || biz.businessAddress).trim(),
        ownerPincode: (owner.ownerPincode || biz.pincode).trim(),
        ownerDistrict: (owner.ownerDistrict || biz.district).trim(),
        ownerState: (owner.ownerState || biz.state).trim(),
        panNumber: owner.panNumber.trim().toUpperCase(),
        documents: {
          panCard: docs.panCard,
          businessCertificate: docs.businessCertificate,
          gstCertificate: docs.gstCertificate,
          shopPhoto: docs.shopPhoto,
          ownerPhoto: docs.ownerPhoto,
        },
        termsAccepted: true,
        privacyAccepted: true,
      });

      const d = res.data.data;
      sessionStorage.setItem(
        'rashanhub_b2b_pending',
        JSON.stringify({
          ...d.businessProfile,
          resubmissionToken: d.resubmissionToken,
          mobile: biz.businessMobile.trim(),
        })
      );
      navigate('/b2b/pending-approval');
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setSubmitting(false);
    }
  };

  const STEPS = [
    { num: 1, title: t('customer:b2b.regStep1'), icon: Building2 },
    { num: 2, title: t('customer:b2b.regStep2'), icon: UserCheck },
    { num: 3, title: t('customer:b2b.regStep3'), icon: UploadCloud },
    { num: 4, title: t('customer:b2b.regStep4'), icon: ShieldCheck },
  ] as const;

  const DOC_SLOTS: { key: DocSlotKey; title: string; subtitle: string; required: boolean }[] = [
    {
      key: 'panCard',
      title: isHindi ? 'PAN कार्ड' : 'PAN Card',
      subtitle: isHindi
        ? 'अनिवार्य • व्यवसाय या स्वामी का PAN (JPG, PNG, PDF)'
        : 'Required • Business or Proprietor PAN (JPG, PNG, PDF)',
      required: true,
    },
    {
      key: 'shopPhoto',
      title: isHindi ? 'दुकान / व्यवसाय की फ़ोटो' : 'Shop / Business Photograph',
      subtitle: isHindi
        ? 'अनिवार्य • साइनबोर्ड सहित दुकान का बाहरी फ़ोटो'
        : 'Required • Front signage & store entrance photo',
      required: true,
    },
    {
      key: 'ownerPhoto',
      title: isHindi ? 'स्वामी की फ़ोटो' : 'Owner Photograph',
      subtitle: isHindi
        ? 'अनिवार्य • स्पष्ट पासपोर्ट साइज फ़ोटो'
        : 'Required • Clear passport-style portrait photo',
      required: true,
    },
    {
      key: 'businessCertificate',
      title: isHindi ? 'व्यवसाय पंजीकरण / उद्यम / गुमास्ता' : 'Business Registration / Udyam / Gumasta',
      subtitle: isHindi
        ? 'वैकल्पिक या व्यवसाय प्रकार के अनुसार लागू'
        : 'Optional or as applicable for your business type',
      required: false,
    },
    {
      key: 'gstCertificate',
      title: isHindi ? 'GST प्रमाणपत्र' : 'GST Certificate',
      subtitle: isGstinRequired
        ? isHindi
          ? 'होटल व सुपरमार्केट हेतु अनुशंसित'
          : 'Recommended for Hotels & Supermarkets'
        : isHindi
          ? 'यदि GST लागू न हो तो वैकल्पिक'
          : 'Optional if exempt from GST',
      required: false,
    },
  ];

  return (
    <div className="bg-slate-50 min-h-screen py-8 px-4">
      <div className="max-w-4xl mx-auto space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <Link to="/b2b" className="text-xs font-bold text-blue-700 hover:underline inline-flex items-center gap-1">
              <ArrowLeft className="w-3.5 h-3.5" /> {isHindi ? 'B2B थोक मार्केटप्लेस पर वापस जाएँ' : 'Back to B2B Wholesale Marketplace'}
            </Link>
            <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
              {t('customer:b2b.registerBusinessBtn')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 mt-0.5">
              {t('customer:b2b.heroDesc')}
            </p>
          </div>
          <Link
            to="/b2b/login"
            className="text-xs font-bold px-4 py-2 rounded-xl border border-slate-300 bg-white hover:bg-slate-100 text-slate-800"
          >
            {t('customer:b2b.buyerLoginBtn')} →
          </Link>
        </div>

        {/* 4-Step Progress Indicator */}
        <Card className="p-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {STEPS.map((s) => {
              const Icon = s.icon;
              const active = step === s.num;
              const done = step > s.num;
              return (
                <div
                  key={s.num}
                  className={`flex items-center gap-2.5 p-2.5 rounded-2xl border transition-all ${
                    active
                      ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                      : done
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-slate-50 text-slate-500 border-slate-200'
                  }`}
                >
                  <div
                    className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                      active ? 'bg-white/20' : done ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-200'
                    }`}
                  >
                    {done ? <CheckCircle2 className="w-4 h-4" /> : <Icon className="w-4 h-4" />}
                  </div>
                  <div className="min-w-0">
                    <div className="text-[10px] font-bold uppercase opacity-80">Step {s.num}</div>
                    <div className="text-xs font-extrabold truncate">{s.title}</div>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>

        {err && (
          <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-bold">
            {err}
          </div>
        )}

        {/* STEP 1: BUSINESS INFORMATION */}
        {step === 1 && (
          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-black text-slate-900">{t('customer:b2b.regStep1')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'व्यवसाय / फर्म का नाम *' : 'Business / Firm Name *'}
                </label>
                <input
                  value={biz.businessName}
                  onChange={(e) => setBiz({ ...biz, businessName: e.target.value })}
                  placeholder={isHindi ? 'उदा. शर्मा किराना एंड जनरल स्टोर' : 'e.g. Sharma Kirana & General Store'}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'व्यवसाय का प्रकार *' : 'Business Type *'}
                </label>
                <select
                  value={biz.businessType}
                  onChange={(e) => setBiz({ ...biz, businessType: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-white focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  {businessTypes.map((t) => (
                    <option key={t.name} value={t.name}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'व्यवसाय मोबाइल नंबर *' : 'Business Mobile Number *'}
                </label>
                <input
                  value={biz.businessMobile}
                  onChange={(e) => setBiz({ ...biz, businessMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  placeholder={t('customer:auth.mobilePlaceholder')}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'व्यवसाय ईमेल पता *' : 'Business Email Address *'}
                </label>
                <input
                  type="email"
                  value={biz.businessEmail}
                  onChange={(e) => setBiz({ ...biz, businessEmail: e.target.value })}
                  placeholder="orders@yourbusiness.in"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'पूरा व्यवसाय पता *' : 'Complete Business Address *'}
                </label>
                <input
                  value={biz.businessAddress}
                  onChange={(e) => setBiz({ ...biz, businessAddress: e.target.value })}
                  placeholder="Shop/Plot number, Market / Street / Landmark"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Pincode *</label>
                <input
                  value={biz.pincode}
                  onChange={(e) => setBiz({ ...biz, pincode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  placeholder="6-digit Pincode"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">City *</label>
                <input
                  value={biz.city}
                  onChange={(e) => setBiz({ ...biz, city: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">District *</label>
                <input
                  value={biz.district}
                  onChange={(e) => setBiz({ ...biz, district: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">State *</label>
                <input
                  value={biz.state}
                  onChange={(e) => setBiz({ ...biz, state: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  GSTIN {isGstinRequired ? '*' : '(Optional — Not mandatory for Kirana/Small Businesses)'}
                </label>
                <input
                  value={biz.gstin}
                  onChange={(e) => setBiz({ ...biz, gstin: e.target.value.toUpperCase().slice(0, 15) })}
                  placeholder="23AABCG1234F1Z5"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 uppercase font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Business Registration / Udyam Number (Optional)</label>
                <input
                  value={biz.registrationNumber}
                  onChange={(e) => setBiz({ ...biz, registrationNumber: e.target.value })}
                  placeholder="UDYAM-MP-00-0000000"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Account Password *</label>
                <input
                  type="password"
                  value={biz.password}
                  onChange={(e) => setBiz({ ...biz, password: e.target.value })}
                  placeholder="Min 6 characters"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Confirm Password *</label>
                <input
                  type="password"
                  value={biz.confirmPassword}
                  onChange={(e) => setBiz({ ...biz, confirmPassword: e.target.value })}
                  placeholder="Re-enter password"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
            <div className="flex justify-end pt-2">
              <Button onClick={() => validateStep1() && setStep(2)}>
                {t('common:actions.next')} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 2: OWNER INFORMATION */}
        {step === 2 && (
          <Card className="p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-black text-slate-900">{t('customer:b2b.regStep2')}</h2>
              <label className="flex items-center gap-2 text-xs font-bold text-blue-700 bg-blue-50 px-3 py-1.5 rounded-xl cursor-pointer">
                <input
                  type="checkbox"
                  checked={owner.sameAsBusiness}
                  onChange={(e) => setOwner({ ...owner, sameAsBusiness: e.target.checked })}
                />
                {isHindi ? 'व्यवसाय मोबाइल, ईमेल व पता कॉपी करें' : 'Copy Business Mobile, Email & Address'}
              </label>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Owner Full Name *</label>
                <input
                  value={owner.ownerName}
                  onChange={(e) => setOwner({ ...owner, ownerName: e.target.value })}
                  placeholder="Proprietor / Authorized Signatory Name"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Owner Mobile Number *</label>
                <input
                  value={owner.sameAsBusiness ? owner.ownerMobile || biz.businessMobile : owner.ownerMobile}
                  onChange={(e) => setOwner({ ...owner, ownerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
                  placeholder="10-digit mobile"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Owner Email</label>
                <input
                  type="email"
                  value={owner.sameAsBusiness ? owner.ownerEmail || biz.businessEmail : owner.ownerEmail}
                  onChange={(e) => setOwner({ ...owner, ownerEmail: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">PAN Number (Optional text alongside PAN upload)</label>
                <input
                  value={owner.panNumber}
                  onChange={(e) => setOwner({ ...owner, panNumber: e.target.value.toUpperCase().slice(0, 10) })}
                  placeholder="ABCDE1234F"
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 uppercase font-mono focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Owner Residential / Correspondence Address *</label>
                <input
                  value={owner.sameAsBusiness ? owner.ownerAddress || biz.businessAddress : owner.ownerAddress}
                  onChange={(e) => setOwner({ ...owner, ownerAddress: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Owner Pincode *</label>
                <input
                  value={owner.sameAsBusiness ? owner.ownerPincode || biz.pincode : owner.ownerPincode}
                  onChange={(e) => setOwner({ ...owner, ownerPincode: e.target.value.replace(/\D/g, '').slice(0, 6) })}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-200 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">District *</label>
                  <input
                    value={owner.sameAsBusiness ? owner.ownerDistrict || biz.district : owner.ownerDistrict}
                    onChange={(e) => setOwner({ ...owner, ownerDistrict: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">State *</label>
                  <input
                    value={owner.sameAsBusiness ? owner.ownerState || biz.state : owner.ownerState}
                    onChange={(e) => setOwner({ ...owner, ownerState: e.target.value })}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(1)}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t('common:actions.back')}
              </Button>
              <Button onClick={() => validateStep2() && setStep(3)}>
                {t('common:actions.next')} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 3: KYC & BUSINESS DOCUMENTS */}
        {step === 3 && (
          <Card className="p-6 space-y-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-lg font-black text-slate-900">{t('customer:b2b.regStep3')}</h2>
                <p className="text-xs text-slate-600">
                  {isHindi
                    ? 'फ़ाइलें सुरक्षित सर्वर स्टोरेज पर निजी रूप से सहेजी जाती हैं और केवल आप व सत्यापित एडमिन उन्हें देख सकते हैं।'
                    : 'Files are stored privately on secure server storage and accessible only to you and verified RashanHub compliance admins.'}
                </p>
              </div>
              <span className="inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full bg-blue-50 text-blue-700">
                <Lock className="w-3.5 h-3.5" /> {isHindi ? 'सुरक्षित KYC वॉल्ट' : 'Private KYC Vault'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {DOC_SLOTS.map((slot) => {
                const uploaded = docs[slot.key];
                const isUploading = uploadingSlot === slot.key;
                const isPdf = uploaded?.mimeType?.includes('pdf');
                return (
                  <div
                    key={slot.key}
                    className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 flex flex-col justify-between gap-3"
                  >
                    <div>
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-extrabold text-slate-900">{slot.title}</span>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            uploaded
                              ? 'bg-emerald-100 text-emerald-800'
                              : slot.required
                                ? 'bg-amber-100 text-amber-800'
                                : 'bg-slate-200 text-slate-700'
                          }`}
                        >
                          {uploaded ? 'Uploaded' : slot.required ? 'Required' : 'Optional'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{slot.subtitle}</p>
                    </div>

                    {uploaded ? (
                      <div className="bg-white rounded-xl border border-slate-200 p-2.5 space-y-2">
                        {isPdf ? (
                          <div className="h-24 rounded-lg bg-blue-50 flex flex-col items-center justify-center text-blue-700">
                            <FileText className="w-6 h-6" />
                            <span className="text-[11px] font-bold truncate max-w-[90%] mt-1">{uploaded.name}</span>
                          </div>
                        ) : (
                          <img
                            src={uploaded.previewUrl}
                            alt={slot.title}
                            className="h-24 w-full object-cover rounded-lg border border-slate-100"
                          />
                        )}
                        <div className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate text-slate-600 font-medium">{uploaded.name}</span>
                          <div className="flex items-center gap-2 shrink-0">
                            <label className="text-blue-700 font-bold cursor-pointer hover:underline">
                              Replace
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,.pdf"
                                className="hidden"
                                onChange={(e) => handleFileUpload(slot.key, e.target.files?.[0])}
                              />
                            </label>
                            <button
                              type="button"
                              onClick={() =>
                                setDocs((prev) => {
                                  const next = { ...prev };
                                  delete next[slot.key];
                                  return next;
                                })
                              }
                              className="text-rose-600 font-bold inline-flex items-center gap-0.5"
                            >
                              <Trash2 className="w-3 h-3" /> Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <label className="h-28 rounded-xl border-2 border-dashed border-blue-200 bg-white hover:border-blue-500 hover:bg-blue-50/40 transition-all flex flex-col items-center justify-center cursor-pointer text-center px-3">
                        <UploadCloud className="w-6 h-6 text-blue-600 mb-1" />
                        <span className="text-xs font-bold text-slate-800">
                          {isUploading ? 'Uploading securely...' : `Click to upload ${slot.title}`}
                        </span>
                        <span className="text-[10px] text-slate-400 mt-0.5">JPG, PNG, WEBP or PDF • Max 5MB</span>
                        <input
                          type="file"
                          accept=".jpg,.jpeg,.png,.webp,.pdf"
                          disabled={isUploading}
                          className="hidden"
                          onChange={(e) => handleFileUpload(slot.key, e.target.files?.[0])}
                        />
                      </label>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(2)}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t('common:actions.back')}
              </Button>
              <Button onClick={() => validateStep3() && setStep(4)}>
                {t('customer:b2b.regStep4')} <ArrowRight className="w-4 h-4 ml-1" />
              </Button>
            </div>
          </Card>
        )}

        {/* STEP 4: REVIEW & SUBMIT */}
        {step === 4 && (
          <Card className="p-6 space-y-5">
            <h2 className="text-lg font-black text-slate-900">{t('customer:b2b.regStep4')}</h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-black text-slate-900">Business Details</span>
                  <button type="button" onClick={() => setStep(1)} className="text-blue-700 font-bold underline">
                    Edit
                  </button>
                </div>
                <p><strong>Name:</strong> {biz.businessName}</p>
                <p><strong>Type:</strong> {biz.businessType}</p>
                <p><strong>Mobile:</strong> +91 {biz.businessMobile}</p>
                <p><strong>Email:</strong> {biz.businessEmail}</p>
                <p><strong>Address:</strong> {biz.businessAddress}, {biz.city}, {biz.district}, {biz.state} - {biz.pincode}</p>
                <p><strong>GSTIN:</strong> {biz.gstin || 'Not Provided (Optional)'}</p>
              </div>

              <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-1.5">
                <div className="flex items-center justify-between mb-1">
                  <span className="font-black text-slate-900">Owner & KYC Documents</span>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => setStep(2)} className="text-blue-700 font-bold underline">
                      Edit Owner
                    </button>
                    <button type="button" onClick={() => setStep(3)} className="text-blue-700 font-bold underline">
                      Edit Docs
                    </button>
                  </div>
                </div>
                <p><strong>Owner:</strong> {owner.ownerName}</p>
                <p><strong>Owner Mobile:</strong> +91 {owner.sameAsBusiness ? owner.ownerMobile || biz.businessMobile : owner.ownerMobile}</p>
                <p><strong>PAN Number:</strong> {owner.panNumber || 'Attached in KYC'}</p>
                <div className="pt-2 flex flex-wrap gap-1.5">
                  {DOC_SLOTS.filter((s) => Boolean(docs[s.key])).map((s) => (
                    <span
                      key={s.key}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold"
                    >
                      <FileCheck2 className="w-3 h-3" /> {s.title}
                    </span>
                  ))}
                </div>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-blue-50/70 border border-blue-200 space-y-2.5 text-xs">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={termsAccepted}
                  onChange={(e) => setTermsAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-slate-700">
                  I agree to the RashanHub B2B Wholesale{' '}
                  <Link to="/policies/terms" className="text-blue-700 font-bold underline" target="_blank">
                    Terms & Conditions
                  </Link>{' '}
                  and confirm all submitted business details are authentic.
                </span>
              </label>
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={privacyAccepted}
                  onChange={(e) => setPrivacyAccepted(e.target.checked)}
                  className="mt-0.5"
                />
                <span className="text-slate-700">
                  I accept the{' '}
                  <Link to="/policies/privacy" className="text-blue-700 font-bold underline" target="_blank">
                    Privacy Policy
                  </Link>{' '}
                  for secure KYC verification and compliance processing.
                </span>
              </label>
            </div>

            <div className="flex justify-between pt-2">
              <Button variant="outline" onClick={() => setStep(3)}>
                <ArrowLeft className="w-4 h-4 mr-1" /> {t('common:actions.back')}
              </Button>
              <Button disabled={submitting} onClick={handleSubmit}>
                {submitting ? t('common:actions.submitting') : t('customer:b2b.submitRegistration')}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
