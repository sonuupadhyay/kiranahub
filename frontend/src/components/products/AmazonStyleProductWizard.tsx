import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CheckCircle2,
  Copy,
  Eye,
  Plus,
  Save,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, getApiError } from '../../services/api';
import { formatINR } from '../../utils/format';
import { Button, Card } from '../ui/Primitives';
import { ProductLivePreview } from './ProductLivePreview';
import { ProductMediaStep } from './ProductMediaStep';
import {
  AmazonProductFormState,
  CATEGORY_SPEC_GROUPS,
  EMPTY_AMAZON_PRODUCT_FORM,
  GENERAL_SPEC_FIELDS,
  VariantFormItem,
  buildSuggestedProductTitle,
  computeSavingsAndUnitPricing,
  inferCategoryGroup,
} from './productListingTypes';

export interface ProductFormMetadata {
  categories: Array<{ _id: string; name: string; nameI18n?: { hi?: string } }>;
  subcategories: Array<{ _id: string; parentCategoryId?: string; name: string; nameI18n?: { hi?: string } }>;
  brands: Array<{ _id: string; name: string }>;
  units: Array<{ _id: string; code: string; name: string }>;
  packagingTypes: Array<{ _id: string; name: string }>;
  attributes: Array<{
    _id: string;
    code: string;
    name: string;
    nameHi?: string;
    attributeType?: string;
    allowedValues?: string[];
    assignedCategoryIds?: string[];
    applicableSubcategoryIds?: string[];
    isRequired?: boolean;
    unit?: string;
  }>;
  gstCategories: Array<{ code: string; label: string; ratePct: number; gstBps: number }>;
  warehouses?: Array<{ _id: string; name: string; pincode?: string; isPrimary?: boolean }>;
  catalogueSettings?: {
    allowSellerCustomImages?: boolean;
    allowRetailerMrpOverride?: boolean;
    requireHsnForB2B?: boolean;
    requireBarcodeForMaster?: boolean;
    maxVariantsPerProduct?: number;
  };
}

interface WizardProps {
  role: 'shopkeeper' | 'wholesaler';
  sellerName: string;
  metadata: ProductFormMetadata;
  initialState?: AmazonProductFormState;
  editingProductId?: string | null;
  lockMasterIdentity?: boolean;
  onCheckIdentity?: (params: { title: string; sku: string; barcode: string }) => Promise<{
    duplicateTitleWarning: boolean;
    skuUnique: boolean;
    barcodeMatchMaster?: { _id: string; name: string; sku: string } | null;
  }>;
  onSubmitForm: (form: AmazonProductFormState, submitForApproval: boolean) => Promise<void>;
  onCancel: () => void;
  onNotifyError?: (msg: string) => void;
}

const STEP_KEYS = [
  'basic',
  'categorySpecs',
  'media',
  'description',
  'variants',
  'pricing',
  'inventory',
  'expiry',
  'taxCompliance',
  'shipping',
  'returns',
  'preview',
  'submit',
] as const;

