import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  FileCheck2,
  FileText,
  Lock,
  MapPin,
  ShieldCheck,
  Sparkles,
  Trash2,
  Truck,
  UploadCloud,
  UserCheck,
} from 'lucide-react';
import { api, getApiError, getApiErrors, type ApiValidationErrorItem } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { ServiceablePincodeInput } from '../../components/ui/ServiceablePincodeInput';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText } from '../../i18n/helpers';

interface UploadedDoc {
  url: string;
  previewUrl: string;
  fileKey: string;
  publicId?: string;
  storageType?: 'cloudinary' | 'local_private';
  mimeType: string;
  sizeBytes: number;
  name: string;
}

type WholesalerDocSlot =
  | 'panProof'
  | 'businessCertificate'
  | 'gstCertificate'
  | 'companyPhoto'
  | 'fssaiCertificate'
  | 'ownerPhoto';

const WHOLESALER_BUSINESS_TYPES = [
  'Grocery Wholesaler',
  'FMCG Distributor',
  'Rice Mill',
  'Flour Mill',
  'Oil Distributor',
  'Pulses Wholesaler',
  'Dry Fruits Wholesaler',
  'Packaged Food Distributor',
  'Beverage Distributor',
  'Dairy Supplier',
  'Restaurant Supply Vendor',
  'Other Wholesale Business',
] as const;

const WHOLESALER_REGISTRATION_TYPES = [
  'Sole Proprietorship',
  'Partnership',
  'Limited Liability Partnership (LLP)',
  'Private Limited Company',
  'Public Limited Company',
  'Other Registered Business',
] as const;

const WHOLESALE_CATEGORIES = [
  'Grocery',
  'Atta & Flour',
  'Rice',
  'Pulses',
  'Edible Oil',
  'FMCG',
  'Dairy',
  'Beverages',
  'Packaged Foods',
  'Dry Fruits',
  'Restaurant Supplies',
] as const;

const STEP_LABELS = [
  { id: 1, title: 'Business Details', icon: Building2 },
  { id: 2, title: 'Address & Warehouse', icon: MapPin },
  { id: 3, title: 'Owner Details', icon: UserCheck },
  { id: 4, title: 'KYC & FSSAI Docs', icon: FileCheck2 },
  { id: 5, title: 'Wholesale Profile', icon: Truck },
] as const;

const WS_DRAFT_STORAGE_KEY = 'rashanhub_ws_reg_draft_v1';

interface SavedRegistrationDraft {
  step?: 1 | 2 | 3 | 4 | 5;
  idempotencyKey?: string;
  biz?: Omit<
    {
      companyName: string;
      businessType: (typeof WHOLESALER_BUSINESS_TYPES)[number];
      registrationType: (typeof WHOLESALER_REGISTRATION_TYPES)[number];
      panNumber: string;
      gstin: string;
      email: string;
      mobile: string;
    },
    never
  >;
  addr?: {
    address: string;
    pincode: string;
    district: string;
    city: string;
    state: string;
    country: string;
    sameWarehouse: boolean;
    warehouseAddress: string;
    serviceablePincodes: string[];
  };
  owner?: {
    sameContact: boolean;
    ownerName: string;
    ownerDesignation: string;
    ownerMobile: string;
    ownerEmail: string;
    ownerPanNumber: string;
    ownerAddress: string;
    ownerPincode: string;
    ownerDistrict: string;
    ownerCity: string;
    ownerState: string;
  };
  fssai?: { fssaiNumber: string; fssaiExpiryDate: string };
  docs?: Partial<Record<WholesalerDocSlot, UploadedDoc>>;
  profile?: {
    wholesaleCategories: string[];
    productsSuppliedText: string;
    brandsDistributedText: string;
    deliveryAvailable: boolean;
    dispatchTimeHours: number;
    minOrderRupees: number;
    operatingSince: number;
    description: string;
    termsAccepted: boolean;
    privacyAccepted: boolean;
  };
}

function isValidRestoredDoc(val: unknown): val is UploadedDoc {
  if (!val || typeof val !== 'object') return false;
  const d = val as Partial<UploadedDoc>;
  return (
    typeof d.fileKey === 'string' &&
    d.fileKey.trim().length > 0 &&
    typeof d.url === 'string' &&
    d.url.trim().length > 0 &&
    typeof d.mimeType === 'string' &&
    d.mimeType.trim().length > 0 &&
    typeof d.name === 'string' &&
    d.name.trim().length > 0 &&
    Number(d.sizeBytes) > 0
  );
}

function loadSavedDraft(): SavedRegistrationDraft | null {
  try {
    const raw = localStorage.getItem(WS_DRAFT_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SavedRegistrationDraft;
    const cleanStep =
      parsed.step && [1, 2, 3, 4, 5].includes(parsed.step) ? parsed.step : 1;
    const cleanDocs: Partial<Record<WholesalerDocSlot, UploadedDoc>> = {};
    if (parsed.docs && typeof parsed.docs === 'object') {
      for (const [k, v] of Object.entries(parsed.docs)) {
        if (isValidRestoredDoc(v)) {
          cleanDocs[k as WholesalerDocSlot] = {
            ...v,
            previewUrl: v.previewUrl || v.url,
            storageType: v.storageType === 'cloudinary' ? 'cloudinary' : 'local_private',
            sizeBytes: Math.max(1, Math.round(Number(v.sizeBytes))),
          };
        }
      }
    }
    return {
      ...parsed,
      step: cleanStep,
      docs: cleanDocs,
    };
  } catch {
    return null;
  }
}

function resolveStepForField(field: string): 1 | 2 | 3 | 4 | 5 {
  const f = field.split('.')[0];
  if (['companyName', 'businessType', 'registrationType', 'panNumber', 'gstin', 'email', 'mobile', 'password'].includes(f)) {
    return 1;
  }
  if (['address', 'warehouseAddress', 'pincode', 'district', 'city', 'state', 'country', 'serviceablePincodes'].includes(f)) {
    return 2;
  }
  if (f.startsWith('owner')) {
    return 3;
  }
  if (['fssaiNumber', 'fssaiExpiryDate', 'documents'].includes(f)) {
    return 4;
  }
  return 5;
}

export function WholesalerRegistrationPage() {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const initialDraft = useRef<SavedRegistrationDraft | null>(loadSavedDraft());

  const [step, setStep] = useState<1 | 2 | 3 | 4 | 5>(() => initialDraft.current?.step || 1);
  const [err, setErr] = useState('');
  const [fieldErrors, setFieldErrors] = useState<ApiValidationErrorItem[]>([]);
  const [recoverableNetworkErr, setRecoverableNetworkErr] = useState(false);
  const [draftRestoredBanner, setDraftRestoredBanner] = useState<boolean>(() =>
    Boolean(initialDraft.current?.biz?.companyName || Object.keys(initialDraft.current?.docs || {}).length > 0)
  );
  const [conflictField, setConflictField] = useState<string>('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() =>
    initialDraft.current?.idempotencyKey ||
    (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `ws-reg-${crypto.randomUUID()}`
      : `ws-reg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`)
  );
  const [uploadingSlot, setUploadingSlot] = useState<WholesalerDocSlot | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);

  // Step 1: Business Details
  const [biz, setBiz] = useState(() => ({
    companyName: initialDraft.current?.biz?.companyName || '',
    businessType: (initialDraft.current?.biz?.businessType || 'Grocery Wholesaler') as (typeof WHOLESALER_BUSINESS_TYPES)[number],
    registrationType: (initialDraft.current?.biz?.registrationType || 'Sole Proprietorship') as (typeof WHOLESALER_REGISTRATION_TYPES)[number],
    panNumber: initialDraft.current?.biz?.panNumber || '',
    gstin: initialDraft.current?.biz?.gstin || '',
    email: initialDraft.current?.biz?.email || '',
    mobile: initialDraft.current?.biz?.mobile || '',
    password: '',
    confirmPassword: '',
  }));

  // Step 2: Address Details
  const [addr, setAddr] = useState(() => ({
    address: initialDraft.current?.addr?.address || '',
    pincode: initialDraft.current?.addr?.pincode || '462001',
    district: initialDraft.current?.addr?.district || 'Bhopal',
    city: initialDraft.current?.addr?.city || 'Bhopal',
    state: initialDraft.current?.addr?.state || 'Madhya Pradesh',
    country: initialDraft.current?.addr?.country || 'India',
    sameWarehouse: initialDraft.current?.addr?.sameWarehouse ?? true,
    warehouseAddress: initialDraft.current?.addr?.warehouseAddress || '',
    serviceablePincodes: initialDraft.current?.addr?.serviceablePincodes?.length
      ? initialDraft.current.addr.serviceablePincodes
      : ['462001'],
  }));

  // Step 3: Owner / Authorized Representative Details
  const [owner, setOwner] = useState(() => ({
    sameContact: initialDraft.current?.owner?.sameContact ?? true,
    ownerName: initialDraft.current?.owner?.ownerName || '',
    ownerDesignation: initialDraft.current?.owner?.ownerDesignation || 'Owner / Proprietor',
    ownerMobile: initialDraft.current?.owner?.ownerMobile || '',
    ownerEmail: initialDraft.current?.owner?.ownerEmail || '',
    ownerPanNumber: initialDraft.current?.owner?.ownerPanNumber || '',
    ownerAddress: initialDraft.current?.owner?.ownerAddress || '',
    ownerPincode: initialDraft.current?.owner?.ownerPincode || '462001',
    ownerDistrict: initialDraft.current?.owner?.ownerDistrict || 'Bhopal',
    ownerCity: initialDraft.current?.owner?.ownerCity || 'Bhopal',
    ownerState: initialDraft.current?.owner?.ownerState || 'Madhya Pradesh',
  }));

  // Step 4: Documents & FSSAI Certifications
  const [fssai, setFssai] = useState(() => ({
    fssaiNumber: initialDraft.current?.fssai?.fssaiNumber || '',
    fssaiExpiryDate: initialDraft.current?.fssai?.fssaiExpiryDate || '',
  }));
  const [docs, setDocs] = useState<Partial<Record<WholesalerDocSlot, UploadedDoc>>>(
    () => initialDraft.current?.docs || {}
  );

  // Step 5: Wholesale Profile & Consent
  const [profile, setProfile] = useState(() => ({
    wholesaleCategories: initialDraft.current?.profile?.wholesaleCategories || (['Grocery', 'Atta & Flour', 'Rice'] as string[]),
    productsSuppliedText: initialDraft.current?.profile?.productsSuppliedText || 'Basmati Rice, Chakki Atta, Toor Dal, Mustard Oil',
    brandsDistributedText: initialDraft.current?.profile?.brandsDistributedText || 'Bansal Mills, Malwa Pulses, Daawat Pro',
    deliveryAvailable: initialDraft.current?.profile?.deliveryAvailable ?? true,
    dispatchTimeHours: initialDraft.current?.profile?.dispatchTimeHours ?? 12,
    minOrderRupees: initialDraft.current?.profile?.minOrderRupees ?? 2500,
    operatingSince: initialDraft.current?.profile?.operatingSince ?? 2016,
    description: initialDraft.current?.profile?.description || '',
    termsAccepted: initialDraft.current?.profile?.termsAccepted ?? false,
    privacyAccepted: initialDraft.current?.profile?.privacyAccepted ?? false,
  }));

  // Auto-persist non-credential draft data + vault references so page reload or network drop never loses progress
  useEffect(() => {
    try {
      const safeDraft: SavedRegistrationDraft = {
        step,
        idempotencyKey,
        biz: {
          companyName: biz.companyName,
          businessType: biz.businessType,
          registrationType: biz.registrationType,
          panNumber: biz.panNumber,
          gstin: biz.gstin,
          email: biz.email,
          mobile: biz.mobile,
        },
        addr,
        owner,
        fssai,
        docs,
        profile,
      };
      localStorage.setItem(WS_DRAFT_STORAGE_KEY, JSON.stringify(safeDraft));
    } catch {
      // ignore storage quota error
    }
  }, [step, idempotencyKey, biz, addr, owner, fssai, docs, profile]);

  // Verify restored draft KYC storage references on mount so expired/deleted files are not treated as valid
  useEffect(() => {
    const entries = Object.entries(docs) as [WholesalerDocSlot, UploadedDoc | undefined][];
    const docsToCheck = entries
      .filter(([, val]) => Boolean(val?.fileKey))
      .map(([docType, val]) => ({
        docType,
        fileKey: val!.fileKey,
        storageType: val!.storageType || 'local_private',
        url: val!.url,
      }));
    if (docsToCheck.length === 0) return;

    let cancelled = false;
    api
      .post('/wholesalers/verify-kyc-refs', { documents: docsToCheck }, { timeout: 15000 })
      .then((res) => {
        if (cancelled) return;
        const missing = (res.data?.data?.missingDocTypes || []) as WholesalerDocSlot[];
        if (missing.length > 0) {
          setDocs((prev) => {
            const next = { ...prev };
            for (const slot of missing) {
              delete next[slot];
            }
            return next;
          });
          setErr(
            isHindi
              ? `पुनर्स्थापित ड्राफ़्ट के कुछ दस्तावेज़ (${missing.join(', ')}) स्टोरेज में उपलब्ध नहीं हैं। कृपया चरण 4 में उन्हें पुनः अपलोड करें।`
              : `Some restored draft documents (${missing.join(', ')}) are no longer available in storage. Please re-upload them in Step 4.`
          );
          setConflictField('documents');
        }
      })
      .catch(() => {
        // Non-blocking pre-check
      });
    return () => {
      cancelled = true;
    };
    // Run only once on mount for restored draft docs
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const discardSavedDraft = () => {
    try {
      localStorage.removeItem(WS_DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setDraftRestoredBanner(false);
    setStep(1);
    setErr('');
    setConflictField('');
    setRecoverableNetworkErr(false);
    setBiz({
      companyName: '',
      businessType: 'Grocery Wholesaler',
      registrationType: 'Sole Proprietorship',
      panNumber: '',
      gstin: '',
      email: '',
      mobile: '',
      password: '',
      confirmPassword: '',
    });
    setDocs({});
    setFssai({ fssaiNumber: '', fssaiExpiryDate: '' });
  };

  const isCompanyType = [
    'Limited Liability Partnership (LLP)',
    'Private Limited Company',
    'Public Limited Company',
  ].includes(biz.registrationType);

  const isFoodBusiness = biz.businessType !== 'Other Wholesale Business';

  const handleFileUpload = async (slot: WholesalerDocSlot, file?: File | null) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      setErr('Each KYC document must be smaller than 5 MB');
      return;
    }
    setErr('');
    setUploadingSlot(slot);
    setUploadProgress(15);
    try {
      const formData = new FormData();
      formData.append('docType', slot);
      formData.append('file', file);
      const res = await api.post('/wholesalers/upload-kyc', formData, {
        timeout: 90000,
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (evt) => {
          if (evt.total) {
            setUploadProgress(Math.round((evt.loaded * 100) / evt.total));
          }
        },
      });
      const uploaded = res.data.data as UploadedDoc;
      setDocs((prev) => ({ ...prev, [slot]: uploaded }));
    } catch (e) {
      setErr(getApiError(e));
    } finally {
      setUploadingSlot(null);
      setUploadProgress(0);
    }
  };

  const validateStep = (targetStep: number): string | null => {
    if (targetStep === 1) {
      if (biz.companyName.trim().length < 2 || biz.companyName.trim().length > 160) {
        return 'Enter your Company / Wholesale Business Name (2–160 characters)';
      }
      if (isCompanyType && !biz.panNumber.trim()) {
        return `Business PAN Number is required for ${biz.registrationType}`;
      }
      if (biz.panNumber.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(biz.panNumber.trim().toUpperCase())) {
        return 'Enter a valid 10-character Business PAN (e.g. ABCDE1234F)';
      }
      if (biz.gstin.trim() && !/^\d{2}[A-Z]{5}\d{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(biz.gstin.trim().toUpperCase())) {
        return 'GSTIN is optional — leave blank to skip, or enter full 15-character GSTIN (e.g. 24AAAGM0289C1Z5)';
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(biz.email.trim())) return 'Enter a valid business email address';
      if (!/^[6-9]\d{9}$/.test(biz.mobile)) return 'Enter a valid 10-digit Indian business mobile number';
      if (biz.password.length < 6) return 'Portal password must be at least 6 characters';
      if (biz.password !== biz.confirmPassword) return 'Passwords do not match';
    }
    if (targetStep === 2) {
      if (addr.address.trim().length < 5) return 'Enter your complete business street address (min 5 characters)';
      if (!/^\d{6}$/.test(addr.pincode)) return 'Enter a valid 6-digit business pincode';
      if (addr.district.trim().length < 2) return 'Enter your district name';
      if (addr.city.trim().length < 2) return 'Enter your city name';
      if (addr.state.trim().length < 2) return 'Enter your state name';
      if (addr.country.trim().length < 2) return 'Enter your country name';
      if (!addr.sameWarehouse && addr.warehouseAddress.trim().length < 5) {
        return 'Enter your warehouse address or select Same as Business Address';
      }
      const validPins = addr.serviceablePincodes.filter((p) => /^\d{6}$/.test(String(p).trim()));
      if (validPins.length === 0) {
        return 'Add at least one valid 6-digit serviceable delivery pincode';
      }
    }
    if (targetStep === 3) {
      if (owner.ownerName.trim().length < 2) return 'Enter Owner / Authorized Representative Full Name';
      if (owner.ownerDesignation.trim().length < 2) return 'Select Owner / Representative Designation';
      const effectiveMobile = owner.sameContact ? biz.mobile : owner.ownerMobile;
      if (!/^[6-9]\d{9}$/.test(effectiveMobile)) return 'Enter a valid 10-digit owner mobile number';
      const effectiveEmail = (owner.sameContact ? biz.email : owner.ownerEmail).trim();
      if (effectiveEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(effectiveEmail)) {
        return 'Enter a valid owner email address or leave blank';
      }
      if (owner.ownerPanNumber.trim() && !/^[A-Z]{5}\d{4}[A-Z]$/.test(owner.ownerPanNumber.trim().toUpperCase())) {
        return 'Enter a valid 10-character Owner PAN';
      }
      if (!biz.panNumber.trim() && !owner.ownerPanNumber.trim()) {
        return 'Provide either Business PAN (Step 1) or Owner PAN (Step 3) for KYC verification';
      }
      if (owner.ownerAddress.trim().length < 5) return 'Enter owner contact/residential address (min 5 characters)';
      if (!/^\d{6}$/.test(owner.ownerPincode)) return 'Enter a valid 6-digit owner pincode';
      if (owner.ownerDistrict.trim().length < 2) return 'Enter owner district name';
      if (owner.ownerCity.trim().length < 2) return 'Enter owner city name';
      if (owner.ownerState.trim().length < 2) return 'Enter owner state name';
    }
    if (targetStep === 4) {
      if (!isValidRestoredDoc(docs.panProof)) return 'Upload Business PAN Card / PAN Proof';
      if (!isValidRestoredDoc(docs.businessCertificate)) return 'Upload Business Registration Certificate';
      if (!isValidRestoredDoc(docs.companyPhoto)) return 'Upload Company / Business Premise Photograph';
      if (isFoodBusiness) {
        if (!/^\d{14}$/.test(fssai.fssaiNumber.trim())) {
          return 'Enter a valid 14-digit FSSAI License / Registration Number for your food wholesale business';
        }
        if (!isValidRestoredDoc(docs.fssaiCertificate)) {
          return 'Upload your FSSAI Food License Certificate';
        }
      }
      if (fssai.fssaiExpiryDate && Number.isNaN(new Date(fssai.fssaiExpiryDate).getTime())) {
        return 'Enter a valid FSSAI expiry date';
      }
    }
    if (targetStep === 5) {
      if (profile.wholesaleCategories.length === 0) return 'Select at least one wholesale product category';
      const validPins = addr.serviceablePincodes.filter((p) => /^\d{6}$/.test(String(p).trim()));
      if (validPins.length === 0) return 'Add at least one valid 6-digit serviceable pincode in Step 2';
      const dispatchHrs = Number(profile.dispatchTimeHours);
      if (!Number.isFinite(dispatchHrs) || dispatchHrs < 1 || dispatchHrs > 720) {
        return 'Dispatch time must be between 1 and 720 hours';
      }
      const minOrd = Number(profile.minOrderRupees);
      if (!Number.isFinite(minOrd) || minOrd < 100) {
        return 'Minimum order amount must be at least ₹100';
      }
      const sinceYr = Number(profile.operatingSince);
      if (profile.operatingSince && (!Number.isInteger(sinceYr) || sinceYr < 1900 || sinceYr > new Date().getFullYear())) {
        return `Established year must be between 1900 and ${new Date().getFullYear()}`;
      }
      if (profile.description.trim().length < 10 || profile.description.trim().length > 1000) {
        return 'Provide a business description between 10 and 1000 characters';
      }
      if (!profile.termsAccepted || !profile.privacyAccepted) {
        return 'Accept both Terms & Conditions and Verification Authorization checkboxes to submit registration';
      }
    }
    return null;
  };

  const goNext = () => {
    const v = validateStep(step);
    if (v) {
      setErr(v);
      return;
    }
    setErr('');
    if (step === 2 && !owner.ownerAddress) {
      setOwner((prev) => ({
        ...prev,
        ownerAddress: addr.address,
        ownerPincode: addr.pincode,
        ownerDistrict: addr.district,
        ownerCity: addr.city,
        ownerState: addr.state,
        ownerMobile: prev.ownerMobile || biz.mobile,
        ownerEmail: prev.ownerEmail || biz.email,
      }));
    }
    setStep((s) => Math.min(5, s + 1) as 1 | 2 | 3 | 4 | 5);
  };

  const resetConflictOnEdit = (editedField?: string) => {
    if (err || conflictField || fieldErrors.length > 0) {
      setErr('');
      setFieldErrors([]);
      if (!editedField || conflictField === editedField) setConflictField('');
      else setConflictField('');
      setIdempotencyKey(
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? `ws-reg-${crypto.randomUUID()}`
          : `ws-reg-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
      );
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current || submitting) return;

    // Validate all 5 steps cleanly before sending to backend (prevents restored drafts missing password or earlier fields)
    for (const checkStep of [1, 2, 3, 4, 5] as const) {
      const v = validateStep(checkStep);
      if (v) {
        setFieldErrors([]);
        if (checkStep === 1 && step === 5 && (biz.password.length < 6 || biz.password !== biz.confirmPassword) &&
          (v.toLowerCase().includes('password'))) {
          setConflictField('password');
          setErr(v);
          return;
        }
        setErr(checkStep === step ? v : `Step ${checkStep}: ${v}`);
        if (checkStep !== step) {
          setStep(checkStep);
        }
        return;
      }
    }

    setErr('');
    setFieldErrors([]);
    setConflictField('');
    setRecoverableNetworkErr(false);
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const documentsPayload = (Object.entries(docs) as [WholesalerDocSlot, UploadedDoc | undefined][])
        .filter(([, val]) => isValidRestoredDoc(val))
        .map(([docType, val]) => ({
          docType,
          name: val!.name,
          url: val!.url,
          fileKey: val!.fileKey,
          ...(val!.publicId ? { publicId: val!.publicId } : {}),
          storageType: val!.storageType || 'local_private',
          mimeType: val!.mimeType,
          sizeBytes: Math.max(1, Math.round(Number(val!.sizeBytes) || 0)),
        }));

      const sanitizedServicePins = Array.from(
        new Set(
          [addr.pincode, ...addr.serviceablePincodes]
            .map((p) => String(p).trim())
            .filter((p) => /^\d{6}$/.test(p))
        )
      );

      const payload = {
        companyName: biz.companyName.trim(),
        businessType: biz.businessType,
        registrationType: biz.registrationType,
        panNumber: biz.panNumber.trim().toUpperCase() || undefined,
        gstin: biz.gstin.trim().toUpperCase() || undefined,
        email: biz.email.trim().toLowerCase(),
        mobile: biz.mobile.trim(),
        password: biz.password,

        address: addr.address.trim(),
        warehouseAddress: (addr.sameWarehouse ? addr.address : addr.warehouseAddress).trim(),
        pincode: addr.pincode.trim(),
        district: addr.district.trim(),
        city: addr.city.trim(),
        state: addr.state.trim(),
        country: addr.country.trim() || 'India',

        ownerName: owner.ownerName.trim(),
        ownerMobile: (owner.sameContact ? biz.mobile : owner.ownerMobile).trim(),
        ownerEmail: (owner.sameContact ? biz.email : owner.ownerEmail).trim().toLowerCase() || undefined,
        ownerPanNumber: owner.ownerPanNumber.trim().toUpperCase() || undefined,
        ownerDesignation: owner.ownerDesignation.trim() || 'Owner / Proprietor',
        ownerAddress: owner.ownerAddress.trim(),
        ownerPincode: owner.ownerPincode.trim(),
        ownerDistrict: owner.ownerDistrict.trim(),
        ownerCity: owner.ownerCity.trim(),
        ownerState: owner.ownerState.trim(),

        fssaiNumber: fssai.fssaiNumber.trim() || undefined,
        fssaiExpiryDate: fssai.fssaiExpiryDate || undefined,
        documents: documentsPayload,

        wholesaleCategories: profile.wholesaleCategories.map((c) => c.trim()).filter(Boolean),
        productsSupplied: profile.productsSuppliedText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        brandsDistributed: profile.brandsDistributedText
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        serviceablePincodes: sanitizedServicePins,
        deliveryAvailable: Boolean(profile.deliveryAvailable),
        dispatchTimeHours: Math.min(720, Math.max(1, Math.round(Number(profile.dispatchTimeHours) || 24))),
        minOrderPaise: Math.max(10000, Math.round((Number(profile.minOrderRupees) || 2500) * 100)),
        operatingSince: profile.operatingSince ? Math.round(Number(profile.operatingSince)) : undefined,
        description: profile.description.trim(),
        termsAccepted: Boolean(profile.termsAccepted) as true,
        privacyAccepted: Boolean(profile.privacyAccepted) as true,
        idempotencyKey,
      };

      let resubmitHeaders: Record<string, string> | undefined;
      try {
        const pendingRaw = sessionStorage.getItem('rashanhub_ws_pending');
        const parsedPending = pendingRaw ? JSON.parse(pendingRaw) : null;
        if (parsedPending?.approvalStatus === 'rejected' && parsedPending?.resubmissionToken) {
          resubmitHeaders = { 'x-kyc-token': String(parsedPending.resubmissionToken) };
        }
      } catch {
        // ignore storage parse failure
      }

      const res = await api.post('/wholesalers/register', payload, {
        timeout: 120000,
        ...(resubmitHeaders ? { headers: resubmitHeaders } : {}),
      });
      const data = res.data.data;
      if (!data?.wholesalerId && !data?.applicationId) {
        throw new Error(isHindi ? 'पंजीकरण की पुष्टि प्राप्त नहीं हुई' : 'Backend registration confirmation was not returned');
      }
      try {
        localStorage.removeItem(WS_DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }
      sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(data));
      navigate('/registration-status');
    } catch (e: unknown) {
      const axErr = e as {
        code?: string;
        response?: {
          status?: number;
          data?: {
            code?: string;
            field?: string;
            message?: string;
            errors?: ApiValidationErrorItem[];
            details?: { field?: string };
          };
        };
      };
      const status = axErr?.response?.status;
      const isTimeoutOrNetwork = axErr?.code === 'ECONNABORTED' || !axErr?.response || (status !== undefined && status >= 500);
      if (isTimeoutOrNetwork) {
        // Verify whether backend completed persistence mid-flight using our idempotencyKey
        try {
          const recoveryRes = await api.get('/wholesalers/registration-lookup', {
            params: { idempotencyKey },
            timeout: 20000,
          });
          const recData = recoveryRes.data?.data;
          if (recData?.applicationId || recData?.wholesalerId) {
            try {
              localStorage.removeItem(WS_DRAFT_STORAGE_KEY);
            } catch {
              // ignore
            }
            sessionStorage.setItem('rashanhub_ws_pending', JSON.stringify(recData));
            navigate('/registration-status');
            return;
          }
        } catch {
          // Not persisted yet; keep form intact and expose safe retry
        }
        setRecoverableNetworkErr(true);
      }

      const respData = axErr?.response?.data;
      const parsedFieldErrors = getApiErrors(e);
      setFieldErrors(parsedFieldErrors);
      const f = respData?.field || respData?.details?.field || parsedFieldErrors[0]?.field || '';
      setConflictField(f);
      if (isHindi && respData?.code === 'DUPLICATE_BUSINESS_REGISTRATION') {
        setErr(
          f === 'gstin'
            ? 'इस सत्यापित GSTIN के साथ एक थोक पंजीकरण पहले से मौजूद है।'
            : f === 'panNumber'
            ? 'इस सत्यापित कंपनी PAN के साथ एक थोक पंजीकरण पहले से मौजूद है।'
            : 'इस सत्यापित व्यावसायिक पहचान के लिए एक पंजीकरण पहले से मौजूद है।'
        );
      } else if (isHindi && respData?.code === 'DUPLICATE_MOBILE') {
        setErr('यह व्यवसाय मोबाइल नंबर पहले से पंजीकृत है। कृपया लॉगिन करें या स्थिति जाँचें।');
      } else if (isHindi && respData?.code === 'DUPLICATE_EMAIL') {
        setErr('यह व्यवसाय ईमेल पहले से पंजीकृत है। कृपया लॉगिन करें या अन्य ईमेल दर्ज करें।');
      } else {
        setErr(getApiError(e));
      }
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const toggleCategory = (cat: string) => {
    setProfile((prev) => ({
      ...prev,
      wholesaleCategories: prev.wholesaleCategories.includes(cat)
        ? prev.wholesaleCategories.filter((c) => c !== cat)
        : [...prev.wholesaleCategories, cat],
    }));
  };

  const renderDocUploadCard = (slot: WholesalerDocSlot, label: string, hint: string, required: boolean) => {
    const file = docs[slot];
    const isUploading = uploadingSlot === slot;
    const isPdf = file?.mimeType === 'application/pdf';
    return (
      <div className="rounded-2xl border border-slate-200 bg-white/90 p-4 space-y-3 shadow-xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs font-extrabold text-slate-900">
              {label} {required ? <span className="text-rose-600">*</span> : <span className="text-slate-400">(Optional)</span>}
            </div>
            <p className="text-[11px] text-slate-500 mt-0.5">{hint}</p>
          </div>
          {file && (
            <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
              Uploaded
            </span>
          )}
        </div>

        {file ? (
          <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="flex items-center gap-2.5 min-w-0">
              {isPdf ? (
                <div className="w-12 h-12 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center shrink-0">
                  <FileText className="w-6 h-6" />
                </div>
              ) : (
                <img
                  src={file.previewUrl}
                  alt={label}
                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                />
              )}
              <div className="min-w-0">
                <div className="text-xs font-bold text-slate-800 truncate">{file.name}</div>
                <div className="text-[11px] text-slate-500">{(file.sizeBytes / 1024).toFixed(1)} KB · Private Vault</div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <label className="cursor-pointer px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-bold text-blue-700 hover:bg-blue-50">
                Replace
                <input
                  type="file"
                  className="hidden"
                  accept=".jpg,.jpeg,.png,.webp,.pdf"
                  onChange={(e) => handleFileUpload(slot, e.target.files?.[0])}
                />
              </label>
              <button
                type="button"
                onClick={() => setDocs((prev) => ({ ...prev, [slot]: undefined }))}
                className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50"
                title="Remove document"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <label className="flex flex-col items-center justify-center gap-1.5 p-4 rounded-xl border-2 border-dashed border-sky-200 bg-sky-50/40 hover:bg-sky-50 cursor-pointer transition">
            <UploadCloud className="w-6 h-6 text-blue-600" />
            <span className="text-xs font-bold text-blue-700">
              {isUploading
                ? `${t('common:actions.uploading')} ${uploadProgress}%`
                : t('common:upload.allowedTypes', { max: 5 })}
            </span>
            <input
              type="file"
              className="hidden"
              accept=".jpg,.jpeg,.png,.webp,.pdf"
              disabled={isUploading}
              onChange={(e) => handleFileUpload(slot, e.target.files?.[0])}
            />
          </label>
        )}
      </div>
    );
  };

  return (
    <div
      className="relative min-h-[calc(100vh-88px)] py-8 px-4 sm:px-6 overflow-hidden bg-white"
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
            'radial-gradient(760px circle at var(--rh-page-x, 68%) var(--rh-page-y, 34%), rgba(56, 189, 248, 0.16), rgba(248, 203, 70, 0.11) 42%, transparent 75%), linear-gradient(115deg, rgba(255, 255, 255, 0.80) 0%, rgba(240, 249, 255, 0.72) 55%, rgba(255, 255, 255, 0.86) 100%)',
        }}
      />

      <div className="relative z-10 max-w-5xl mx-auto space-y-6">
        {/* Header Branding Card */}
        <Card className="backdrop-blur-2xl bg-white/92 border border-white rounded-3xl p-6 sm:p-8 shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-4">
              <div className="px-3 py-2 rounded-2xl bg-sky-50 border border-sky-100 shrink-0">
                <img src="/images/rashanhub-logo.png?v=3d" alt="RashanHub" className="h-11 w-auto object-contain" />
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-full">
                  <Sparkles className="w-3 h-3 text-amber-500" />{' '}
                  {isHindi ? 'थोक विक्रेता पंजीकरण (B2B)' : 'WHOLESALE SUPPLIER ONBOARDING (B2B)'}
                </div>
                <h1 className="text-2xl sm:text-3xl font-black text-slate-900 mt-1">
                  {t('wholesaler:registration.heading')}
                </h1>
                <p className="text-xs sm:text-sm text-slate-600 mt-1 max-w-2xl">
                  {t('wholesaler:registration.subtitle')}
                </p>
              </div>
            </div>
            <div className="text-right space-y-1">
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-extrabold text-blue-800">
                <Lock className="w-3.5 h-3.5" /> {t('wholesaler:registration.accountPurposeValue')}
              </div>
              <div className="text-[11px] text-slate-500">
                <Link to="/login" className="font-bold text-blue-700 hover:underline">
                  {t('common:nav.login')}
                </Link>{' '}
                ·{' '}
                <Link to="/registration-status" className="font-bold text-blue-700 hover:underline">
                  {t('common:nav.kycStatus')}
                </Link>
              </div>
            </div>
          </div>

          {/* Locked Account Purpose Strip */}
          <div className="mt-5 grid sm:grid-cols-2 gap-3 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
            <div>
              <label className="block text-[11px] font-bold uppercase text-slate-500 mb-1">
                {t('wholesaler:registration.accountPurposeLabel')}
              </label>
              <select
                disabled
                value="wholesaler"
                className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-slate-100 text-xs font-extrabold text-slate-800 cursor-not-allowed"
              >
                <option value="wholesaler">{t('wholesaler:registration.accountPurposeValue')}</option>
              </select>
            </div>
            <div className="flex items-center gap-2 text-xs text-slate-600">
              <ShieldCheck className="w-5 h-5 text-blue-600 shrink-0" />
              <span>{t('wholesaler:registration.purposeNotice')}</span>
            </div>
          </div>

          {/* 5-Step Progress Bar */}
          <div className="mt-6 grid grid-cols-5 gap-2">
            {STEP_LABELS.map((s) => {
              const Icon = s.icon;
              const active = step === s.id;
              const done = step > s.id;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => {
                    if (s.id < step) {
                      setErr('');
                      setStep(s.id as 1 | 2 | 3 | 4 | 5);
                    }
                  }}
                  className={`p-2.5 rounded-2xl border text-left transition ${
                    active
                      ? 'bg-gradient-to-r from-blue-600 to-blue-700 text-white border-blue-700 shadow-sm'
                      : done
                      ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                      : 'bg-white text-slate-500 border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase">
                      {isHindi ? `चरण ${s.id}` : `Step ${s.id}`}
                    </span>
                    {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : <Icon className="w-3.5 h-3.5" />}
                  </div>
                  <div className="text-xs font-bold mt-1 truncate">
                    {t(`wholesaler:registration.steps.s${s.id}` as const)}
                  </div>
                </button>
              );
            })}
          </div>
        </Card>

        {/* Form Body */}
        <Card className="backdrop-blur-2xl bg-white/95 border border-white rounded-3xl p-6 sm:p-8 shadow-lg">
          <form onSubmit={handleSubmit} className="space-y-6">
            {draftRestoredBanner && (
              <div className="p-3 rounded-2xl bg-sky-50 border border-sky-200 text-xs font-bold text-sky-900 flex flex-wrap items-center justify-between gap-2">
                <span>
                  {isHindi
                    ? 'आपका सहेजा गया ड्राफ़्ट पुनर्स्थापित किया गया है (सुरक्षा हेतु केवल पासवर्ड पुनः दर्ज करें)।'
                    : 'Saved registration draft restored — your entered business details & uploaded documents are intact (re-enter password for security).'}
                </span>
                <button
                  type="button"
                  onClick={discardSavedDraft}
                  className="px-2.5 py-1 rounded-lg bg-white border border-sky-300 text-sky-800 hover:bg-sky-100 shrink-0"
                >
                  {isHindi ? 'नया शुरू करें' : 'Discard Draft'}
                </button>
              </div>
            )}

            {submitting && (
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900 flex items-center gap-2">
                <span className="w-3.5 h-3.5 rounded-full border-2 border-blue-600 border-t-transparent animate-spin shrink-0" />
                <span>
                  {isHindi
                    ? 'आपका थोक पंजीकरण और KYC दस्तावेज़ सुरक्षित रूप से सबमिट किए जा रहे हैं... कृपया प्रतीक्षा करें।'
                    : 'Submitting your wholesale registration & verifying KYC documents... Please wait.'}
                </span>
              </div>
            )}

            {err && (
              <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-700 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>{err}</span>
                  <div className="flex items-center gap-2 shrink-0">
                    {recoverableNetworkErr && step === 5 && (
                      <button
                        type="submit"
                        disabled={submitting}
                        className="px-2.5 py-1 rounded-lg bg-blue-600 text-white hover:bg-blue-700"
                      >
                        {isHindi ? 'पुनः प्रयास करें' : 'Retry Submission'}
                      </button>
                    )}
                    {conflictField && resolveStepForField(conflictField) !== step && (
                      <button
                        type="button"
                        onClick={() => setStep(resolveStepForField(conflictField))}
                        className="px-2.5 py-1 rounded-lg bg-white border border-rose-300 text-rose-800 hover:bg-rose-100"
                      >
                        {isHindi
                          ? `चरण ${resolveStepForField(conflictField)} में सुधारें`
                          : `Edit in Step ${resolveStepForField(conflictField)}`}
                      </button>
                    )}
                  </div>
                </div>
                {fieldErrors.length > 1 && (
                  <ul className="list-disc pl-5 space-y-0.5 text-[11px] font-semibold text-rose-700/90">
                    {fieldErrors.map((fe, idx) => (
                      <li key={`${fe.field}-${idx}`}>
                        <span className="font-mono">{fe.field}</span>: {fe.message}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}

            {/* STEP 1: BUSINESS DETAILS */}
            {step === 1 && (
              <div className="space-y-4">
                <h2 className="text-lg font-extrabold text-slate-900">{t('wholesaler:registration.steps.s1')}</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('wholesaler:registration.fields.companyName')} *
                    </label>
                    <input
                      required
                      value={biz.companyName}
                      onChange={(e) => {
                        setBiz({ ...biz, companyName: e.target.value });
                        resetConflictOnEdit('companyName');
                      }}
                      placeholder={isHindi ? 'जैसे बंसल एग्रो एंड ग्रेन मिल्स' : 'e.g. Bansal Agro & Grain Mills Pvt Ltd'}
                      className={`w-full h-11 px-3.5 rounded-xl border text-sm ${conflictField === 'companyName' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('wholesaler:registration.fields.businessType')} *
                    </label>
                    <select
                      value={biz.businessType}
                      onChange={(e) =>
                        setBiz({ ...biz, businessType: e.target.value as (typeof WHOLESALER_BUSINESS_TYPES)[number] })
                      }
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      {WHOLESALER_BUSINESS_TYPES.map((bt) => (
                        <option key={bt} value={bt}>
                          {localizeCatalogText(bt, language)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('wholesaler:registration.fields.registrationType')} *
                    </label>
                    <select
                      value={biz.registrationType}
                      onChange={(e) =>
                        setBiz({
                          ...biz,
                          registrationType: e.target.value as (typeof WHOLESALER_REGISTRATION_TYPES)[number],
                        })
                      }
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      {WHOLESALER_REGISTRATION_TYPES.map((rt) => (
                        <option key={rt} value={rt}>
                          {localizeCatalogText(rt, language)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('wholesaler:registration.fields.panNumber')} {isCompanyType ? '*' : ''}
                    </label>
                    <input
                      maxLength={10}
                      value={biz.panNumber}
                      onChange={(e) => {
                        setBiz({ ...biz, panNumber: e.target.value.toUpperCase() });
                        resetConflictOnEdit('panNumber');
                      }}
                      placeholder="ABCDE1234F"
                      className={`w-full h-11 px-3.5 rounded-xl border text-sm uppercase font-mono ${conflictField === 'panNumber' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      {t('wholesaler:registration.fields.gstin')}
                    </label>
                    <input
                      maxLength={15}
                      value={biz.gstin}
                      onChange={(e) => {
                        setBiz({ ...biz, gstin: e.target.value.toUpperCase() });
                        resetConflictOnEdit('gstin');
                      }}
                      placeholder="Optional — leave blank if unregistered"
                      className={`w-full h-11 px-3.5 rounded-xl border text-sm uppercase font-mono ${conflictField === 'gstin' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Business Email Address *</label>
                    <input
                      required
                      type="email"
                      value={biz.email}
                      onChange={(e) => {
                        setBiz({ ...biz, email: e.target.value });
                        resetConflictOnEdit('email');
                      }}
                      placeholder="orders@company.in"
                      className={`w-full h-11 px-3.5 rounded-xl border text-sm ${conflictField === 'email' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Business Mobile Number *</label>
                    <input
                      required
                      maxLength={10}
                      value={biz.mobile}
                      onChange={(e) => {
                        setBiz({ ...biz, mobile: e.target.value.replace(/\D/g, '') });
                        resetConflictOnEdit('mobile');
                      }}
                      placeholder="10-digit Indian mobile"
                      className={`w-full h-11 px-3.5 rounded-xl border text-sm font-mono ${conflictField === 'mobile' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'}`}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Portal Password *</label>
                    <input
                      required
                      type="password"
                      minLength={6}
                      value={biz.password}
                      onChange={(e) => setBiz({ ...biz, password: e.target.value })}
                      placeholder="Min 6 characters"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Confirm Password *</label>
                    <input
                      required
                      type="password"
                      minLength={6}
                      value={biz.confirmPassword}
                      onChange={(e) => setBiz({ ...biz, confirmPassword: e.target.value })}
                      placeholder="Re-enter password"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                </div>
              </div>
            )}

            {/* STEP 2: ADDRESS DETAILS */}
            {step === 2 && (
              <div className="space-y-4">
                <h2 className="text-lg font-extrabold text-slate-900">Step 2: Business &amp; Warehouse Address</h2>
                <div className="grid sm:grid-cols-2 gap-4">
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">Complete Business Address *</label>
                    <textarea
                      required
                      rows={2}
                      value={addr.address}
                      onChange={(e) => setAddr({ ...addr, address: e.target.value })}
                      placeholder="Plot No., Mandi / Industrial Area, Road, Landmark"
                      className="w-full p-3 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Business Address Pincode *</label>
                    <input
                      required
                      maxLength={6}
                      value={addr.pincode}
                      onChange={(e) => {
                        const nextPin = e.target.value.replace(/\D/g, '');
                        setAddr((prev) => {
                          let nextService = prev.serviceablePincodes;
                          if (/^\d{6}$/.test(nextPin) && !nextService.includes(nextPin)) {
                            nextService = [nextPin, ...nextService];
                          }
                          return { ...prev, pincode: nextPin, serviceablePincodes: nextService };
                        });
                      }}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">District *</label>
                    <input
                      required
                      value={addr.district}
                      onChange={(e) => setAddr({ ...addr, district: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">City *</label>
                    <input
                      required
                      value={addr.city}
                      onChange={(e) => setAddr({ ...addr, city: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">State *</label>
                    <input
                      required
                      value={addr.state}
                      onChange={(e) => setAddr({ ...addr, state: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Country *</label>
                    <input
                      required
                      value={addr.country}
                      onChange={(e) => setAddr({ ...addr, country: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div className="sm:col-span-2 pt-2">
                    <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={addr.sameWarehouse}
                        onChange={(e) => setAddr({ ...addr, sameWarehouse: e.target.checked })}
                      />
                      Dispatch Warehouse / Godown is at the same business address above
                    </label>
                  </div>
                  {!addr.sameWarehouse && (
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-bold text-slate-700 mb-1">Warehouse / Godown Address *</label>
                      <textarea
                        rows={2}
                        value={addr.warehouseAddress}
                        onChange={(e) => setAddr({ ...addr, warehouseAddress: e.target.value })}
                        placeholder="Godown No., Logistics Park, Highway, City"
                        className="w-full p-3 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                  )}
                  <div className="sm:col-span-2 pt-2">
                    <ServiceablePincodeInput
                      businessPincode={addr.pincode}
                      pincodes={addr.serviceablePincodes}
                      onChange={(nextPins) => setAddr((prev) => ({ ...prev, serviceablePincodes: nextPins }))}
                    />
                  </div>
                </div>
              </div>
            )}

            {/* STEP 3: OWNER DETAILS */}
            {step === 3 && (
              <div className="space-y-4">
                <h2 className="text-lg font-extrabold text-slate-900">Step 3: Owner / Authorized Representative</h2>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-blue-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={owner.sameContact}
                    onChange={(e) =>
                      setOwner({
                        ...owner,
                        sameContact: e.target.checked,
                        ownerMobile: e.target.checked ? biz.mobile : owner.ownerMobile,
                        ownerEmail: e.target.checked ? biz.email : owner.ownerEmail,
                      })
                    }
                  />
                  Use Business Mobile &amp; Email as Owner Contact Information
                </label>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner / Rep Full Name *</label>
                    <input
                      required
                      value={owner.ownerName}
                      onChange={(e) => setOwner({ ...owner, ownerName: e.target.value })}
                      placeholder="Full legal name"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Relationship / Designation *</label>
                    <select
                      value={owner.ownerDesignation}
                      onChange={(e) => setOwner({ ...owner, ownerDesignation: e.target.value })}
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                    >
                      <option value="Owner / Proprietor">Owner / Proprietor</option>
                      <option value="Partner">Managing Partner</option>
                      <option value="Director">Director</option>
                      <option value="Authorized Representative">Authorized Representative</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner Mobile Number *</label>
                    <input
                      required
                      maxLength={10}
                      disabled={owner.sameContact}
                      value={owner.sameContact ? biz.mobile : owner.ownerMobile}
                      onChange={(e) => setOwner({ ...owner, ownerMobile: e.target.value.replace(/\D/g, '') })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner Email Address</label>
                    <input
                      type="email"
                      disabled={owner.sameContact}
                      value={owner.sameContact ? biz.email : owner.ownerEmail}
                      onChange={(e) => setOwner({ ...owner, ownerEmail: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm disabled:bg-slate-100"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Owner PAN Number {!biz.panNumber ? '*' : '(Optional)'}
                    </label>
                    <input
                      maxLength={10}
                      value={owner.ownerPanNumber}
                      onChange={(e) => setOwner({ ...owner, ownerPanNumber: e.target.value.toUpperCase() })}
                      placeholder="ABCDE1234F"
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm uppercase font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner Pincode *</label>
                    <input
                      required
                      maxLength={6}
                      value={owner.ownerPincode}
                      onChange={(e) => setOwner({ ...owner, ownerPincode: e.target.value.replace(/\D/g, '') })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Residential / Contact Address *
                    </label>
                    <input
                      required
                      value={owner.ownerAddress}
                      onChange={(e) => setOwner({ ...owner, ownerAddress: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner District *</label>
                    <input
                      required
                      value={owner.ownerDistrict}
                      onChange={(e) => setOwner({ ...owner, ownerDistrict: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">Owner City &amp; State *</label>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        required
                        placeholder="City"
                        value={owner.ownerCity}
                        onChange={(e) => setOwner({ ...owner, ownerCity: e.target.value })}
                        className="h-11 px-3 rounded-xl border border-slate-300 text-sm"
                      />
                      <input
                        required
                        placeholder="State"
                        value={owner.ownerState}
                        onChange={(e) => setOwner({ ...owner, ownerState: e.target.value })}
                        className="h-11 px-3 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* STEP 4: DOCUMENTS & FSSAI */}
            {step === 4 && (
              <div className="space-y-5">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">
                    Step 4: Business KYC &amp; Food Certifications
                  </h2>
                  <p className="text-xs text-slate-500 mt-1">
                    All files are stored privately inside RasahanHub&apos;s encrypted document vault with signed admin access.
                  </p>
                </div>

                {/* FSSAI License Input Card */}
                <div className="p-4 rounded-2xl bg-sky-50/70 border border-sky-200 space-y-3">
                  <div className="text-xs font-extrabold text-blue-900">
                    FSSAI License / Registration Details{' '}
                    {isFoodBusiness ? <span className="text-rose-600">(Required for Food Businesses)</span> : '(If Applicable)'}
                  </div>
                  <div className="grid sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">14-Digit FSSAI Number</label>
                      <input
                        maxLength={14}
                        value={fssai.fssaiNumber}
                        onChange={(e) => setFssai({ ...fssai, fssaiNumber: e.target.value.replace(/\D/g, '') })}
                        placeholder="e.g. 11424010001234"
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm font-mono bg-white"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">FSSAI Validity / Expiry Date</label>
                      <input
                        type="date"
                        value={fssai.fssaiExpiryDate}
                        onChange={(e) => setFssai({ ...fssai, fssaiExpiryDate: e.target.value })}
                        className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                      />
                    </div>
                  </div>
                </div>

                <div className="grid md:grid-cols-2 gap-4">
                  {renderDocUploadCard('panProof', 'Business PAN Card / PAN Proof', 'Clear copy of Company or Proprietor PAN card', true)}
                  {renderDocUploadCard(
                    'businessCertificate',
                    'Business Registration Certificate',
                    'Shop & Establishment, Partnership Deed, LLP, COI, or Udyam Certificate',
                    true
                  )}
                  {renderDocUploadCard(
                    'companyPhoto',
                    'Company / Warehouse Photograph',
                    'Front signboard or wholesale godown exterior photograph',
                    true
                  )}
                  {renderDocUploadCard(
                    'gstCertificate',
                    'GST Registration Certificate',
                    'Optional — upload only if your business is GST registered',
                    false
                  )}
                  {renderDocUploadCard(
                    'fssaiCertificate',
                    'FSSAI Certificate Upload',
                    'Required for grocery, grain mills, dairy, beverage & packaged food suppliers',
                    isFoodBusiness
                  )}
                  {renderDocUploadCard(
                    'ownerPhoto',
                    'Owner / Representative Photograph',
                    'Passport-size or clear photo of the authorized representative',
                    false
                  )}
                </div>
              </div>
            )}

            {/* STEP 5: WHOLESALE PROFILE & FINAL REVIEW */}
            {step === 5 && (
              <div className="space-y-5">
                <h2 className="text-lg font-extrabold text-slate-900">Step 5: Wholesale Profile &amp; Final Review</h2>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-2">
                    Select Wholesale Categories Supplied *
                  </label>
                  <div className="flex flex-wrap gap-2">
                    {WHOLESALE_CATEGORIES.map((cat) => {
                      const active = profile.wholesaleCategories.includes(cat);
                      return (
                        <button
                          key={cat}
                          type="button"
                          onClick={() => toggleCategory(cat)}
                          className={`px-3 py-1.5 rounded-full text-xs font-bold border transition ${
                            active
                              ? 'bg-blue-600 text-white border-blue-600 shadow-xs'
                              : 'bg-white text-slate-700 border-slate-200 hover:bg-sky-50'
                          }`}
                        >
                          {cat}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Products Supplied (Comma separated)
                    </label>
                    <input
                      value={profile.productsSuppliedText}
                      onChange={(e) => setProfile({ ...profile, productsSuppliedText: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Brands Distributed (Comma separated)
                    </label>
                    <input
                      value={profile.brandsDistributedText}
                      onChange={(e) => setProfile({ ...profile, brandsDistributedText: e.target.value })}
                      className="w-full h-11 px-3.5 rounded-xl border border-slate-300 text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Serviceable Pincodes ({addr.serviceablePincodes.length})
                    </label>
                    <div className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-mono text-slate-700 flex flex-wrap gap-1.5 items-center justify-between">
                      <span className="truncate">{addr.serviceablePincodes.join(', ')}</span>
                      <button
                        type="button"
                        onClick={() => setStep(2)}
                        className="text-blue-700 font-sans font-bold hover:underline shrink-0"
                      >
                        Edit in Step 2
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Dispatch (Hrs)</label>
                      <input
                        type="number"
                        min={1}
                        value={profile.dispatchTimeHours}
                        onChange={(e) => setProfile({ ...profile, dispatchTimeHours: Number(e.target.value) })}
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Min Order (₹)</label>
                      <input
                        type="number"
                        min={100}
                        value={profile.minOrderRupees}
                        onChange={(e) => setProfile({ ...profile, minOrderRupees: Number(e.target.value) })}
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">Since Year</label>
                      <input
                        type="number"
                        min={1900}
                        max={new Date().getFullYear()}
                        value={profile.operatingSince}
                        onChange={(e) => setProfile({ ...profile, operatingSince: Number(e.target.value) })}
                        className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm"
                      />
                    </div>
                  </div>
                </div>

                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={profile.deliveryAvailable}
                    onChange={(e) => setProfile({ ...profile, deliveryAvailable: e.target.checked })}
                  />
                  Direct Wholesale Fleet / Transport Delivery Available across serviceable pincodes
                </label>

                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">Short Business Description *</label>
                  <textarea
                    required
                    rows={3}
                    value={profile.description}
                    onChange={(e) => setProfile({ ...profile, description: e.target.value })}
                    placeholder="Describe your wholesale supply capacity, quality standards, and fulfillment SLA..."
                    className="w-full p-3 rounded-xl border border-slate-300 text-sm"
                  />
                </div>

                {/* Password verification card on Step 5 when draft was restored without password */}
                {(draftRestoredBanner || biz.password.length < 6 || biz.password !== biz.confirmPassword) && (
                  <div className="p-4 rounded-2xl bg-amber-50/80 border border-amber-200 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="text-xs font-extrabold text-amber-950 flex items-center gap-1.5">
                        <Lock className="w-3.5 h-3.5 text-amber-700" />
                        {isHindi
                          ? 'सुरक्षा सत्यापन: पंजीकरण सबमिट करने के लिए पोर्टल पासवर्ड दर्ज करें'
                          : 'Security Check: Enter Portal Password to Submit'}
                      </div>
                      <span className="text-[11px] font-bold text-amber-800">
                        {isHindi ? 'ड्राफ़्ट में पासवर्ड सहेजा नहीं जाता' : 'Passwords are never stored in browser drafts'}
                      </span>
                    </div>
                    <div className="grid sm:grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Portal Password *</label>
                        <input
                          required
                          type="password"
                          minLength={6}
                          value={biz.password}
                          onChange={(e) => {
                            setBiz({ ...biz, password: e.target.value });
                            resetConflictOnEdit('password');
                          }}
                          placeholder="Min 6 characters"
                          className={`w-full h-10 px-3 rounded-xl border text-sm bg-white ${
                            conflictField === 'password' ? 'border-rose-500 ring-2 ring-rose-500/20' : 'border-slate-300'
                          }`}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-700 mb-1">Confirm Password *</label>
                        <input
                          required
                          type="password"
                          minLength={6}
                          value={biz.confirmPassword}
                          onChange={(e) => {
                            setBiz({ ...biz, confirmPassword: e.target.value });
                            resetConflictOnEdit('password');
                          }}
                          placeholder="Re-enter password"
                          className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm bg-white"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* Review Summary */}
                <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 grid sm:grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-slate-800 mb-1">Summary Check</div>
                    <div>Company: <strong>{biz.companyName}</strong> ({biz.businessType})</div>
                    <div>Entity: <strong>{biz.registrationType}</strong> · PAN: <span className="font-mono">{biz.panNumber || owner.ownerPanNumber}</span></div>
                    <div>FSSAI: <span className="font-mono">{fssai.fssaiNumber || 'N/A'}</span> · GSTIN: <span className="font-mono">{biz.gstin || 'Optional'}</span></div>
                  </div>
                  <div>
                    <div className="font-extrabold text-slate-800 mb-1">Owner &amp; Documents</div>
                    <div>Owner: <strong>{owner.ownerName}</strong> ({owner.sameContact ? biz.mobile : owner.ownerMobile})</div>
                    <div>City: {addr.city}, {addr.district} - {addr.pincode}</div>
                    <div>Uploaded Documents: <strong>{Object.values(docs).filter(Boolean).length} verified vault files</strong></div>
                  </div>
                </div>

                <div className="space-y-2 text-xs text-slate-700">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profile.termsAccepted}
                      onChange={(e) => setProfile({ ...profile, termsAccepted: e.target.checked })}
                    />
                    I accept RasahanHub&apos;s Wholesale Supplier Terms &amp; Conditions and Marketplace Governance Rules.
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={profile.privacyAccepted}
                      onChange={(e) => setProfile({ ...profile, privacyAccepted: e.target.checked })}
                    />
                    I authorize RasahanHub Admin Verification Team to verify my business PAN, GSTIN, FSSAI &amp; KYC documents.
                  </label>
                </div>
              </div>
            )}

            {/* Navigation Footer */}
            <div className="pt-4 border-t border-slate-200 flex items-center justify-between gap-3">
            {step > 1 ? (
                <Button type="button" variant="secondary" onClick={() => setStep((s) => (s - 1) as 1 | 2 | 3 | 4 | 5)}>
                  <ArrowLeft className="w-4 h-4 mr-1.5" /> {t('common:actions.back')}
                </Button>
              ) : (
                <div />
              )}

              {step < 5 ? (
                <Button type="button" onClick={goNext}>
                  {t('common:actions.saveContinue')} <ArrowRight className="w-4 h-4 ml-1.5" />
                </Button>
              ) : (
                <Button type="submit" loading={submitting} size="lg">
                  {t('wholesaler:registration.submitBtn')}
                </Button>
              )}
            </div>
          </form>
        </Card>
      </div>
    </div>
  );
}