export function AmazonStyleProductWizard({
  role,
  sellerName,
  metadata,
  initialState,
  editingProductId,
  lockMasterIdentity = false,
  onCheckIdentity,
  onSubmitForm,
  onCancel,
  onNotifyError,
}: WizardProps) {
  const { t, i18n } = useTranslation();
  const isHindi = i18n.language === 'hi';

  const [step, setStep] = useState(0);
  const [form, setForm] = useState<AmazonProductFormState>(initialState || EMPTY_AMAZON_PRODUCT_FORM);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [formError, setFormError] = useState('');
  const [identityStatus, setIdentityStatus] = useState<{
    duplicateTitleWarning: boolean;
    skuUnique: boolean;
    barcodeMatchMaster?: { _id: string; name: string; sku: string } | null;
  }>({ duplicateTitleWarning: false, skuUnique: true });

  useEffect(() => {
    if (initialState) {
      setForm(initialState);
      setDirty(false);
    }
  }, [initialState]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!dirty) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const updateForm = (updater: Partial<AmazonProductFormState> | ((prev: AmazonProductFormState) => AmazonProductFormState)) => {
    setDirty(true);
    setForm((prev) => (typeof updater === 'function' ? updater(prev) : { ...prev, ...updater }));
  };

  // Debounced duplicate title & SKU check against real DB
  useEffect(() => {
    if (!onCheckIdentity) return;
    const timer = window.setTimeout(() => {
      if (!form.name.trim() && !form.sku.trim() && !form.barcode.trim()) return;
      onCheckIdentity({
        title: form.name.trim(),
        sku: form.sku.trim(),
        barcode: form.barcode.trim(),
      })
        .then((res) => setIdentityStatus(res))
        .catch(() => {});
    }, 450);
    return () => window.clearTimeout(timer);
  }, [form.name, form.sku, form.barcode, onCheckIdentity]);

  const selectedCategory = useMemo(
    () => metadata.categories.find((c) => c._id === form.categoryId),
    [metadata.categories, form.categoryId]
  );
  const filteredSubcategories = useMemo(
    () => metadata.subcategories.filter((s) => !form.categoryId || String(s.parentCategoryId || '') === String(form.categoryId)),
    [metadata.subcategories, form.categoryId]
  );
  const selectedSubcategory = useMemo(
    () => filteredSubcategories.find((s) => s._id === form.subcategoryId),
    [filteredSubcategories, form.subcategoryId]
  );

  const relevantAdminAttrs = useMemo(() => {
    return (metadata.attributes || []).filter((attr) => {
      const catIds = (attr.assignedCategoryIds || []).map(String);
      const subIds = (attr.applicableSubcategoryIds || []).map(String);
      if (catIds.length === 0 && subIds.length === 0) return true;
      if (form.subcategoryId && subIds.includes(String(form.subcategoryId))) return true;
      if (form.categoryId && catIds.includes(String(form.categoryId))) return true;
      return false;
    });
  }, [metadata.attributes, form.categoryId, form.subcategoryId]);

  const catSpecGroup = inferCategoryGroup(selectedCategory?.name, form.productClassification);
  const categorySpecificFields = CATEGORY_SPEC_GROUPS[catSpecGroup] || [];

  const unitPricingSummary = useMemo(
    () =>
      computeSavingsAndUnitPricing({
        mrpRupees: form.mrpRupees,
        sellingRupees: role === 'wholesaler' ? form.wholesaleRupees || form.sellingRupees : form.sellingRupees,
        costRupees: form.costRupees,
        netQuantityValue: form.netQuantityValue,
        netQuantityUnit: form.netQuantityUnit || form.unit,
      }),
    [form.mrpRupees, form.wholesaleRupees, form.sellingRupees, form.costRupees, form.netQuantityValue, form.netQuantityUnit, form.unit, role]
  );

  const suggestedTitle = useMemo(() => buildSuggestedProductTitle(form), [form]);

  const validationIssues = useMemo(() => {
    const issues: Array<{ step: number; message: string }> = [];
    if (!form.name.trim() || form.name.trim().length < 2) {
      issues.push({ step: 0, message: isHindi ? 'उत्पाद शीर्षक (कम से कम 2 अक्षर) आवश्यक है।' : 'Product Title (min 2 chars) is required.' });
    }
    if (form.name.length > 200) {
      issues.push({ step: 0, message: isHindi ? 'शीर्षक 200 अक्षरों से कम होना चाहिए।' : 'Product Title must be <= 200 characters.' });
    }
    if (!form.brand.trim()) {
      issues.push({ step: 0, message: isHindi ? 'ब्रांड का नाम आवश्यक है।' : 'Brand Name is required.' });
    }
    if (!form.categoryId) {
      issues.push({ step: 1, message: isHindi ? 'मुख्य श्रेणी चुनना आवश्यक है।' : 'Primary Category is required.' });
    }
    if (!identityStatus.skuUnique) {
      issues.push({ step: 0, message: t('common:productForm.controls.skuUnavailable') });
    }
    const mrp = Number(form.mrpRupees || 0);
    const sell = Number((role === 'wholesaler' ? form.wholesaleRupees : form.sellingRupees) || 0);
    if (!mrp || mrp <= 0) {
      issues.push({ step: 5, message: isHindi ? 'सही धनात्मक MRP दर्ज करें।' : 'Valid positive MRP is required.' });
    }
    if (!sell || sell <= 0) {
      issues.push({
        step: 5,
        message: role === 'wholesaler'
          ? isHindi ? 'थोक बिक्री मूल्य दर्ज करें।' : 'Valid Wholesale Selling Price is required.'
          : isHindi ? 'बिक्री मूल्य दर्ज करें।' : 'Valid Selling Price is required.',
      });
    } else if (mrp > 0 && sell > mrp) {
      issues.push({ step: 5, message: isHindi ? 'बिक्री मूल्य MRP से अधिक नहीं हो सकता।' : 'Selling / Wholesale price cannot exceed MRP.' });
    }
    if (Number(form.initialStock || 0) < 0) {
      issues.push({ step: 6, message: isHindi ? 'स्टॉक नकारात्मक नहीं हो सकता।' : 'Stock quantity cannot be negative.' });
    }
    if (!form.unlimitedMaxOrder && form.maxOrderQty && Number(form.maxOrderQty) < Number(form.moq || 1)) {
      issues.push({ step: 6, message: isHindi ? 'अधिकतम मात्रा MOQ से कम नहीं हो सकती।' : 'Max Order Qty cannot be less than MOQ.' });
    }
    if (form.hasExpiry && form.manufacturingDate && form.expiryDate) {
      if (new Date(form.expiryDate) <= new Date(form.manufacturingDate)) {
        issues.push({ step: 7, message: isHindi ? 'समाप्ति तिथि निर्माण तिथि के बाद की होनी चाहिए।' : 'Expiry date must be later than manufacturing date.' });
      }
    }
    if (form.hasExpiry && !form.expiryDate) {
      issues.push({ step: 7, message: isHindi ? 'समाप्ति तिथि (Expiry Date) दर्ज करें।' : 'Expiry date is required when expiry tracking is active.' });
    }
    // Check slab overlaps
    if (role === 'wholesaler' && form.slabs.length > 1) {
      const sorted = [...form.slabs]
        .map((s) => ({ min: Number(s.minQty || 1), max: s.maxQty ? Number(s.maxQty) : Infinity }))
        .sort((a, b) => a.min - b.min);
      for (let i = 1; i < sorted.length; i++) {
        if (sorted[i].min <= sorted[i - 1].max) {
          issues.push({ step: 5, message: isHindi ? 'मात्रा स्लैब सीमाएँ आपस में ओवरलैप हो रही हैं।' : 'Bulk quantity price slabs cannot overlap.' });
          break;
        }
      }
    }
    return issues;
  }, [form, identityStatus.skuUnique, isHindi, role, t]);

  const handleSave = async (submitForApproval: boolean, advanceNext = false) => {
    setFormError('');
    if (submitForApproval && validationIssues.length > 0) {
      setFormError(validationIssues[0].message);
      setStep(validationIssues[0].step);
      return;
    }
    setSaving(true);
    try {
      await onSubmitForm(form, submitForApproval);
      setDirty(false);
      setConfirmOpen(false);
      if (advanceNext && step < STEP_KEYS.length - 1) {
        setStep((s) => s + 1);
      }
    } catch (err) {
      const msg = getApiError(err, 'Failed to save product listing');
      setFormError(msg);
      onNotifyError?.(msg);
    } finally {
      setSaving(false);
    }
  };

  const addEmptyVariant = () => {
    const idx = form.variants.length + 1;
    const baseSku = (form.sku || 'VAR').toUpperCase();
    const v: VariantFormItem = {
      variantId: `VAR-${Date.now().toString(36).toUpperCase()}-${idx}`,
      label: `Pack of ${idx}`,
      sku: `${baseSku}-V${idx}`,
      barcode: '',
      unit: form.unit || 'pack',
      packSize: form.packSize || '1 Pack',
      packagingType: form.packagingType || 'Pouch',
      colour: '',
      size: '',
      dimensions: '',
      weight: '',
      netQuantity: form.netQuantityValue || '',
      packQty: String(idx),
      mrpRupees: form.mrpRupees || '100',
      sellingRupees: form.sellingRupees || '90',
      wholesaleRupees: form.wholesaleRupees || '85',
      stockQty: '10',
      moq: form.moq || '1',
      maxOrderQty: form.unlimitedMaxOrder ? '' : form.maxOrderQty || '',
      imageUrl: '',
      additionalImages: [],
      deliveryEligible: true,
      returnEligible: form.isReturnable,
      isAvailableForOrder: true,
      status: 'active',
    };
    updateForm((p) => ({ ...p, variants: [...p.variants, v] }));
  };

  const handleVariantImageUpload = async (idx: number, file?: File) => {
    if (!file) return;
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', 'kiranasetu/products');
      const res = await api.post('/uploads/product-media', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = res.data?.data?.url;
      if (url) {
        updateForm((prev) => ({
          ...prev,
          variants: prev.variants.map((v, i) => (i === idx ? { ...v, imageUrl: url } : v)),
        }));
      }
    } catch (err) {
      onNotifyError?.(getApiError(err, 'Variant image upload failed'));
    }
  };

  const progressPct = Math.round(((step + 1) / STEP_KEYS.length) * 100);

  return (
    <div className="space-y-4 text-xs">
      {/* Step Progress & Unsaved Status Header */}
      <Card className="p-4 sm:p-5 bg-gradient-to-r from-blue-50/70 via-white to-indigo-50/60 border-blue-200 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <span className="px-2.5 py-0.5 rounded-full bg-blue-600 text-white text-[10px] font-black">
                {isHindi ? `चरण ${step + 1} / ${STEP_KEYS.length}` : `Step ${step + 1} of ${STEP_KEYS.length}`}
              </span>
              {dirty && (
                <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 text-[10px] font-bold">
                  {isHindi ? 'सहेजा नहीं गया' : 'Unsaved changes'}
                </span>
              )}
            </div>
            <h3 className="text-base sm:text-lg font-black text-slate-900 mt-1">
              {t(`common:productForm.steps.${STEP_KEYS[step]}`)}
            </h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setStep(11)}>
              <Eye className="w-3.5 h-3.5 mr-1" /> {t('common:productForm.controls.previewProduct')}
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                if (!dirty || window.confirm(t('common:productForm.controls.unsavedWarning'))) {
                  onCancel();
                }
              }}
            >
              <X className="w-3.5 h-3.5 mr-1" /> {t('common:productForm.controls.cancel')}
            </Button>
          </div>
        </div>

        <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
          <div className="h-full bg-gradient-to-r from-blue-600 to-indigo-600 transition-all duration-300" style={{ width: `${progressPct}%` }} />
        </div>

        <div className="flex flex-wrap gap-1.5">
          {STEP_KEYS.map((sk, i) => {
            const hasErr = validationIssues.some((iss) => iss.step === i);
            return (
              <button
                key={sk}
                type="button"
                onClick={() => setStep(i)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                  i === step
                    ? 'bg-blue-600 text-white shadow-sm'
                    : hasErr
                    ? 'bg-rose-50 text-rose-700 border border-rose-200'
                    : 'bg-white border border-slate-200 text-slate-600 hover:border-blue-300'
                }`}
              >
                {i + 1}. {t(`common:productForm.steps.${sk}`)}
              </button>
            );
          })}
        </div>
      </Card>

      {formError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{formError}</span>
        </div>
      )}

      {/* Main Step Body */}
      <Card className="p-5 sm:p-6 space-y-5">
        {/* STEP 1: BASIC INFORMATION */}
        {step === 0 && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="sm:col-span-2 lg:col-span-2">
                <div className="flex items-center justify-between mb-1">
                  <label className="font-bold text-slate-700">
                    {isHindi ? 'उत्पाद का नाम / शीर्षक *' : 'Product Name / Complete Listing Title *'}
                  </label>
                  <span className={`text-[11px] font-bold ${form.name.length > 200 ? 'text-rose-600' : 'text-slate-400'}`}>
                    {form.name.length} / 200
                  </span>
                </div>
                <input
                  value={form.name}
                  disabled={lockMasterIdentity}
                  maxLength={220}
                  onChange={(e) => updateForm({ name: e.target.value })}
                  placeholder="e.g. Ghar Soaps Sandalwood & Saffron Bath Bar, 200g (Pack of 2) — Paraben-Free"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                />
                {identityStatus.duplicateTitleWarning && (
                  <p className="text-[11px] text-amber-700 font-bold mt-1">
                    ⚠ {t('common:productForm.controls.duplicateTitleWarning')}
                  </p>
                )}
                {!lockMasterIdentity && suggestedTitle && suggestedTitle !== form.name && (
                  <div className="mt-1.5 p-2 rounded-xl bg-blue-50/70 border border-blue-200 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-blue-900">
                      <Sparkles className="w-3 h-3 inline mr-1" />
                      <strong>{t('common:productForm.controls.suggestTitle')}:</strong> {suggestedTitle}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => updateForm({ name: suggestedTitle })}>
                      {t('common:productForm.controls.applySuggestion')}
                    </Button>
                  </div>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">
                  {isHindi ? 'हिंदी शीर्षक (वैकल्पिक)' : 'Hindi Title (Optional)'}
                </label>
                <input
                  value={form.nameHi}
                  onChange={(e) => updateForm({ nameHi: e.target.value })}
                  placeholder="उदा. घर सोप्स चंदन एवं केसर स्नान बार 200g"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'ब्रांड नाम *' : 'Brand Name *'}</label>
                <input
                  list="rh-brand-options"
                  value={form.brand}
                  disabled={lockMasterIdentity}
                  onChange={(e) => {
                    const val = e.target.value;
                    const found = metadata.brands.find((b) => b.name.toLowerCase() === val.trim().toLowerCase());
                    updateForm({ brand: val, brandId: found?._id || '' });
                  }}
                  placeholder="Select or enter brand"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                />
                <datalist id="rh-brand-options">
                  {metadata.brands.map((b) => (
                    <option key={b._id} value={b.name} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मॉडल नंबर' : 'Model / Model Number'}</label>
                <input
                  value={form.modelNumber}
                  onChange={(e) => updateForm({ modelNumber: e.target.value })}
                  placeholder="e.g. GS-SW-200P2"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उत्पाद प्रकार / चैनल' : 'Product Type'}</label>
                <select
                  value={form.productType}
                  onChange={(e) => updateForm({ productType: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="both">B2C &amp; B2B Standard Product</option>
                  <option value="b2c">B2C Consumer Retail Product</option>
                  <option value="b2b">B2B Wholesale Bulk Product</option>
                  <option value="raw_material">Raw Material / Commodity</option>
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उत्पाद SKU' : 'Product SKU'}</label>
                <input
                  value={form.sku}
                  disabled={Boolean(editingProductId && lockMasterIdentity)}
                  onChange={(e) => updateForm({ sku: e.target.value.toUpperCase() })}
                  placeholder="Auto-generated if empty"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono disabled:bg-slate-100"
                />
                {!identityStatus.skuUnique && (
                  <p className="text-[11px] text-rose-600 font-bold mt-1">{t('common:productForm.controls.skuUnavailable')}</p>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Barcode / EAN / UPC / GTIN</label>
                <input
                  value={form.barcode}
                  onChange={(e) => updateForm({ barcode: e.target.value.trim() })}
                  placeholder="e.g. 8901234567890"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono"
                />
                {identityStatus.barcodeMatchMaster && (
                  <p className="text-[11px] text-blue-700 font-semibold mt-1">
                    Master match: {identityStatus.barcodeMatchMaster.name} ({identityStatus.barcodeMatchMaster.sku})
                  </p>
                )}
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'कलेक्शन / सीरीज़' : 'Collection / Series'}</label>
                <input
                  value={form.collectionSeries}
                  onChange={(e) => updateForm({ collectionSeries: e.target.value })}
                  placeholder="e.g. Royal Ayurvedic Series"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'निर्माता का नाम' : 'Manufacturer Name'}</label>
                <input
                  value={form.manufacturerName}
                  onChange={(e) => updateForm({ manufacturerName: e.target.value })}
                  placeholder="e.g. Ghar Soaps Pvt. Ltd."
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'निर्माता का पता' : 'Manufacturer Address'}</label>
                <input
                  value={form.manufacturerAddress}
                  onChange={(e) => updateForm({ manufacturerAddress: e.target.value })}
                  placeholder="Registered plant/company address..."
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मूल देश' : 'Country of Origin'}</label>
                <input
                  value={form.countryOfOrigin}
                  onChange={(e) => updateForm({ countryOfOrigin: e.target.value })}
                  placeholder="India"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'आयातक का नाम (यदि लागू हो)' : 'Importer Name (If Applicable)'}</label>
                <input
                  value={form.importerName}
                  onChange={(e) => updateForm({ importerName: e.target.value })}
                  placeholder="Optional for imported goods"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पैकर का नाम (यदि लागू हो)' : 'Packer Name'}</label>
                <input
                  value={form.packerName}
                  onChange={(e) => updateForm({ packerName: e.target.value })}
                  placeholder="Packaging unit / company name"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उत्पाद टैग (अल्पविराम से अलग)' : 'Product Tags (comma-separated)'}</label>
                <input
                  value={form.tagsText}
                  onChange={(e) => updateForm({ tagsText: e.target.value })}
                  placeholder="handmade, saffron, paraben-free, bath-bar"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'खोज कीवर्ड (Search Keywords)' : 'Search Keywords (SEO & Marketplace Search)'}</label>
                <input
                  value={form.searchKeywordsText}
                  onChange={(e) => updateForm({ searchKeywordsText: e.target.value })}
                  placeholder="sandalwood soap, kesar bath soap, herbal soap pack of 2"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div className="sm:col-span-2 lg:col-span-3 grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'संक्षिप्त विवरण (EN)' : 'Short Product Summary (EN)'}</label>
                  <textarea
                    rows={2}
                    value={form.shortDescription}
                    onChange={(e) => updateForm({ shortDescription: e.target.value })}
                    placeholder="Concise 1-2 line summary shown below product title..."
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'संक्षिप्त विवरण (हिंदी)' : 'Short Summary (Hindi)'}</label>
                  <textarea
                    rows={2}
                    value={form.shortDescriptionHi}
                    onChange={(e) => updateForm({ shortDescriptionHi: e.target.value })}
                    placeholder="संक्षिप्त उत्पाद परिचय..."
                    className="w-full p-2.5 rounded-xl border border-slate-300 bg-white"
                  />
                </div>
              </div>

              <div className="sm:col-span-2 lg:col-span-3">
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पूर्ण उत्पाद विवरण *' : 'Full Product Description *'}</label>
                <textarea
                  rows={4}
                  value={form.description}
                  onChange={(e) => updateForm({ description: e.target.value })}
                  placeholder="Detailed product overview, benefits, formulation & authentic customer-facing description (min 10 characters)..."
                  className="w-full p-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: CATEGORY, SPECIFICATIONS & INGREDIENTS */}
        {step === 1 && (
          <div className="space-y-6">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मुख्य श्रेणी *' : 'Main Category *'}</label>
                <select
                  value={form.categoryId}
                  disabled={lockMasterIdentity}
                  onChange={(e) => {
                    const nextCatId = e.target.value;
                    const cat = metadata.categories.find((c) => c._id === nextCatId);
                    updateForm({
                      categoryId: nextCatId,
                      subcategoryId: '',
                      productClassification: inferCategoryGroup(cat?.name, ''),
                    });
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                >
                  <option value="">-- {isHindi ? 'श्रेणी चुनें' : 'Select Category'} --</option>
                  {metadata.categories.map((c) => (
                    <option key={c._id} value={c._id}>
                      {isHindi && c.nameI18n?.hi ? c.nameI18n.hi : c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उप-श्रेणी' : 'Subcategory'}</label>
                <select
                  value={form.subcategoryId}
                  disabled={lockMasterIdentity || filteredSubcategories.length === 0}
                  onChange={(e) => updateForm({ subcategoryId: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                >
                  <option value="">-- {isHindi ? 'उप-श्रेणी चुनें' : 'Select Subcategory'} --</option>
                  {filteredSubcategories.map((s) => (
                    <option key={s._id} value={s._id}>
                      {isHindi && s.nameI18n?.hi ? s.nameI18n.hi : s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'चाइल्ड श्रेणी / उप-प्रकार' : 'Child Category / Segment'}</label>
                <input
                  value={form.childCategory}
                  onChange={(e) => updateForm({ childCategory: e.target.value })}
                  placeholder="e.g. Handmade Bath Soaps"
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'श्रेणी वर्गीकरण' : 'Specification Template'}</label>
                <select
                  value={form.productClassification}
                  onChange={(e) => updateForm({ productClassification: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="grocery">Grocery &amp; Food</option>
                  <option value="personal_care">Personal Care &amp; Cosmetics</option>
                  <option value="household">Household &amp; Cleaning</option>
                  <option value="electronics">Electronics &amp; Accessories</option>
                </select>
              </div>
            </div>

            {/* Admin-Configured Attributes */}
            {relevantAdminAttrs.length > 0 && (
              <div className="p-4 rounded-2xl border border-blue-100 bg-blue-50/40 space-y-3">
                <h4 className="font-black text-slate-900">
                  {isHindi ? 'एडमिन द्वारा निर्धारित श्रेणी विशेषताएँ' : 'Category-Applicable Attributes (Admin Configured)'}
                </h4>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {relevantAdminAttrs.map((attr) => (
                    <div key={attr._id}>
                      <label className="font-bold text-slate-700 block mb-1">
                        {isHindi && attr.nameHi ? attr.nameHi : attr.name}
                        {attr.unit ? ` (${attr.unit})` : ''}
                        {attr.isRequired ? ' *' : ''}
                      </label>
                      {attr.allowedValues && attr.allowedValues.length > 0 ? (
                        <select
                          value={form.attributes[attr.name] || ''}
                          onChange={(e) =>
                            updateForm((p) => ({
                              ...p,
                              attributes: { ...p.attributes, [attr.name]: e.target.value },
                            }))
                          }
                          className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                        >
                          <option value="">-- Select --</option>
                          {attr.allowedValues.map((v) => (
                            <option key={v} value={v}>
                              {v}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          value={form.attributes[attr.name] || ''}
                          onChange={(e) =>
                            updateForm((p) => ({
                              ...p,
                              attributes: { ...p.attributes, [attr.name]: e.target.value },
                            }))
                          }
                          placeholder={`Enter ${attr.name}`}
                          className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Structured General Specifications */}
            <div className="space-y-2.5">
              <h4 className="font-black text-slate-900">{isHindi ? 'सामान्य तकनीकी विशिष्टताएँ' : 'General Specifications'}</h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {GENERAL_SPEC_FIELDS.map((f) => (
                  <div key={f.key}>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? f.hi : f.en}</label>
                    <input
                      value={form.specifications[f.key] || ''}
                      onChange={(e) =>
                        updateForm((p) => ({ ...p, specifications: { ...p.specifications, [f.key]: e.target.value } }))
                      }
                      placeholder={f.placeholder}
                      className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                ))}
              </div>
            </div>

            {/* Category-Specific Dynamic Specifications */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/60 space-y-3">
              <h4 className="font-black text-slate-900 capitalize">
                {isHindi ? `${catSpecGroup} विशिष्टताएँ` : `${catSpecGroup.replace('_', ' ')} Specifications`}
              </h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {categorySpecificFields.map((f) => (
                  <div key={f.key}>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? f.hi : f.en}</label>
                    {f.type === 'select' && f.options ? (
                      <select
                        value={form.specifications[f.key] || ''}
                        onChange={(e) =>
                          updateForm((p) => ({ ...p, specifications: { ...p.specifications, [f.key]: e.target.value } }))
                        }
                        className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                      >
                        <option value="">-- Select --</option>
                        {f.options.map((opt) => (
                          <option key={opt} value={opt}>
                            {opt}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        value={form.specifications[f.key] || ''}
                        onChange={(e) =>
                          updateForm((p) => ({ ...p, specifications: { ...p.specifications, [f.key]: e.target.value } }))
                        }
                        placeholder={f.placeholder}
                        className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>

            {/* Ingredients & Composition Builder */}
            <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="font-black text-slate-900">{isHindi ? 'सामग्री और संरचना विवरण' : 'Ingredients, Composition & Material Details'}</h4>
                  <p className="text-[11px] text-slate-500">
                    {isHindi ? 'केवल विक्रेता द्वारा सत्यापित सामग्री प्रविष्टियाँ जोड़ें।' : 'Add actual verified ingredients, active compounds, or material entries (never auto-fabricated).'}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    updateForm((p) => ({
                      ...p,
                      ingredients: [...p.ingredients, { name: '', percentageOrQty: '', description: '', source: '' }],
                    }))
                  }
                >
                  <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'सामग्री जोड़ें' : 'Add Ingredient'}
                </Button>
              </div>

              {form.ingredients.map((ing, idx) => (
                <div key={idx} className="grid sm:grid-cols-12 gap-2 items-center bg-slate-50 p-2.5 rounded-xl border border-slate-200">
                  <input
                    value={ing.name}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        ingredients: p.ingredients.map((row, i) => (i === idx ? { ...row, name: e.target.value } : row)),
                      }))
                    }
                    placeholder="Ingredient name (e.g. Sandalwood Extract)"
                    className="sm:col-span-3 h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    value={ing.percentageOrQty}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        ingredients: p.ingredients.map((row, i) => (i === idx ? { ...row, percentageOrQty: e.target.value } : row)),
                      }))
                    }
                    placeholder="Qty / % (e.g. 5%)"
                    className="sm:col-span-2 h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    value={ing.source}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        ingredients: p.ingredients.map((row, i) => (i === idx ? { ...row, source: e.target.value } : row)),
                      }))
                    }
                    placeholder="Source (e.g. Mysore)"
                    className="sm:col-span-3 h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <input
                    value={ing.description}
                    onChange={(e) =>
                      updateForm((p) => ({
                        ...p,
                        ingredients: p.ingredients.map((row, i) => (i === idx ? { ...row, description: e.target.value } : row)),
                      }))
                    }
                    placeholder="Role / Description"
                    className="sm:col-span-3 h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                  />
                  <button
                    type="button"
                    onClick={() => updateForm((p) => ({ ...p, ingredients: p.ingredients.filter((_, i) => i !== idx) }))}
                    className="sm:col-span-1 h-9 rounded-lg border border-rose-200 text-rose-600 hover:bg-rose-50 flex items-center justify-center"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
                <input
                  value={form.allergenInfo}
                  onChange={(e) => updateForm({ allergenInfo: e.target.value })}
                  placeholder={isHindi ? 'एलर्जी जानकारी (Allergens)' : 'Allergen Information (e.g. Nut-free)'}
                  className="h-9 px-3 rounded-xl border border-slate-300 bg-white"
                />
                <input
                  value={form.materialComposition}
                  onChange={(e) => updateForm({ materialComposition: e.target.value })}
                  placeholder={isHindi ? 'सामग्री संरचना (Material)' : 'Material Composition'}
                  className="h-9 px-3 rounded-xl border border-slate-300 bg-white"
                />
                <input
                  value={form.additives}
                  onChange={(e) => updateForm({ additives: e.target.value })}
                  placeholder={isHindi ? 'एडिटिव्स (Additives)' : 'Additives / Stabilizers'}
                  className="h-9 px-3 rounded-xl border border-slate-300 bg-white"
                />
                <input
                  value={form.preservatives}
                  onChange={(e) => updateForm({ preservatives: e.target.value })}
                  placeholder={isHindi ? 'प्रिज़र्वेटिव्स (Preservatives)' : 'Preservatives (e.g. None)'}
                  className="h-9 px-3 rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 3: IMAGES, GALLERY & MEDIA */}
        {step === 2 && (
          <ProductMediaStep
            form={form}
            setForm={(next) => {
              setDirty(true);
              setForm(next);
            }}
            allowCustomImages={metadata.catalogueSettings?.allowSellerCustomImages !== false}
            isHindi={isHindi}
            onError={(m) => onNotifyError?.(m)}
          />
        )}

        {/* STEP 4: HIGHLIGHTS, USAGE & MARKETING DETAILS */}
        {step === 3 && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उत्पाद अवलोकन (Overview)' : 'Product Overview'}</label>
                <textarea
                  rows={3}
                  value={form.overview}
                  onChange={(e) => updateForm({ overview: e.target.value })}
                  placeholder="High-level summary shown in product overview tab..."
                  className="w-full p-2.5 rounded-xl border border-slate-300 bg-white"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'इस उत्पाद के बारे में (About This Product)' : 'About This Product'}</label>
                <textarea
                  rows={3}
                  value={form.aboutThisProduct}
                  onChange={(e) => updateForm({ aboutThisProduct: e.target.value })}
                  placeholder="Story, craft, purity & distinguishing features..."
                  className="w-full p-2.5 rounded-xl border border-slate-300 bg-white"
                />
              </div>
            </div>

            {/* Reorderable Bullet Highlights Editor */}
            <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/50 space-y-2.5">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="font-black text-slate-900">{isHindi ? 'मुख्य आकर्षण बुलेट पॉइंट्स' : 'Top Highlights Bullet Editor'}</h4>
                  <p className="text-[11px] text-slate-500">
                    {isHindi ? 'प्रत्येक बिंदु को संपादित करें, क्रम बदलें या हटाएँ।' : 'Add, edit, remove, and reorder customer-facing bullet highlights.'}
                  </p>
                </div>
                <Button size="sm" variant="outline" onClick={() => updateForm((p) => ({ ...p, highlights: [...p.highlights, ''] }))}>
                  <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'बुलेट जोड़ें' : 'Add Bullet'}
                </Button>
              </div>
              {form.highlights.map((hl, idx) => (
                <div key={idx} className="flex items-center gap-2">
                  <span className="w-6 text-center font-black text-slate-400">{idx + 1}.</span>
                  <input
                    value={hl}
                    onChange={(e) =>
                      updateForm((p) => ({ ...p, highlights: p.highlights.map((item, i) => (i === idx ? e.target.value : item)) }))
                    }
                    placeholder="e.g. Contains natural sandalwood and saffron • Paraben-free"
                    className="flex-1 h-9 px-3 rounded-xl border border-slate-300 bg-white"
                  />
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={() =>
                      updateForm((p) => {
                        const copy = [...p.highlights];
                        const [m] = copy.splice(idx, 1);
                        copy.splice(idx - 1, 0, m);
                        return { ...p, highlights: copy };
                      })
                    }
                    className="p-2 rounded-lg border border-slate-200 bg-white disabled:opacity-35"
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === form.highlights.length - 1}
                    onClick={() =>
                      updateForm((p) => {
                        const copy = [...p.highlights];
                        const [m] = copy.splice(idx, 1);
                        copy.splice(idx + 1, 0, m);
                        return { ...p, highlights: copy };
                      })
                    }
                    className="p-2 rounded-lg border border-slate-200 bg-white disabled:opacity-35"
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => updateForm((p) => ({ ...p, highlights: p.highlights.filter((_, i) => i !== idx) }))}
                    className="p-2 rounded-lg border border-rose-200 text-rose-600 bg-white hover:bg-rose-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अनुशंसित उपयोग' : 'Recommended Usage'}</label>
                <textarea rows={2} value={form.recommendedUsage} onChange={(e) => updateForm({ recommendedUsage: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'उपयोग निर्देश' : 'Instructions for Use'}</label>
                <textarea rows={2} value={form.usageInstructions} onChange={(e) => updateForm({ usageInstructions: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'देखभाल व भंडारण निर्देश' : 'Care & Storage Instructions'}</label>
                <textarea rows={2} value={form.storageInstructions} onChange={(e) => updateForm({ storageInstructions: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'सुरक्षा सावधानियाँ' : 'Safety Precautions'}</label>
                <textarea rows={2} value={form.safetyPrecautions} onChange={(e) => updateForm({ safetyPrecautions: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'चेतावनियाँ' : 'Warnings'}</label>
                <textarea rows={2} value={form.warnings} onChange={(e) => updateForm({ warnings: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div className="space-y-2">
                <input
                  value={form.targetAudience}
                  onChange={(e) => updateForm({ targetAudience: e.target.value })}
                  placeholder={isHindi ? 'लक्षित ग्राहक (जैसे Men & Women)' : 'Target Audience (e.g. Men & Women)'}
                  className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white"
                />
                <div className="grid grid-cols-2 gap-2">
                  <input
                    value={form.suitableAgeGroup}
                    onChange={(e) => updateForm({ suitableAgeGroup: e.target.value })}
                    placeholder="Age Group (e.g. Adults)"
                    className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
                  />
                  <select
                    value={form.genderSuitability}
                    onChange={(e) => updateForm({ genderSuitability: e.target.value })}
                    className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">Gender Suitability</option>
                    <option value="Unisex">Unisex</option>
                    <option value="Men">Men</option>
                    <option value="Women">Women</option>
                    <option value="Kids">Kids</option>
                  </select>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: VARIANTS & PACK SIZES */}
        {step === 4 && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h4 className="text-sm font-black text-slate-900">{isHindi ? 'पैक आकार व वेरिएंट कॉन्फ़िगरेशन' : 'Multi-Variant & Pack Size Configuration'}</h4>
                <p className="text-[11px] text-slate-500">
                  {isHindi
                    ? 'एक ही मुख्य उत्पाद के अंतर्गत विभिन्न पैक आकार (जैसे 100g, 200g Pack of 2, 300g) स्वतंत्र SKU, मूल्य व स्टॉक सहित जोड़ें।'
                    : 'Keep all pack sizes, weights, and colours under one parent listing with independent SKU, pricing, stock, and image.'}
                </p>
              </div>
              <Button size="sm" onClick={addEmptyVariant}>
                <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'वेरिएंट जोड़ें' : 'Add Variant'}
              </Button>
            </div>

            {form.variants.length === 0 ? (
              <div className="p-6 rounded-2xl border border-dashed border-slate-300 text-center text-slate-500">
                {isHindi ? 'अभी कोई अतिरिक्त वेरिएंट नहीं जोड़ा गया है। सिंगल-पैक उत्पाद के लिए यह चरण वैकल्पिक है।' : 'No child variants added yet. Single-SKU products do not require variants — click "Add Variant" to create Pack of 1 / Pack of 2 / Size options.'}
              </div>
            ) : (
              <div className="space-y-3">
                {form.variants.map((v, idx) => (
                  <div key={v.variantId} className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
                      <div className="font-black text-slate-900">
                        Variant #{idx + 1}: {v.label || 'Untitled'} ({v.sku})
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateForm((p) => ({
                              ...p,
                              variants: [
                                ...p.variants,
                                {
                                  ...v,
                                  variantId: `VAR-${Date.now().toString(36).toUpperCase()}`,
                                  sku: `${v.sku}-COPY`,
                                  label: `${v.label} (Copy)`,
                                },
                              ],
                            }))
                          }
                        >
                          <Copy className="w-3 h-3 mr-1" /> Duplicate
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            updateForm((p) => ({
                              ...p,
                              variants: p.variants.map((row, i) =>
                                i === idx ? { ...row, status: row.status === 'active' ? 'inactive' : 'active' } : row
                              ),
                            }))
                          }
                        >
                          {v.status === 'active' ? 'Active' : 'Inactive'}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => updateForm((p) => ({ ...p, variants: p.variants.filter((_, i) => i !== idx) }))}
                        >
                          <Trash2 className="w-3 h-3" />
                        </Button>
                      </div>
                    </div>

                    <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                      <input value={v.label} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, label: e.target.value } : r) }))} placeholder="Label (e.g. Pack of 2)" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <input value={v.sku} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, sku: e.target.value.toUpperCase() } : r) }))} placeholder="Variant SKU *" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono" />
                      <input value={v.packSize} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, packSize: e.target.value } : r) }))} placeholder="Pack Size (e.g. 200g)" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <select value={v.unit} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, unit: e.target.value } : r) }))} className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white">
                        {(metadata.units || []).map((u) => <option key={u._id} value={u.code.toLowerCase()}>{u.name}</option>)}
                        <option value="pack">pack</option>
                        <option value="g">g</option>
                        <option value="kg">kg</option>
                        <option value="ml">ml</option>
                        <option value="l">l</option>
                        <option value="piece">piece</option>
                      </select>
                      <input type="number" value={v.mrpRupees} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, mrpRupees: e.target.value } : r) }))} placeholder="MRP ₹ *" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <input
                        type="number"
                        value={role === 'wholesaler' ? v.wholesaleRupees : v.sellingRupees}
                        onChange={(e) =>
                          updateForm((p) => ({
                            ...p,
                            variants: p.variants.map((r, i) =>
                              i === idx
                                ? role === 'wholesaler'
                                  ? { ...r, wholesaleRupees: e.target.value }
                                  : { ...r, sellingRupees: e.target.value }
                                : r
                            ),
                          }))
                        }
                        placeholder={role === 'wholesaler' ? 'Wholesale ₹ *' : 'Selling ₹ *'}
                        className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold"
                      />
                      <input type="number" min={0} value={v.stockQty} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, stockQty: e.target.value } : r) }))} placeholder="Stock Qty" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <input value={v.barcode} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, barcode: e.target.value } : r) }))} placeholder="Barcode" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono" />
                      <input value={v.colour} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, colour: e.target.value } : r) }))} placeholder="Colour" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <input value={v.size} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, size: e.target.value } : r) }))} placeholder="Size" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <input value={v.weight} onChange={(e) => updateForm((p) => ({ ...p, variants: p.variants.map((r, i) => i === idx ? { ...r, weight: e.target.value } : r) }))} placeholder="Weight (e.g. 200g)" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                      <label className="h-9 px-2.5 rounded-lg border border-blue-200 bg-blue-50 text-blue-700 font-bold flex items-center justify-center cursor-pointer truncate">
                        {v.imageUrl ? '✓ Variant Img' : 'Upload Variant Img'}
                        <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => void handleVariantImageUpload(idx, e.target.files?.[0])} className="hidden" />
                      </label>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STEP 6: PRICING, UNIT PRICING, PROMOS & B2B SLABS */}
        {step === 5 && (
          <div className="space-y-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">MRP (₹) *</label>
                <input
                  type="number"
                  min={0.01}
                  step="0.01"
                  disabled={role === 'shopkeeper' && metadata.catalogueSettings?.allowRetailerMrpOverride === false}
                  value={form.mrpRupees}
                  onChange={(e) => updateForm({ mrpRupees: e.target.value })}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                />
              </div>
              {role === 'shopkeeper' ? (
                <div>
                  <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'बिक्री मूल्य (₹) *' : 'Selling Price (₹) *'}</label>
                  <input type="number" min={0.01} step="0.01" value={form.sellingRupees} onChange={(e) => updateForm({ sellingRupees: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-bold" />
                </div>
              ) : (
                <>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'थोक बिक्री मूल्य (₹) *' : 'Wholesale Selling Price (₹) *'}</label>
                    <input type="number" min={0.01} step="0.01" value={form.wholesaleRupees} onChange={(e) => updateForm({ wholesaleRupees: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-bold" />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'बल्क मूल्य (₹)' : 'Bulk / Special Tier Price (₹)'}</label>
                    <input type="number" min={0.01} step="0.01" value={form.bulkRupees} onChange={(e) => updateForm({ bulkRupees: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
                  </div>
                </>
              )}
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'खरीद लागत मूल्य (केवल विक्रेता हेतु निजी)' : 'Cost / Purchase Price (Private)'}</label>
                <input type="number" min={0} step="0.01" value={form.costRupees} onChange={(e) => updateForm({ costRupees: e.target.value })} placeholder="Private margin calculation" className="w-full h-10 px-3 rounded-xl border border-amber-300 bg-amber-50/40" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'शुद्ध मात्रा संख्या (यूनिट मूल्य हेतु)' : 'Net Quantity Value (for Unit Price)'}</label>
                <input type="number" min={0.001} step="any" value={form.netQuantityValue} onChange={(e) => updateForm({ netQuantityValue: e.target.value })} placeholder="e.g. 100" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मापन इकाई' : 'Net Quantity Unit'}</label>
                <select value={form.netQuantityUnit} onChange={(e) => updateForm({ netQuantityUnit: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  <option value="g">per gram (g)</option>
                  <option value="kg">per kilogram (kg)</option>
                  <option value="ml">per millilitre (ml)</option>
                  <option value="l">per litre (l)</option>
                  <option value="unit">per unit</option>
                  <option value="piece">per piece</option>
                  <option value="pack">per pack</option>
                  <option value="m">per metre (m)</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पैक आकार लेबल' : 'Pack Size Label'}</label>
                <input value={form.packSize} onChange={(e) => updateForm({ packSize: e.target.value })} placeholder="e.g. 200g (Pack of 2)" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पैकेजिंग प्रकार' : 'Packaging Type'}</label>
                <select
                  value={form.packagingType}
                  onChange={(e) => {
                    const name = e.target.value;
                    const found = metadata.packagingTypes.find((pk) => pk.name === name);
                    updateForm({ packagingType: name, packagingId: found?._id || '' });
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                >
                  {metadata.packagingTypes.map((pk) => (
                    <option key={pk._id} value={pk.name}>{pk.name}</option>
                  ))}
                  {!metadata.packagingTypes.some((pk) => pk.name === form.packagingType) && form.packagingType && (
                    <option value={form.packagingType}>{form.packagingType}</option>
                  )}
                </select>
              </div>
            </div>

            {/* Instant Calculated Pricing Summary */}
            <div className="grid sm:grid-cols-4 gap-3 p-4 rounded-2xl bg-gradient-to-r from-emerald-50 via-white to-sky-50 border border-emerald-200">
              <div>
                <div className="text-[11px] font-bold text-slate-500">{isHindi ? 'ग्राहक बचत राशि' : 'Discount Amount'}</div>
                <div className="text-lg font-black text-emerald-700">₹{unitPricingSummary.discountAmt.toFixed(2)}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold text-slate-500">{isHindi ? 'छूट प्रतिशत' : 'Discount %'}</div>
                <div className="text-lg font-black text-blue-700">{unitPricingSummary.discountPct}%</div>
              </div>
              <div>
                <div className="text-[11px] font-bold text-slate-500">{isHindi ? 'यूनिट मूल्य' : 'Formatted Unit Price'}</div>
                <div className="text-xs font-black text-slate-900 mt-1">{unitPricingSummary.unitPriceFormatted || '—'}</div>
              </div>
              <div>
                <div className="text-[11px] font-bold text-amber-800">{isHindi ? 'अनुमानित सकल लाभ (निजी)' : 'Gross Profit Estimate (Private)'}</div>
                <div className="text-lg font-black text-amber-800">
                  {unitPricingSummary.grossProfit !== null
                    ? `₹${unitPricingSummary.grossProfit.toFixed(2)} (${unitPricingSummary.marginPct}%)`
                    : 'Enter cost'}
                </div>
              </div>
            </div>

            {/* Store Discount / Promotion Bridge */}
            {role === 'shopkeeper' ? (
              <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
                <label className="flex items-center gap-2 font-black text-slate-900 cursor-pointer">
                  <input type="checkbox" checked={form.promoDiscountEnabled} onChange={(e) => updateForm({ promoDiscountEnabled: e.target.checked })} />
                  <span>{isHindi ? 'स्टोर प्रमोशनल छूट सक्रिय करें' : 'Enable Product Promotional Offer'}</span>
                </label>
                {form.promoDiscountEnabled && (
                  <div className="grid sm:grid-cols-5 gap-2.5">
                    <input value={form.promoDiscountName} onChange={(e) => updateForm({ promoDiscountName: e.target.value })} placeholder="Offer Name" className="h-9 px-2.5 rounded-xl border border-slate-300" />
                    <select value={form.promoDiscountType} onChange={(e) => updateForm({ promoDiscountType: e.target.value as 'percentage' | 'fixed' })} className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white">
                      <option value="percentage">% Off</option>
                      <option value="fixed">₹ Flat Off</option>
                    </select>
                    <input type="number" min={1} value={form.promoDiscountValue} onChange={(e) => updateForm({ promoDiscountValue: e.target.value })} placeholder="Value" className="h-9 px-2.5 rounded-xl border border-slate-300" />
                    <input type="date" value={form.promoStartsAt} onChange={(e) => updateForm({ promoStartsAt: e.target.value })} className="h-9 px-2.5 rounded-xl border border-slate-300" />
                    <input type="date" value={form.promoEndsAt} onChange={(e) => updateForm({ promoEndsAt: e.target.value })} className="h-9 px-2.5 rounded-xl border border-slate-300" />
                  </div>
                )}
              </div>
            ) : (
              <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="font-black text-slate-900">{isHindi ? 'थोक मात्रा मूल्य स्लैब एवं केस/कार्टन मूल्य' : 'Wholesaler Bulk Quantity Price Slabs & Case/Carton Pricing'}</h4>
                    <p className="text-[11px] text-slate-500">Syncs directly with central QuantityPriceSlab pricing engine.</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => updateForm((p) => ({ ...p, slabs: [...p.slabs, { minQty: '10', maxQty: '49', priceRupees: '' }] }))}
                  >
                    <Plus className="w-3.5 h-3.5 mr-1" /> Add Slab
                  </Button>
                </div>
                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Case Price (₹)</label>
                    <input type="number" min={0} step="0.01" value={form.casePriceRupees} onChange={(e) => updateForm({ casePriceRupees: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Carton Price (₹)</label>
                    <input type="number" min={0} step="0.01" value={form.cartonPriceRupees} onChange={(e) => updateForm({ cartonPriceRupees: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" />
                  </div>
                </div>
                {form.slabs.map((slab, idx) => (
                  <div key={idx} className="grid grid-cols-4 gap-2 items-center">
                    <input type="number" min={1} value={slab.minQty} onChange={(e) => updateForm((p) => ({ ...p, slabs: p.slabs.map((s, i) => i === idx ? { ...s, minQty: e.target.value } : s) }))} placeholder="Min Qty" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                    <input type="number" min={1} value={slab.maxQty} onChange={(e) => updateForm((p) => ({ ...p, slabs: p.slabs.map((s, i) => i === idx ? { ...s, maxQty: e.target.value } : s) }))} placeholder="Max Qty (blank = +)" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white" />
                    <input type="number" min={0.01} step="0.01" value={slab.priceRupees} onChange={(e) => updateForm((p) => ({ ...p, slabs: p.slabs.map((s, i) => i === idx ? { ...s, priceRupees: e.target.value } : s) }))} placeholder="Price / Unit ₹" className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-bold" />
                    <button type="button" onClick={() => updateForm((p) => ({ ...p, slabs: p.slabs.filter((_, i) => i !== idx) }))} className="h-9 rounded-lg border border-rose-200 text-rose-600 bg-white">
                      Remove
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* STEP 7: INVENTORY & STOCK */}
        {step === 6 && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{editingProductId ? 'Total Stock' : 'Initial Stock Quantity *'}</label>
              <input type="number" min={0} value={form.initialStock} onChange={(e) => updateForm({ initialStock: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Low Stock / Reorder Threshold</label>
              <input type="number" min={0} value={form.lowStockThreshold} onChange={(e) => updateForm({ lowStockThreshold: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Minimum Order Qty (MOQ) *</label>
              <input type="number" min={1} value={form.moq} onChange={(e) => updateForm({ moq: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">Maximum Order Qty</label>
              <div className="flex items-center gap-2">
                <input type="number" min={1} disabled={form.unlimitedMaxOrder} value={form.maxOrderQty} onChange={(e) => updateForm({ maxOrderQty: e.target.value })} className="flex-1 h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100" />
                <label className="flex items-center gap-1 font-bold whitespace-nowrap">
                  <input type="checkbox" checked={form.unlimitedMaxOrder} onChange={(e) => updateForm({ unlimitedMaxOrder: e.target.checked })} /> Unlimited
                </label>
              </div>
            </div>
            {metadata.warehouses && metadata.warehouses.length > 0 && (
              <div>
                <label className="font-bold text-slate-700 block mb-1">Warehouse</label>
                <select value={form.warehouseId} onChange={(e) => updateForm({ warehouseId: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  <option value="">Primary Warehouse</option>
                  {metadata.warehouses.map((w) => (
                    <option key={w._id} value={w._id}>{w.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="font-bold text-slate-700 block mb-1">Store / Bin Location</label>
              <input value={form.storeLocation} onChange={(e) => updateForm({ storeLocation: e.target.value })} placeholder="Aisle 3 / Rack B" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
            </div>
            <div className="flex items-center gap-4 sm:col-span-2 pt-5">
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={form.isAvailableForOrder} onChange={(e) => updateForm({ isAvailableForOrder: e.target.checked })} />
                <span>{isHindi ? 'ऑर्डर के लिए उपलब्ध' : 'Available for Orders'}</span>
              </label>
              <label className="flex items-center gap-2 font-bold cursor-pointer">
                <input type="checkbox" checked={form.isFeatured} onChange={(e) => updateForm({ isFeatured: e.target.checked })} />
                <span>{isHindi ? 'विशेष उत्पाद (Featured)' : 'Featured Listing'}</span>
              </label>
            </div>
          </div>
        )}

        {/* STEP 8: MANUFACTURING, BATCH & EXPIRY */}
        {step === 7 && (
          <div className="space-y-4">
            <label className="flex items-center gap-2 font-black text-slate-900 cursor-pointer">
              <input type="checkbox" checked={form.hasExpiry} onChange={(e) => updateForm({ hasExpiry: e.target.checked })} />
              <span>{isHindi ? 'इस उत्पाद पर समाप्ति तिथि (Expiry Date) लागू होती है' : 'This product has batch / expiry tracking'}</span>
            </label>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Batch / Lot Number</label>
                <input value={form.batchNo} onChange={(e) => updateForm({ batchNo: e.target.value })} placeholder="e.g. BTH-2026-09" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Manufacturing Date</label>
                <input type="date" value={form.manufacturingDate} onChange={(e) => updateForm({ manufacturingDate: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Packaging Date</label>
                <input type="date" value={form.packagingDate} onChange={(e) => updateForm({ packagingDate: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Expiry Date {form.hasExpiry ? '*' : ''}</label>
                <input type="date" value={form.expiryDate} onChange={(e) => updateForm({ expiryDate: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Use By Date</label>
                <input type="date" value={form.useByDate} onChange={(e) => updateForm({ useByDate: e.target.value })} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Best Before Marking</label>
                <input value={form.bestBeforeText} onChange={(e) => updateForm({ bestBeforeText: e.target.value })} placeholder="e.g. Best before 12 months from mfg" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Shelf Life</label>
                <input value={form.shelfLife} onChange={(e) => updateForm({ shelfLife: e.target.value })} placeholder="e.g. 24 Months" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Storage Temperature / Conditions</label>
                <input value={form.storageTemperature} onChange={(e) => updateForm({ storageTemperature: e.target.value })} placeholder="Cool & Dry Place (< 25°C)" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
            </div>
          </div>
        )}

        {/* STEP 9: TAX, GST, HSN & COMPLIANCE */}
        {step === 8 && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input type="checkbox" checked={form.gstApplicable} onChange={(e) => updateForm({ gstApplicable: e.target.checked })} />
                  <span>GST Applicable</span>
                </label>
                <label className="flex items-center gap-2 font-bold cursor-pointer">
                  <input type="checkbox" checked={form.taxInclusive} onChange={(e) => updateForm({ taxInclusive: e.target.checked })} />
                  <span>Tax-Inclusive Price</span>
                </label>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">GST Rate Slab *</label>
                <select
                  value={form.gstCategoryCode}
                  disabled={!form.gstApplicable}
                  onChange={(e) => {
                    const code = e.target.value;
                    const found = metadata.gstCategories.find((g) => g.code === code);
                    updateForm({ gstCategoryCode: code, gstBps: found ? String(found.gstBps) : form.gstBps });
                  }}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white disabled:bg-slate-100"
                >
                  {metadata.gstCategories.map((g) => (
                    <option key={g.code} value={g.code}>{g.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">HSN / SAC Code</label>
                <input value={form.hsnCode} onChange={(e) => updateForm({ hsnCode: e.target.value })} placeholder="e.g. 34011190" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">FSSAI License Number (Food / Consumables)</label>
                <input value={form.fssaiLicenseNo} onChange={(e) => updateForm({ fssaiLicenseNo: e.target.value })} placeholder="14-digit FSSAI No" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Invoice Line Description</label>
                <input value={form.invoiceDescription} onChange={(e) => updateForm({ invoiceDescription: e.target.value })} placeholder="Short invoice print description" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Certifications (comma-separated)</label>
                <input value={form.certificationsText} onChange={(e) => updateForm({ certificationsText: e.target.value })} placeholder="FSSAI, AYUSH, ISO 9001, Paraben-Free" className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white" />
              </div>
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="font-bold text-slate-700 block mb-1">Legal Metrology / Packaged Commodity Declaration</label>
                <textarea rows={2} value={form.legalMetrologyDetails} onChange={(e) => updateForm({ legalMetrologyDetails: e.target.value })} placeholder="Net quantity, customer care email/phone & packaged commodity disclosures..." className="w-full p-2.5 rounded-xl border border-slate-300 bg-white" />
              </div>
            </div>
          </div>
        )}

        {/* STEP 10: DELIVERY, SHIPPING & WHOLESALER B2B LOGISTICS */}
        {step === 9 && (
          <div className="space-y-5">
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div><label className="font-bold block mb-1">Shipping Weight (grams)</label><input type="number" min={0} value={form.weightGrams} onChange={(e) => updateForm({ weightGrams: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Length (cm)</label><input type="number" min={0} value={form.lengthCm} onChange={(e) => updateForm({ lengthCm: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Width (cm)</label><input type="number" min={0} value={form.widthCm} onChange={(e) => updateForm({ widthCm: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Height (cm)</label><input type="number" min={0} value={form.heightCm} onChange={(e) => updateForm({ heightCm: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Number of Packages</label><input type="number" min={1} value={form.numberOfPackages} onChange={(e) => updateForm({ numberOfPackages: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Dispatch Processing Time (hrs)</label><input type="number" min={1} value={form.processingTimeHours} onChange={(e) => updateForm({ processingTimeHours: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Serviceable PIN Codes (override)</label><input value={form.serviceablePincodesText} onChange={(e) => updateForm({ serviceablePincodesText: e.target.value })} placeholder="462001, 462011 (blank = store default)" className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Delivery Charge / Rule Note</label><input value={form.deliveryFeeNote} onChange={(e) => updateForm({ deliveryFeeNote: e.target.value })} placeholder="Uses store delivery settings at checkout" className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
            </div>
            <div className="flex flex-wrap gap-5 font-bold text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.deliveryAvailable} onChange={(e) => updateForm({ deliveryAvailable: e.target.checked })} /> Delivery Available</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.storePickupAvailable} onChange={(e) => updateForm({ storePickupAvailable: e.target.checked })} /> Store Pickup Available</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.freeDeliveryEligible} onChange={(e) => updateForm({ freeDeliveryEligible: e.target.checked })} /> Free Delivery Eligible</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.isFragile} onChange={(e) => updateForm({ isFragile: e.target.checked })} /> Fragile Product</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.specialHandling} onChange={(e) => updateForm({ specialHandling: e.target.checked })} /> Special Handling</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.tempControlled} onChange={(e) => updateForm({ tempControlled: e.target.checked })} /> Temp-Controlled Shipping</label>
            </div>

            {role === 'wholesaler' && (
              <div className="p-4 rounded-2xl border border-indigo-200 bg-indigo-50/40 space-y-3">
                <h4 className="font-black text-slate-900">Wholesaler B2B Carton Packaging &amp; Retailer Eligibility</h4>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div><label className="font-bold block mb-1">Units Per Case</label><input type="number" min={1} value={form.unitsPerCase} onChange={(e) => updateForm({ unitsPerCase: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" /></div>
                  <div><label className="font-bold block mb-1">Cases Per Carton</label><input type="number" min={1} value={form.casesPerCarton} onChange={(e) => updateForm({ casesPerCarton: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" /></div>
                  <div><label className="font-bold block mb-1">Carton Dimensions</label><input value={form.cartonDimensions} onChange={(e) => updateForm({ cartonDimensions: e.target.value })} placeholder="40 x 30 x 25 cm" className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" /></div>
                  <div><label className="font-bold block mb-1">Min Dispatch Qty</label><input type="number" min={1} value={form.minDispatchQty} onChange={(e) => updateForm({ minDispatchQty: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300 bg-white" /></div>
                </div>
                <div className="flex flex-wrap gap-5 font-bold">
                  <label className="flex items-center gap-2"><input type="checkbox" checked={form.availableForRetailers} onChange={(e) => updateForm({ availableForRetailers: e.target.checked })} /> Available for Retailers</label>
                  <label className="flex items-center gap-2"><input type="checkbox" checked={form.creditPurchaseEligible} onChange={(e) => updateForm({ creditPurchaseEligible: e.target.checked })} /> B2B Supplier Credit Eligible</label>
                </div>
              </div>
            )}
          </div>
        )}

        {/* STEP 11: RETURNS, REPLACEMENT & WARRANTY */}
        {step === 10 && (
          <div className="space-y-4">
            <div className="flex flex-wrap gap-5 font-bold text-slate-700">
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.isReturnable} onChange={(e) => updateForm({ isReturnable: e.target.checked })} /> Returnable Product</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.replacementAvailable} onChange={(e) => updateForm({ replacementAvailable: e.target.checked })} /> Replacement Available</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.refundEligible} onChange={(e) => updateForm({ refundEligible: e.target.checked })} /> Refund Eligible</label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={form.warrantyAvailable} onChange={(e) => updateForm({ warrantyAvailable: e.target.checked })} /> Manufacturer Warranty Available</label>
            </div>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
              <div><label className="font-bold block mb-1">Return Window (Hours)</label><input type="number" min={0} value={form.returnWindowHours} onChange={(e) => updateForm({ returnWindowHours: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Replacement Window (Hours)</label><input type="number" min={0} value={form.replacementWindowHours} onChange={(e) => updateForm({ replacementWindowHours: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              <div><label className="font-bold block mb-1">Return Policy Display Summary</label><input value={form.returnPolicyText} onChange={(e) => updateForm({ returnPolicyText: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
              {form.warrantyAvailable && (
                <>
                  <div><label className="font-bold block mb-1">Warranty Duration</label><input value={form.warrantyDuration} onChange={(e) => updateForm({ warrantyDuration: e.target.value })} placeholder="e.g. 1 Year" className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
                  <div><label className="font-bold block mb-1">Warranty Provider</label><input value={form.warrantyProvider} onChange={(e) => updateForm({ warrantyProvider: e.target.value })} placeholder="Brand / Authorised Service Center" className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
                  <div><label className="font-bold block mb-1">Warranty Terms</label><input value={form.warrantyTerms} onChange={(e) => updateForm({ warrantyTerms: e.target.value })} className="w-full h-9 px-3 rounded-xl border border-slate-300" /></div>
                </>
              )}
              <div className="sm:col-span-2 lg:col-span-3">
                <label className="font-bold block mb-1">Refund Conditions &amp; Hygiene/Category Return Exceptions</label>
                <textarea rows={2} value={form.refundConditions} onChange={(e) => updateForm({ refundConditions: e.target.value })} className="w-full p-2.5 rounded-xl border border-slate-300" />
              </div>
            </div>
          </div>
        )}

        {/* STEP 12: LIVE CUSTOMER PREVIEW */}
        {step === 11 && (
          <ProductLivePreview
            form={form}
            sellerName={sellerName}
            sellerRole={role}
            categoryName={selectedCategory?.name}
            subcategoryName={selectedSubcategory?.name}
            isHindi={isHindi}
          />
        )}

        {/* STEP 13: SAVE & SUBMIT CHECKLIST */}
        {step === 12 && (
          <div className="space-y-4">
            <h4 className="text-sm font-black text-slate-900">
              {isHindi ? 'अंतिम प्रकाशन / अनुमोदन जांच सूची' : 'Pre-Submission Completeness & Validation Checklist'}
            </h4>
            {validationIssues.length === 0 ? (
              <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 flex items-center gap-2 font-bold">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                <span>
                  {isHindi
                    ? 'सभी अनिवार्य फ़ील्ड मान्य हैं! आप इस उत्पाद को ड्राफ्ट के रूप में सहेज सकते हैं या अनुमोदन / प्रकाशन के लिए सबमिट कर सकते हैं।'
                    : 'All required validation checks passed! Review summary below and confirm submission.'}
                </span>
              </div>
            ) : (
              <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 space-y-2">
                <div className="font-black text-rose-800">{isHindi ? 'नीचे दी गई त्रुटियाँ ठीक करें:' : 'Resolve these validation errors before submitting:'}</div>
                {validationIssues.map((iss, idx) => (
                  <div key={idx} className="flex items-center justify-between text-rose-700">
                    <span>• {iss.message}</span>
                    <Button size="sm" variant="outline" onClick={() => setStep(iss.step)}>
                      Fix Step {iss.step + 1}
                    </Button>
                  </div>
                ))}
              </div>
            )}

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 p-4 rounded-2xl bg-slate-50 border border-slate-200">
              <div><div className="text-[11px] text-slate-500">Product Title</div><div className="font-bold text-slate-900 truncate">{form.name || '—'}</div></div>
              <div><div className="text-[11px] text-slate-500">Category</div><div className="font-bold text-slate-900">{selectedCategory?.name || '—'}</div></div>
              <div><div className="text-[11px] text-slate-500">Price / MRP</div><div className="font-bold text-slate-900">₹{role === 'wholesaler' ? form.wholesaleRupees || '0' : form.sellingRupees || '0'} / MRP ₹{form.mrpRupees || '0'}</div></div>
              <div><div className="text-[11px] text-slate-500">Variants / Images</div><div className="font-bold text-slate-900">{form.variants.length} variants • {form.mediaSlots.length} images</div></div>
            </div>

            <div className="flex flex-wrap justify-end gap-2 pt-2">
              {role === 'wholesaler' && (
                <Button variant="outline" disabled={saving} onClick={() => void handleSave(false)}>
                  <Save className="w-3.5 h-3.5 mr-1" /> {t('common:productForm.controls.saveDraft')}
                </Button>
              )}
              <Button disabled={saving || validationIssues.length > 0} onClick={() => setConfirmOpen(true)}>
                <Send className="w-3.5 h-3.5 mr-1" />
                {role === 'wholesaler'
                  ? t('common:productForm.controls.submitApproval')
                  : t('common:productForm.controls.publishProduct')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {/* Wizard Footer Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-2xl p-3.5">
        <Button size="sm" variant="outline" disabled={step === 0} onClick={() => setStep((s) => Math.max(0, s - 1))}>
          <ArrowLeft className="w-3.5 h-3.5 mr-1" /> {t('common:productForm.controls.previousStep')}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {role === 'wholesaler' && (
            <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleSave(false)}>
              <Save className="w-3.5 h-3.5 mr-1" /> {t('common:productForm.controls.saveDraft')}
            </Button>
          )}
          {step < STEP_KEYS.length - 1 && (
            <>
              {editingProductId && (
                <Button size="sm" variant="outline" disabled={saving} onClick={() => void handleSave(false, true)}>
                  {t('common:productForm.controls.saveContinue')}
                </Button>
              )}
              <Button size="sm" onClick={() => setStep((s) => Math.min(STEP_KEYS.length - 1, s + 1))}>
                {t('common:productForm.controls.nextStep')} <ArrowRight className="w-3.5 h-3.5 ml-1" />
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Confirm Submission Modal */}
      {confirmOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4 bg-white">
            <h4 className="text-base font-black text-slate-900">{t('common:productForm.controls.confirmSubmit')}</h4>
            <p className="text-xs text-slate-600">
              {isHindi
                ? `क्या आप "${form.name}" (${form.variants.length} वेरिएंट, मूल्य ₹${role === 'wholesaler' ? form.wholesaleRupees : form.sellingRupees}) को सबमिट करना चाहते हैं?`
                : `Confirm submitting "${form.name}" (${form.variants.length} variant(s), price ₹${role === 'wholesaler' ? form.wholesaleRupees : form.sellingRupees})?`}
            </p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setConfirmOpen(false)}>
                {t('common:productForm.controls.cancel')}
              </Button>
              <Button size="sm" disabled={saving} onClick={() => void handleSave(true)}>
                {saving ? 'Saving...' : t('common:productForm.controls.confirmSubmit')}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/**
 * Converts AmazonProductFormState cleanly into the backend payload accepted by both
 * Retailer (`/api/retailer/catalogue/my-products` & `/api/shopkeeper/product-requests`)
 * and Wholesaler (`/api/wholesaler/products`).
 */
export function buildExpandedProductPayload(form: AmazonProductFormState, submitForApproval: boolean, role: 'shopkeeper' | 'wholesaler') {
  const toPaise = (v: string) => Math.max(0, Math.round(Number(v || 0) * 100));
  const mrpPaise = toPaise(form.mrpRupees);
  const sellingPricePaise = toPaise(form.sellingRupees || form.wholesaleRupees);
  const wholesalePricePaise = toPaise(form.wholesaleRupees || form.sellingRupees);

  const orderedMedia = [...form.mediaSlots].sort((a, b) => (a.isPrimary ? -1 : b.isPrimary ? 1 : (a.sortOrder ?? 0) - (b.sortOrder ?? 0)));
  const imageUrls = orderedMedia.map((m) => m.url).filter(Boolean);

  return {
    masterProductId: form.masterProductId || undefined,
    name: form.name.trim(),
    nameHi: form.nameHi.trim() || undefined,
    sku: form.sku.trim() || undefined,
    barcode: form.barcode.trim() || undefined,
    categoryId: form.categoryId,
    subcategoryId: form.subcategoryId || undefined,
    brandId: form.brandId || undefined,
    brand: form.brand.trim(),
    description: form.description.trim() || form.shortDescription.trim() || form.name.trim(),
    descriptionOverride: form.description.trim() || undefined,
    images: imageUrls,
    primaryImageIndex: 0,
    mediaSlots: orderedMedia,
    unit: form.unit || 'pack',
    packagingId: form.packagingId || undefined,
    packagingType: form.packagingType || 'Pouch',
    packSize: form.packSize.trim() || '1 Pack',
    cartonQuantity: Math.max(1, Number(form.unitsPerCase || 1)),
    packagingDescription: form.packagingDescription.trim() || undefined,
    hsnCode: form.hsnCode.trim() || undefined,
    gstCategoryCode: form.gstCategoryCode || 'GST_5',
    gstBps: Number(form.gstBps || 500),
    taxClass: `GST ${(Number(form.gstBps || 500) / 100).toFixed(0)}%`,
    mrpPaise,
    sellingPricePaise,
    wholesalePricePaise,
    ...(form.bulkRupees ? { bulkPricePaise: toPaise(form.bulkRupees) } : {}),
    costPricePaise: form.costRupees ? toPaise(form.costRupees) : undefined,
    netQuantityValue: form.netQuantityValue ? Number(form.netQuantityValue) : undefined,
    netQuantityUnit: form.netQuantityUnit || form.unit,
    taxInclusive: form.taxInclusive,
    additionalChargesPaise: toPaise(form.additionalChargesRupees),
    gstApplicable: form.gstApplicable,
    invoiceDescription: form.invoiceDescription.trim() || undefined,
    moq: Math.max(1, Number(form.moq || 1)),
    maxOrderQty: form.unlimitedMaxOrder ? null : form.maxOrderQty ? Number(form.maxOrderQty) : null,
    initialStock: Math.max(0, Number(form.initialStock || 0)),
    totalStock: Math.max(0, Number(form.initialStock || 0)),
    lowStockThreshold: Math.max(0, Number(form.lowStockThreshold || 10)),
    warehouseId: form.warehouseId || undefined,
    isAvailableForOrder: form.isAvailableForOrder,
    isFeatured: form.isFeatured,
    hasExpiry: form.hasExpiry,
    manufacturingDate: form.hasExpiry && form.manufacturingDate ? form.manufacturingDate : undefined,
    packagingDate: form.packagingDate || undefined,
    expiryDate: form.hasExpiry && form.expiryDate ? form.expiryDate : undefined,
    useByDate: form.useByDate || undefined,
    bestBeforeText: form.bestBeforeText.trim() || undefined,
    shelfLife: form.shelfLife.trim() || undefined,
    shelfLifeDays: form.shelfLifeDays ? Number(form.shelfLifeDays) : undefined,
    batchNo: form.batchNo.trim() || undefined,
    storageTemperature: form.storageTemperature.trim() || undefined,
    storageConditions: form.storageConditions.trim() || undefined,
    modelNumber: form.modelNumber.trim() || undefined,
    productClassification: form.productClassification || undefined,
    childCategory: form.childCategory.trim() || undefined,
    manufacturerName: form.manufacturerName.trim() || undefined,
    manufacturerAddress: form.manufacturerAddress.trim() || undefined,
    countryOfOrigin: form.countryOfOrigin.trim() || 'India',
    importerName: form.importerName.trim() || undefined,
    packerName: form.packerName.trim() || undefined,
    collectionSeries: form.collectionSeries.trim() || undefined,
    tags: form.tagsText.split(',').map((s) => s.trim()).filter(Boolean),
    searchKeywords: form.searchKeywordsText.split(',').map((s) => s.trim()).filter(Boolean),
    shortDescription: form.shortDescription.trim() || undefined,
    shortDescriptionHi: form.shortDescriptionHi.trim() || undefined,
    overview: form.overview.trim() || undefined,
    aboutThisProduct: form.aboutThisProduct.trim() || undefined,
    highlights: form.highlights.map((s) => s.trim()).filter(Boolean),
    keyFeatures: form.keyFeatures.map((s) => s.trim()).filter(Boolean),
    benefits: form.benefits.map((s) => s.trim()).filter(Boolean),
    uniqueSellingPoints: form.uniqueSellingPoints.map((s) => s.trim()).filter(Boolean),
    recommendedUsage: form.recommendedUsage.trim() || undefined,
    usageInstructions: form.usageInstructions.trim() || undefined,
    careInstructions: form.careInstructions.trim() || undefined,
    storageInstructions: form.storageInstructions.trim() || undefined,
    safetyPrecautions: form.safetyPrecautions.trim() || undefined,
    warnings: form.warnings.trim() || undefined,
    targetAudience: form.targetAudience.trim() || undefined,
    suitableAgeGroup: form.suitableAgeGroup.trim() || undefined,
    genderSuitability: form.genderSuitability.trim() || undefined,
    specialFeatures: form.specialFeaturesText.split(',').map((s) => s.trim()).filter(Boolean),
    additionalInformation: form.additionalInformation.trim() || undefined,
    attributes: form.attributes,
    specifications: form.specifications,
    ingredients: form.ingredients.filter((i) => i.name.trim()),
    allergenInfo: form.allergenInfo.trim() || undefined,
    materialComposition: form.materialComposition.trim() || undefined,
    chemicalComposition: form.chemicalComposition.trim() || undefined,
    additives: form.additives.trim() || undefined,
    preservatives: form.preservatives.trim() || undefined,
    fragranceNotes: form.fragranceNotes.trim() || undefined,
    dietaryInfo: form.dietaryInfo.trim() || undefined,
    videoUrl: form.videoUrl.trim() || '',
    instructionVideoUrl: form.instructionVideoUrl.trim() || '',
    complianceDocs: form.complianceDocs,
    fssaiLicenseNo: form.fssaiLicenseNo.trim() || undefined,
    certifications: form.certificationsText.split(',').map((s) => s.trim()).filter(Boolean),
    legalMetrologyDetails: form.legalMetrologyDetails.trim() || undefined,
    shippingDetails: {
      weightGrams: form.weightGrams ? Number(form.weightGrams) : undefined,
      lengthCm: form.lengthCm ? Number(form.lengthCm) : undefined,
      widthCm: form.widthCm ? Number(form.widthCm) : undefined,
      heightCm: form.heightCm ? Number(form.heightCm) : undefined,
      numberOfPackages: form.numberOfPackages ? Number(form.numberOfPackages) : 1,
      isFragile: form.isFragile,
      specialHandling: form.specialHandling,
      tempControlled: form.tempControlled,
      processingTimeHours: form.processingTimeHours ? Number(form.processingTimeHours) : 24,
      deliveryAvailable: form.deliveryAvailable,
      storePickupAvailable: form.storePickupAvailable,
      freeDeliveryEligible: form.freeDeliveryEligible,
      deliveryRadiusKm: form.deliveryRadiusKm ? Number(form.deliveryRadiusKm) : undefined,
      serviceablePincodes: form.serviceablePincodesText.split(',').map((s) => s.trim()).filter((s) => /^\d{6}$/.test(s)),
      deliveryAreas: form.deliveryAreasText.split(',').map((s) => s.trim()).filter(Boolean),
      deliveryFeeNote: form.deliveryFeeNote.trim() || undefined,
    },
    policyDetails: {
      isReturnable: form.isReturnable,
      returnWindowHours: Number(form.returnWindowHours || 48),
      replacementAvailable: form.replacementAvailable,
      replacementWindowHours: Number(form.replacementWindowHours || 48),
      refundEligible: form.refundEligible,
      refundConditions: form.refundConditions.trim() || undefined,
      warrantyAvailable: form.warrantyAvailable,
      warrantyDuration: form.warrantyDuration.trim() || undefined,
      warrantyProvider: form.warrantyProvider.trim() || undefined,
      warrantyTerms: form.warrantyTerms.trim() || undefined,
      returnRestrictions: form.returnRestrictions.trim() || undefined,
    },
    returnPolicy: form.returnPolicyText.trim() || undefined,
    storeDiscount:
      role === 'shopkeeper' && form.promoDiscountEnabled
        ? {
            isActive: true,
            name: form.promoDiscountName.trim() || `${form.promoDiscountValue}${form.promoDiscountType === 'percentage' ? '%' : '₹'} Offer`,
            discountType: form.promoDiscountType,
            value:
              form.promoDiscountType === 'percentage'
                ? Number(form.promoDiscountValue || 0)
                : toPaise(form.promoDiscountValue),
            minPurchaseQty: Math.max(1, Number(form.promoMinQty || 1)),
            ...(form.promoMaxDiscountRupees ? { maxDiscountPaise: toPaise(form.promoMaxDiscountRupees) } : {}),
            ...(form.promoStartsAt ? { startsAt: form.promoStartsAt } : {}),
            ...(form.promoEndsAt ? { endsAt: form.promoEndsAt } : {}),
          }
        : undefined,
    variants: form.variants.map((v) => ({
      variantId: v.variantId,
      masterVariantId: v.masterVariantId || undefined,
      label: v.label.trim(),
      sku: v.sku.trim().toUpperCase(),
      barcode: v.barcode.trim() || undefined,
      unit: v.unit || form.unit || 'pack',
      packSize: v.packSize.trim() || '1 Pack',
      packagingType: v.packagingType.trim() || form.packagingType,
      colour: v.colour.trim() || undefined,
      size: v.size.trim() || undefined,
      dimensions: v.dimensions.trim() || undefined,
      weight: v.weight.trim() || undefined,
      netQuantity: v.netQuantity.trim() || undefined,
      packQty: v.packQty ? Number(v.packQty) : undefined,
      mrpPaise: toPaise(v.mrpRupees || form.mrpRupees),
      sellingPricePaise: toPaise(v.sellingRupees || v.wholesaleRupees || form.sellingRupees),
      wholesalePricePaise: toPaise(v.wholesaleRupees || v.sellingRupees || form.wholesaleRupees),
      stockQty: Math.max(0, Number(v.stockQty || 0)),
      moq: Math.max(1, Number(v.moq || 1)),
      maxOrderQty: v.maxOrderQty ? Number(v.maxOrderQty) : null,
      imageUrl: v.imageUrl || undefined,
      additionalImages: v.additionalImages || [],
      deliveryEligible: v.deliveryEligible,
      returnEligible: v.returnEligible,
      isAvailableForOrder: v.isAvailableForOrder,
      status: v.status,
    })),
    ...(role === 'wholesaler'
      ? {
          b2bDetails: {
            unitsPerCase: Math.max(1, Number(form.unitsPerCase || 1)),
            casesPerCarton: Math.max(1, Number(form.casesPerCarton || 1)),
            ...(form.casePriceRupees ? { casePricePaise: toPaise(form.casePriceRupees) } : {}),
            ...(form.cartonPriceRupees ? { cartonPricePaise: toPaise(form.cartonPriceRupees) } : {}),
            cartonDimensions: form.cartonDimensions.trim() || undefined,
            cartonWeightKg: form.cartonWeightKg ? Number(form.cartonWeightKg) : undefined,
            minDispatchQty: Math.max(1, Number(form.minDispatchQty || 1)),
            warehouseLocation: form.warehouseLocation.trim() || undefined,
            availableForRetailers: form.availableForRetailers,
            creditPurchaseEligible: form.creditPurchaseEligible,
            retailerVisibility: form.retailerVisibility,
          },
          slabs: form.slabs
            .filter((s) => Number(s.priceRupees) > 0)
            .map((s) => ({
              minQty: Math.max(1, Number(s.minQty || 1)),
              ...(s.maxQty ? { maxQty: Number(s.maxQty) } : {}),
              pricePaise: toPaise(s.priceRupees),
            })),
        }
      : {}),
    submitForApproval,
    status: submitForApproval ? 'pending_approval' : 'draft',
  };
}
