import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Barcode,
  Boxes,
  Clock,
  Edit3,
  FileSpreadsheet,
  History,
  ImagePlus,
  Layers,
  Package,
  Plus,
  RefreshCcw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export type ProductSubmenuMode =
  | 'products_all'
  | 'products_add'
  | 'products_pending'
  | 'products_approved'
  | 'products_rejected'
  | 'products_draft'
  | 'products_active'
  | 'products_inactive'
  | 'products_out_of_stock'
  | 'products_variants'
  | 'products_history'
  | 'products_settings';

interface TaxCategoryOption {
  code: string;
  label: string;
  ratePct: number;
  gstBps: number;
}

interface ProductVariantRow {
  variantId?: string;
  label: string;
  sku: string;
  barcode?: string;
  unit: string;
  packSize: string;
  packagingType?: string;
  mrpPaise: number;
  wholesalePricePaise: number;
  moq: number;
  maxOrderQty?: number | null;
  stockQty: number;
  batchNo?: string;
  manufacturingDate?: string;
  expiryDate?: string;
  status?: 'active' | 'inactive' | 'out_of_stock';
}

interface WholesalerProductItem {
  _id: string;
  masterProductId?: { _id: string; name: string; sku: string; barcode?: string; status?: string } | null;
  name: string;
  nameI18n?: { en?: string; hi?: string };
  sku: string;
  barcode?: string;
  categoryId?: { _id: string; name: string; nameI18n?: { hi?: string } };
  subcategoryId?: { _id: string; name: string; nameI18n?: { hi?: string } };
  subcategory?: string;
  brandId?: string;
  brand: string;
  description: string;
  images: string[];
  unit: string;
  packagingId?: string;
  packagingType?: string;
  packSize: string;
  cartonQuantity?: number;
  packagingDescription?: string;
  hsnCode?: string;
  taxClass?: string;
  gstCategoryCode?: string;
  gstBps: number;
  mrpPaise: number;
  wholesalePricePaise?: number;
  bulkPricePaise?: number;
  sellingPricePaise: number;
  moq: number;
  maxOrderQty?: number | null;
  availableStock: number;
  totalStock: number;
  reservedStock: number;
  lowStockThreshold: number;
  hasExpiry?: boolean;
  manufacturingDate?: string;
  expiryDate?: string;
  shelfLifeDays?: number;
  batchNo?: string;
  expiryTrackingStatus?: 'none' | 'active' | 'near_expiry' | 'expired';
  status?: string;
  effectiveStatus?: string;
  approvalStatus?: string;
  rejectionReason?: string;
  submittedAt?: string;
  reviewedAt?: string;
  approvalRequestId?: { requestNumber?: string; status?: string; rejectionReason?: string; reviewedAt?: string } | null;
  variants?: ProductVariantRow[];
  isActive: boolean;
  updatedAt?: string;
}

const MODE_STATUS_FILTER: Partial<Record<ProductSubmenuMode, string>> = {
  products_all: 'all',
  products_pending: 'pending_approval',
  products_approved: 'approved',
  products_rejected: 'rejected',
  products_draft: 'draft',
  products_active: 'active',
  products_inactive: 'inactive',
  products_out_of_stock: 'out_of_stock',
};

const EMPTY_FORM = {
  masterProductId: '',
  name: '',
  nameHi: '',
  sku: '',
  barcode: '',
  categoryId: '',
  subcategoryId: '',
  brandId: '',
  brand: '',
  description: '',
  unit: '',
  packagingId: '',
  packagingType: '',
  packSize: '',
  cartonQuantity: '1',
  packagingDescription: '',
  hsnCode: '',
  gstCategoryCode: '',
  mrpRupees: '',
  wholesaleRupees: '',
  bulkRupees: '',
  moq: '1',
  maxOrderQty: '',
  unlimitedMaxOrder: false,
  initialStock: '0',
  lowStockThreshold: '20',
  warehouseId: '',
  hasExpiry: false,
  manufacturingDate: '',
  expiryDate: '',
  shelfLifeDays: '',
  batchNo: '',
};

export function WholesalerProductManagementModule({
  mode,
  initialSearch,
  onNavigateTab,
  notify,
}: {
  mode: ProductSubmenuMode;
  initialSearch?: string;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();

  const [viewMode, setViewMode] = useState<ProductSubmenuMode>(mode);
  useEffect(() => {
    setViewMode(mode);
    if (mode !== 'products_add') setEditingProductId(null);
  }, [mode]);

  const [editingProductId, setEditingProductId] = useState<string | null>(null);
  const [search, setSearch] = useState(initialSearch || '');
  useEffect(() => {
    if (initialSearch !== undefined) setSearch(initialSearch);
  }, [initialSearch]);

  // List filters
  const [catFilter, setCatFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('updated_desc');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Form & Image upload states
  const [form, setForm] = useState(EMPTY_FORM);
  const [images, setImages] = useState<string[]>([]);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [masterSearch, setMasterSearch] = useState('');
  const [brandSearch, setBrandSearch] = useState('');
  const [catSearch, setCatSearch] = useState('');
  const [brandRequestOpen, setBrandRequestOpen] = useState(false);
  const [newBrandReqName, setNewBrandReqName] = useState('');
  const [newBrandReqMfg, setNewBrandReqMfg] = useState('');
  const [formError, setFormError] = useState('');
  const [savingProduct, setSavingProduct] = useState(false);

  // History modal
  const [historyProductId, setHistoryProductId] = useState<string | null>(null);

  // Variants manager state
  const [variantParentId, setVariantParentId] = useState<string>('');
  const [variantForm, setVariantForm] = useState({
    label: '',
    sku: '',
    barcode: '',
    unit: 'pack',
    packSize: '',
    packagingType: '',
    mrpRupees: '',
    wholesaleRupees: '',
    moq: '1',
    maxOrderQty: '',
    stockQty: '50',
    batchNo: '',
    expiryDate: '',
  });
  const [savingVariant, setSavingVariant] = useState(false);

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<{
    skuPrefix: string;
    autoGenerateSku: boolean;
    defaultLowStockThreshold: number;
    nearExpiryAlertDays: number;
    blockExpiredStockSale: boolean;
    requireReapprovalOnMajorEdit: boolean;
    maxImagesPerProduct: number;
    maxImageSizeMb: number;
    defaultDispatchHours: number;
  } | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['ws-products'] });
    void qc.invalidateQueries({ queryKey: ['ws-erp-products'] });
    void qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['ws-notifications'] });
  };

  // Load dynamic central options
  const { data: taxOptions } = useQuery({
    queryKey: ['ws-products', 'taxonomy-options'],
    queryFn: async () => (await api.get('/wholesaler/products/taxonomy-options')).data.data,
  });

  const categories: Array<{ _id: string; name: string; nameI18n?: { hi?: string } }> = taxOptions?.categories || [];
  const allSubcategories: Array<{ _id: string; name: string; parentCategoryId?: string }> = taxOptions?.subcategories || [];
  const brands: Array<{ _id: string; name: string; verificationStatus?: string }> = taxOptions?.brands || [];
  const units: Array<{ _id: string; code: string; name: string; symbol?: string; unitType?: string }> = taxOptions?.units || [];
  const packagingTypes: Array<{ _id: string; name: string; material?: string; unitsPerPack?: number }> = taxOptions?.packagingTypes || [];
  const gstCategories: TaxCategoryOption[] = taxOptions?.gstCategories || [];
  const warehouses: Array<{ _id: string; name: string; code: string; isPrimary?: boolean }> = taxOptions?.warehouses || [];
  const prodSettings = taxOptions?.productSettings;

  // Set sensible defaults when taxonomy loads on blank form
  useEffect(() => {
    if (!taxOptions || editingProductId) return;
    setForm((prev) => ({
      ...prev,
      gstCategoryCode: prev.gstCategoryCode || gstCategories[1]?.code || gstCategories[0]?.code || '',
      unit: prev.unit || (units[0]?.code ? units[0].code.toLowerCase() : ''),
      packagingId: prev.packagingId || packagingTypes[0]?._id || '',
      packagingType: prev.packagingType || packagingTypes[0]?.name || '',
      warehouseId: prev.warehouseId || warehouses[0]?._id || '',
      lowStockThreshold: prev.lowStockThreshold || String(prodSettings?.defaultLowStockThreshold || 20),
    }));
  }, [taxOptions, editingProductId]);

  const filteredSubcategories = useMemo(
    () => allSubcategories.filter((s) => !form.categoryId || String(s.parentCategoryId || '') === String(form.categoryId)),
    [allSubcategories, form.categoryId]
  );

  const visibleCategories = useMemo(() => {
    const q = catSearch.trim().toLowerCase();
    if (!q) return categories;
    return categories.filter((c) => c.name.toLowerCase().includes(q));
  }, [categories, catSearch]);

  const visibleBrands = useMemo(() => {
    const q = brandSearch.trim().toLowerCase();
    if (!q) return brands;
    return brands.filter((b) => b.name.toLowerCase().includes(q));
  }, [brands, brandSearch]);

  // Master Product search
  const { data: masterResults = [], isFetching: masterFetching } = useQuery({
    queryKey: ['ws-products', 'master-catalogue', masterSearch],
    queryFn: async () =>
      (await api.get(`/wholesalers/erp/master-catalogue?search=${encodeURIComponent(masterSearch)}`)).data.data,
    enabled: viewMode === 'products_add' || mode === 'products_add',
  });

  // Product listing query
  const activeStatusParam = MODE_STATUS_FILTER[viewMode] || 'all';
  const listQs = new URLSearchParams({
    status: activeStatusParam,
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(catFilter ? { categoryId: catFilter } : {}),
    ...(brandFilter ? { brand: brandFilter } : {}),
    ...(stockFilter ? { stockFilter } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    sort: sortBy,
    page: String(page),
    limit: '25',
  }).toString();

  const { data: listRes, isLoading: listLoading, isError: listErr, error: listErrObj, refetch } = useQuery({
    queryKey: ['ws-products', 'list', listQs],
    queryFn: async () => (await api.get(`/wholesaler/products?${listQs}`)).data.data,
    refetchOnWindowFocus: true,
  });

  const products: WholesalerProductItem[] = listRes?.items || [];
  const pagination = listRes?.pagination || { page: 1, pages: 1, total: 0 };
  const counts = listRes?.counts || {};

  // Single product history query
  const { data: singleHistoryRes, isLoading: singleHistLoading } = useQuery({
    queryKey: ['ws-products', 'single-history', historyProductId],
    queryFn: async () => (await api.get(`/wholesaler/products/${historyProductId}/history`)).data.data,
    enabled: Boolean(historyProductId),
  });

  // Global product history query
  const { data: globalHistoryRes, isLoading: globalHistLoading } = useQuery({
    queryKey: ['ws-products', 'global-history'],
    queryFn: async () => (await api.get('/wholesaler/products/history')).data.data,
    enabled: viewMode === 'products_history',
  });

  // Variants query
  const { data: variantsOverview } = useQuery({
    queryKey: ['ws-products', 'variants-all'],
    queryFn: async () => (await api.get('/wholesaler/products/variants/all')).data.data,
    enabled: viewMode === 'products_variants',
  });

  const selectedVariantParent = useMemo(
    () => products.find((p) => p._id === variantParentId) || products[0] || null,
    [products, variantParentId]
  );

  // Handlers
  const handleSelectMasterProduct = (mp: {
    _id: string;
    name: string;
    nameI18n?: { hi?: string };
    sku: string;
    barcode?: string;
    description?: string;
    categoryId?: { _id: string } | string;
    subcategoryId?: string;
    brandId?: string;
    brand: string;
    unit: string;
    packSize: string;
    packagingType?: string;
    hsnCode?: string;
    gstBps?: number;
    suggestedMrpPaise?: number;
    moq?: number;
    maxOrderQty?: number;
    images?: string[];
  }) => {
    const catIdStr = typeof mp.categoryId === 'string' ? mp.categoryId : mp.categoryId?._id || '';
    const gstMatch = gstCategories.find((g) => g.gstBps === (mp.gstBps ?? 500)) || gstCategories[1] || gstCategories[0];
    const pkgMatch = packagingTypes.find((pk) => pk.name.toLowerCase() === (mp.packagingType || '').toLowerCase());
    setForm((prev) => ({
      ...prev,
      masterProductId: mp._id,
      name: mp.name,
      nameHi: mp.nameI18n?.hi || '',
      sku: prev.sku || `${mp.sku}-${Math.floor(100 + Math.random() * 899)}`,
      barcode: mp.barcode || '',
      categoryId: catIdStr,
      subcategoryId: mp.subcategoryId || '',
      brand: mp.brand,
      brandId: mp.brandId || '',
      description: mp.description || `${mp.brand} ${mp.name} (${mp.packSize}) wholesale supply pack`,
      unit: mp.unit || prev.unit,
      packagingId: pkgMatch?._id || prev.packagingId,
      packagingType: pkgMatch?.name || mp.packagingType || prev.packagingType,
      packSize: mp.packSize || '1 Unit',
      hsnCode: mp.hsnCode || '',
      gstCategoryCode: gstMatch?.code || prev.gstCategoryCode,
      mrpRupees: mp.suggestedMrpPaise ? (mp.suggestedMrpPaise / 100).toFixed(2) : prev.mrpRupees,
      wholesaleRupees: mp.suggestedMrpPaise ? ((mp.suggestedMrpPaise * 0.85) / 100).toFixed(2) : prev.wholesaleRupees,
      moq: String(mp.moq || 1),
      maxOrderQty: mp.maxOrderQty ? String(mp.maxOrderQty) : '',
    }));
    if (mp.images?.length) setImages(mp.images.filter((u) => /^(\/uploads\/|\/images\/|https?:\/\/)/i.test(u)));
    notify(isHindi ? `मास्टर उत्पाद "${mp.name}" लिंक किया गया।` : `Linked Master Catalogue product "${mp.name}".`);
  };

  const handleUploadImage = async (file: File, replaceIndex?: number) => {
    const maxMb = prodSettings?.maxImageSizeMb || 5;
    if (file.size > maxMb * 1024 * 1024) {
      setFormError(isHindi ? `फ़ाइल का आकार ${maxMb}MB से कम होना चाहिए।` : `Image exceeds configured limit of ${maxMb}MB.`);
      return;
    }
    setFormError('');
    setUploadProgress(5);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', 'kiranasetu/products');
      const res = await api.post('/uploads/image', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
        onUploadProgress: (ev) => {
          if (ev.total) setUploadProgress(Math.round((ev.loaded * 100) / ev.total));
        },
      });
      const url = res.data?.data?.url as string;
      if (url) {
        setImages((prev) => {
          if (typeof replaceIndex === 'number') {
            return prev.map((item, idx) => (idx === replaceIndex ? url : item));
          }
          return [...prev, url];
        });
      }
    } catch (err) {
      setFormError(getApiError(err, 'Image upload failed'));
    } finally {
      setUploadProgress(null);
    }
  };

  const startEditProduct = (p: WholesalerProductItem) => {
    setEditingProductId(p._id);
    const gstMatch = gstCategories.find((g) => g.code === p.gstCategoryCode || g.gstBps === p.gstBps) || gstCategories[0];
    setForm({
      masterProductId: p.masterProductId?._id || '',
      name: p.name,
      nameHi: p.nameI18n?.hi || '',
      sku: p.sku,
      barcode: p.barcode || '',
      categoryId: p.categoryId?._id || '',
      subcategoryId: p.subcategoryId?._id || '',
      brandId: p.brandId || '',
      brand: p.brand,
      description: p.description || '',
      unit: p.unit,
      packagingId: p.packagingId || '',
      packagingType: p.packagingType || '',
      packSize: p.packSize,
      cartonQuantity: String(p.cartonQuantity || 1),
      packagingDescription: p.packagingDescription || '',
      hsnCode: p.hsnCode || '',
      gstCategoryCode: gstMatch?.code || '',
      mrpRupees: (p.mrpPaise / 100).toFixed(2),
      wholesaleRupees: ((p.wholesalePricePaise ?? p.sellingPricePaise) / 100).toFixed(2),
      bulkRupees: p.bulkPricePaise ? (p.bulkPricePaise / 100).toFixed(2) : '',
      moq: String(p.moq || 1),
      maxOrderQty: p.maxOrderQty ? String(p.maxOrderQty) : '',
      unlimitedMaxOrder: !p.maxOrderQty,
      initialStock: String(p.totalStock ?? 0),
      lowStockThreshold: String(p.lowStockThreshold ?? 20),
      warehouseId: '',
      hasExpiry: Boolean(p.hasExpiry || p.expiryDate),
      manufacturingDate: p.manufacturingDate ? String(p.manufacturingDate).slice(0, 10) : '',
      expiryDate: p.expiryDate ? String(p.expiryDate).slice(0, 10) : '',
      shelfLifeDays: p.shelfLifeDays ? String(p.shelfLifeDays) : '',
      batchNo: p.batchNo || '',
    });
    setImages(p.images || []);
    setViewMode('products_add');
  };

  const handleSaveProduct = async (submitForApproval: boolean) => {
    setFormError('');
    if (!form.name.trim() || form.name.trim().length < 2) {
      setFormError(isHindi ? 'उत्पाद का नाम (कम से कम 2 अक्षर) आवश्यक है।' : 'Valid Product Name (min 2 chars) is required.');
      return;
    }
    if (!form.categoryId || !form.brand || !form.unit || !form.packagingType || !form.gstCategoryCode) {
      setFormError(
        isHindi
          ? 'कृपया श्रेणी, ब्रांड, इकाई, पैकेजिंग और GST श्रेणी चुनें।'
          : 'Select Category, Brand, Unit, Packaging Type, and GST Category.'
      );
      return;
    }
    const mrpPaise = toPaiseInput(Number(form.mrpRupees || 0));
    const wholesalePaise = form.wholesaleRupees ? toPaiseInput(Number(form.wholesaleRupees)) : mrpPaise;
    if (!mrpPaise || mrpPaise <= 0) {
      setFormError(isHindi ? 'सही MRP दर्ज करें।' : 'Enter a valid positive MRP amount.');
      return;
    }
    if (wholesalePaise > mrpPaise) {
      setFormError(isHindi ? 'थोक मूल्य MRP से अधिक नहीं हो सकता।' : 'Wholesale price cannot exceed MRP.');
      return;
    }
    const moq = Math.max(1, Number(form.moq || 1));
    const maxOrderQty = form.unlimitedMaxOrder ? null : form.maxOrderQty ? Number(form.maxOrderQty) : null;
    if (typeof maxOrderQty === 'number' && maxOrderQty < moq) {
      setFormError(isHindi ? 'अधिकतम ऑर्डर मात्रा MOQ से कम नहीं हो सकती।' : 'Maximum Order Quantity cannot be lower than MOQ.');
      return;
    }

    setSavingProduct(true);
    try {
      const payload = {
        masterProductId: form.masterProductId || undefined,
        name: form.name.trim(),
        nameHi: form.nameHi.trim() || undefined,
        sku: form.sku.trim() || undefined,
        barcode: form.barcode.trim() || undefined,
        categoryId: form.categoryId,
        subcategoryId: form.subcategoryId || undefined,
        brandId: form.brandId || undefined,
        brand: form.brand,
        description: form.description.trim(),
        images,
        primaryImageIndex: 0,
        unit: form.unit,
        packagingId: form.packagingId || undefined,
        packagingType: form.packagingType,
        packSize: form.packSize.trim() || '1 Unit',
        cartonQuantity: Math.max(1, Number(form.cartonQuantity || 1)),
        packagingDescription: form.packagingDescription.trim() || undefined,
        hsnCode: form.hsnCode.trim() || undefined,
        gstCategoryCode: form.gstCategoryCode,
        mrpPaise,
        wholesalePricePaise: wholesalePaise,
        ...(form.bulkRupees ? { bulkPricePaise: toPaiseInput(Number(form.bulkRupees)) } : {}),
        moq,
        maxOrderQty,
        ...(editingProductId
          ? {
              totalStock: Math.max(0, Number(form.initialStock || 0)),
              lowStockThreshold: Math.max(0, Number(form.lowStockThreshold || 20)),
            }
          : {
              initialStock: Math.max(0, Number(form.initialStock || 0)),
              lowStockThreshold: Math.max(0, Number(form.lowStockThreshold || 20)),
            }),
        warehouseId: form.warehouseId || undefined,
        hasExpiry: form.hasExpiry,
        manufacturingDate: form.hasExpiry && form.manufacturingDate ? form.manufacturingDate : undefined,
        expiryDate: form.hasExpiry && form.expiryDate ? form.expiryDate : undefined,
        shelfLifeDays: form.hasExpiry && form.shelfLifeDays ? Number(form.shelfLifeDays) : undefined,
        batchNo: form.batchNo.trim() || undefined,
        submitForApproval,
        status: submitForApproval ? 'pending_approval' : 'draft',
      };

      if (editingProductId) {
        const upd = await api.put(`/wholesaler/products/${editingProductId}`, payload);
        if (submitForApproval && upd.data?.data?.product?.approvalStatus !== 'approved') {
          await api.post(`/wholesaler/products/${editingProductId}/submit`, {});
        }
        notify(isHindi ? 'उत्पाद सफलतापूर्वक अपडेट किया गया।' : upd.data?.message || 'Product updated cleanly.');
      } else {
        await api.post('/wholesaler/products', payload);
        notify(
          submitForApproval
            ? isHindi
              ? 'उत्पाद एडमिन अनुमोदन के लिए सबमिट किया गया।'
              : 'Product submitted for Admin approval.'
            : isHindi
            ? 'उत्पाद ड्राफ्ट के रूप में सहेजा गया।'
            : 'Product saved as Draft.'
        );
      }
      setEditingProductId(null);
      setForm(EMPTY_FORM);
      setImages([]);
      invalidateAll();
      setViewMode('products_all');
      onNavigateTab('products_all');
    } catch (err) {
      setFormError(getApiError(err, 'Failed to save product'));
    } finally {
      setSavingProduct(false);
    }
  };

  const handleBrandRequest = async () => {
    if (!newBrandReqName.trim()) return;
    try {
      await api.post('/wholesaler/products/brand-request', {
        name: newBrandReqName.trim(),
        manufacturerName: newBrandReqMfg.trim() || undefined,
        categoryIds: form.categoryId ? [form.categoryId] : [],
      });
      setBrandRequestOpen(false);
      setNewBrandReqName('');
      setNewBrandReqMfg('');
      invalidateAll();
      notify(isHindi ? 'ब्रांड अनुरोध एडमिन समीक्षा हेतु भेजा गया।' : 'Brand request submitted for Admin review.');
    } catch (err) {
      setFormError(getApiError(err));
    }
  };

  const handleSubmitForApproval = async (id: string) => {
    try {
      await api.post(`/wholesaler/products/${id}/submit`, {});
      invalidateAll();
      notify(isHindi ? 'उत्पाद एडमिन अनुमोदन के लिए सबमिट किया गया।' : 'Submitted for Admin approval.');
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleToggleActive = async (p: WholesalerProductItem, nextStatus: 'active' | 'inactive') => {
    try {
      await api.patch(`/wholesaler/products/${p._id}/status`, { status: nextStatus });
      invalidateAll();
      notify(isHindi ? `स्थिति "${nextStatus}" पर अपडेट की गई।` : `Product marked ${nextStatus}.`);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleDeleteDraft = async (id: string) => {
    if (!window.confirm(isHindi ? 'क्या आप इस ड्राफ्ट उत्पाद को हटाना चाहते हैं?' : 'Delete this unreferenced product draft?')) return;
    try {
      await api.delete(`/wholesaler/products/${id}`);
      invalidateAll();
      notify(isHindi ? 'ड्राफ्ट हटाया गया।' : 'Product removed.');
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleBulkStatus = async (isActive: boolean) => {
    if (!selectedIds.length) return;
    try {
      const res = await api.post('/wholesalers/erp/products/bulk-update', {
        updates: selectedIds.map((productId) => ({ productId, isActive })),
      });
      setSelectedIds([]);
      invalidateAll();
      notify(`${res.data?.data?.successCount || 0} products updated.`);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleAddVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedVariantParent) return;
    setSavingVariant(true);
    try {
      await api.post(`/wholesaler/products/${selectedVariantParent._id}/variants`, {
        label: variantForm.label.trim(),
        sku: variantForm.sku.trim().toUpperCase(),
        barcode: variantForm.barcode.trim() || undefined,
        unit: variantForm.unit,
        packSize: variantForm.packSize.trim(),
        packagingType: variantForm.packagingType || selectedVariantParent.packagingType,
        mrpPaise: toPaiseInput(Number(variantForm.mrpRupees || 0)),
        wholesalePricePaise: toPaiseInput(Number(variantForm.wholesaleRupees || variantForm.mrpRupees || 0)),
        moq: Math.max(1, Number(variantForm.moq || 1)),
        maxOrderQty: variantForm.maxOrderQty ? Number(variantForm.maxOrderQty) : null,
        stockQty: Math.max(0, Number(variantForm.stockQty || 0)),
        batchNo: variantForm.batchNo.trim() || undefined,
        expiryDate: variantForm.expiryDate || undefined,
      });
      setVariantForm({
        label: '',
        sku: '',
        barcode: '',
        unit: selectedVariantParent.unit || 'pack',
        packSize: '',
        packagingType: '',
        mrpRupees: '',
        wholesaleRupees: '',
        moq: '1',
        maxOrderQty: '',
        stockQty: '50',
        batchNo: '',
        expiryDate: '',
      });
      invalidateAll();
      notify(isHindi ? 'नया वेरिएंट सहेजा गया।' : 'Product variant added cleanly.');
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setSavingVariant(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = settingsDraft || prodSettings;
    if (!target) return;
    setSavingSettings(true);
    try {
      await api.put('/wholesaler/products/settings', target);
      setSettingsDraft(null);
      invalidateAll();
      notify(isHindi ? 'उत्पाद सेटिंग्स सहेजी गईं।' : 'Product management settings saved.');
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const submenuChips: Array<{ id: ProductSubmenuMode; badge?: number }> = [
    { id: 'products_all', badge: counts.all },
    { id: 'products_add' },
    { id: 'products_pending', badge: counts.pending_approval },
    { id: 'products_approved', badge: counts.approved },
    { id: 'products_rejected', badge: counts.rejected },
    { id: 'products_draft', badge: counts.draft },
    { id: 'products_active', badge: counts.active },
    { id: 'products_inactive', badge: counts.inactive },
    { id: 'products_out_of_stock', badge: counts.out_of_stock },
    { id: 'products_variants', badge: counts.variants },
    { id: 'products_history' },
    { id: 'products_settings' },
  ];

  return (
    <div className="space-y-5">
      {/* Submenu Navigation Header */}
      <Card className="p-3 bg-white border-slate-200 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap gap-1.5">
          {submenuChips.map((chip) => {
            const active = viewMode === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                onClick={() => {
                  setPage(1);
                  setEditingProductId(null);
                  setViewMode(chip.id);
                  onNavigateTab(chip.id);
                }}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition ${
                  active ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
                }`}
              >
                <span>{t(`wholesaler:erp.modules.${chip.id}`)}</span>
                {chip.badge !== undefined && chip.badge > 0 && (
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] ${active ? 'bg-white text-blue-700' : 'bg-white text-slate-700'}`}>
                    {chip.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
        <Button size="sm" variant="outline" onClick={() => onNavigateTab('bulk_import')}>
          <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.modules.bulk_import')}
        </Button>
      </Card>

      {/* SUBMENU: ADD / EDIT PRODUCT FORM */}
      {viewMode === 'products_add' && (
        <div className="space-y-5">
          {/* Master Product Catalogue Integration Panel */}
          <Card className="p-5 border-blue-200 bg-gradient-to-br from-blue-50/70 to-white space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'मास्टर उत्पाद कैटलॉग से लिंक करें (वैकल्पिक लेकिन अनुशंसित)' : 'Link Existing Master Product Catalogue (Avoid Duplicate Master Records)'}
                </h3>
                <p className="text-xs text-slate-600">
                  {isHindi
                    ? 'पहले मास्टर उत्पाद खोजें — या यदि उत्पाद सूची में नहीं है तो नीचे सभी विवरण भरकर अनुमोदन हेतु भेजें।'
                    : 'Search existing Admin-verified Master Products to pre-fill classification & identity while keeping your SKU, wholesale pricing, MOQ & stock separate.'}
                </p>
              </div>
              {form.masterProductId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setForm((p) => ({ ...p, masterProductId: '' }))}
                >
                  {isHindi ? 'मास्टर लिंक हटाएँ' : 'Unlink Master Product'}
                </Button>
              )}
            </div>
            <div className="relative max-w-lg">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                placeholder={isHindi ? 'मास्टर कैटलॉग नाम, ब्रांड, SKU या बारकोड से खोजें...' : 'Search Master Catalogue by name, brand, SKU or barcode...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 bg-white text-xs"
              />
            </div>
            {masterFetching ? (
              <p className="text-xs text-slate-500">{isHindi ? 'खोज रहे हैं...' : 'Searching Master Catalogue...'}</p>
            ) : (masterResults as Array<{ _id: string; name: string; sku: string; brand: string; packSize: string; suggestedMrpPaise?: number; alreadyListed?: boolean }>).length > 0 ? (
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-48 overflow-y-auto pt-1">
                {(masterResults as Array<any>).slice(0, 9).map((mp) => (
                  <button
                    key={mp._id}
                    type="button"
                    onClick={() => handleSelectMasterProduct(mp)}
                    className={`p-2.5 rounded-xl border text-left text-xs transition ${
                      form.masterProductId === mp._id
                        ? 'border-blue-600 bg-blue-50 ring-1 ring-blue-500'
                        : 'border-slate-200 bg-white hover:border-blue-400'
                    }`}
                  >
                    <div className="font-bold text-slate-900 truncate">{mp.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {mp.brand} · {mp.packSize} · SKU {mp.sku}
                    </div>
                    <div className="text-[11px] font-bold text-blue-700 mt-0.5">
                      MRP {formatINR(mp.suggestedMrpPaise || 0)}
                    </div>
                  </button>
                ))}
              </div>
            ) : null}
          </Card>

          {formError && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
              <span>{formError}</span>
            </div>
          )}

          {/* Multi-Section Add / Edit Product Form */}
          <Card className="p-5 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-3">
              <div>
                <h2 className="text-base font-black text-slate-900">
                  {editingProductId
                    ? isHindi
                      ? 'थोक उत्पाद संपादित करें'
                      : 'Edit Wholesale Product'
                    : isHindi
                    ? 'नया थोक उत्पाद जोड़ें'
                    : 'Add New Wholesale Product'}
                </h2>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'सभी अनिवार्य फ़ील्ड भरें। सबमिट करने पर उत्पाद Admin अनुमोदन कतार में जाएगा।'
                    : 'Complete all product sections. Submitted products enter Admin Approval before becoming publicly active.'}
                </p>
              </div>
              {editingProductId && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setEditingProductId(null);
                    setForm(EMPTY_FORM);
                    setImages([]);
                  }}
                >
                  {isHindi ? 'संपादन रद्द करें' : 'Cancel Edit'}
                </Button>
              )}
            </div>

            {/* A. PRODUCT BASIC INFORMATION */}
            <div className="space-y-3">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                A. {isHindi ? 'मूल उत्पाद जानकारी' : 'Product Basic Information'}
              </h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
                <div className="sm:col-span-2">
                  <label className="block font-bold text-slate-700 mb-1">
                    1. {isHindi ? 'उत्पाद का नाम *' : 'Product Name *'}
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={isHindi ? 'उदा. आशीर्वाद शुद्ध चक्की आटा' : 'e.g. Aashirvaad Shudh Chakki Atta'}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    2. {isHindi ? 'SKU (रिक्त छोड़ने पर ऑटो)' : 'Seller SKU (Auto if empty)'}
                  </label>
                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={form.sku}
                      onChange={(e) => setForm({ ...form, sku: e.target.value.toUpperCase() })}
                      placeholder="WS-ATTA-25K"
                      className="flex-1 min-w-0 h-10 px-3 rounded-xl border border-slate-300 font-mono"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setForm((p) => ({
                          ...p,
                          sku: `${prodSettings?.skuPrefix || 'WS'}-${(p.brand || p.name || 'PRD')
                            .replace(/[^A-Za-z0-9]/g, '')
                            .slice(0, 4)
                            .toUpperCase()}-${Date.now().toString(36).toUpperCase().slice(-4)}`,
                        }))
                      }
                    >
                      Auto
                    </Button>
                  </div>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">
                    3. {isHindi ? 'बारकोड (EAN/UPC/Code128)' : 'Barcode (Scan / Manual)'}
                  </label>
                  <div className="relative">
                    <Barcode className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={form.barcode}
                      onChange={(e) => setForm({ ...form, barcode: e.target.value })}
                      placeholder="8901725111229"
                      className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 font-mono"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* B. PRODUCT CLASSIFICATION */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                B. {isHindi ? 'उत्पाद वर्गीकरण व विवरण' : 'Product Classification & Description'}
              </h4>
              <div className="grid sm:grid-cols-3 gap-3 text-xs">
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700">
                    4. {isHindi ? 'श्रेणी *' : 'Category *'}
                  </label>
                  <input
                    type="text"
                    value={catSearch}
                    onChange={(e) => setCatSearch(e.target.value)}
                    placeholder={isHindi ? 'श्रेणी खोजें...' : 'Filter category...'}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px]"
                  />
                  <select
                    required
                    value={form.categoryId}
                    onChange={(e) => setForm({ ...form, categoryId: e.target.value, subcategoryId: '' })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">{isHindi ? 'श्रेणी चुनें...' : 'Select Category...'}</option>
                    {visibleCategories.map((c) => (
                      <option key={c._id} value={c._id}>
                        {isHindi && c.nameI18n?.hi ? `${c.nameI18n.hi} (${c.name})` : c.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700">
                    5. {isHindi ? 'उप-श्रेणी' : 'Subcategory'}
                  </label>
                  <div className="h-8 flex items-center text-[11px] text-slate-500">
                    {filteredSubcategories.length > 0
                      ? `${filteredSubcategories.length} ${isHindi ? 'उपलब्ध' : 'available for category'}`
                      : isHindi
                      ? 'कोई उप-श्रेणी नहीं'
                      : 'Optional if category has no sub-level'}
                  </div>
                  <select
                    value={form.subcategoryId}
                    onChange={(e) => setForm({ ...form, subcategoryId: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">{isHindi ? 'उप-श्रेणी चुनें...' : 'Select Subcategory...'}</option>
                    {filteredSubcategories.map((sc) => (
                      <option key={sc._id} value={sc._id}>
                        {sc.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700">
                      6. {isHindi ? 'ब्रांड *' : 'Brand *'}
                    </label>
                    <button
                      type="button"
                      onClick={() => setBrandRequestOpen((v) => !v)}
                      className="text-[11px] font-bold text-blue-600 hover:underline"
                    >
                      + {isHindi ? 'ब्रांड अनुरोध' : 'Request Brand'}
                    </button>
                  </div>
                  <input
                    type="text"
                    value={brandSearch}
                    onChange={(e) => setBrandSearch(e.target.value)}
                    placeholder={isHindi ? 'ब्रांड खोजें...' : 'Filter verified brands...'}
                    className="w-full h-8 px-2.5 rounded-lg border border-slate-200 bg-slate-50 text-[11px]"
                  />
                  <select
                    required
                    value={form.brand}
                    onChange={(e) => {
                      const bObj = brands.find((b) => b.name === e.target.value);
                      setForm({ ...form, brand: e.target.value, brandId: bObj?._id || '' });
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">{isHindi ? 'ब्रांड चुनें...' : 'Select Brand...'}</option>
                    {visibleBrands.map((b) => (
                      <option key={b._id} value={b.name}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {brandRequestOpen && (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap items-center gap-2 text-xs">
                  <input
                    type="text"
                    value={newBrandReqName}
                    onChange={(e) => setNewBrandReqName(e.target.value)}
                    placeholder={isHindi ? 'नए ब्रांड का नाम' : 'New brand name'}
                    className="h-9 px-3 rounded-lg border border-amber-300 bg-white"
                  />
                  <input
                    type="text"
                    value={newBrandReqMfg}
                    onChange={(e) => setNewBrandReqMfg(e.target.value)}
                    placeholder={isHindi ? 'निर्माता कंपनी (वैकल्पिक)' : 'Manufacturer name (optional)'}
                    className="h-9 px-3 rounded-lg border border-amber-300 bg-white"
                  />
                  <Button type="button" size="sm" onClick={handleBrandRequest}>
                    {isHindi ? 'एडमिन को भेजें' : 'Submit Brand Request'}
                  </Button>
                </div>
              )}

              <div className="text-xs">
                <label className="block font-bold text-slate-700 mb-1">
                  7. {isHindi ? 'उत्पाद विवरण * (न्यूनतम 10 अक्षर, सुरक्षित HTML फ़िल्टर सहित)' : 'Product Description * (Min 10 chars, sanitized)'}
                </label>
                <textarea
                  rows={3}
                  required
                  value={form.description}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  placeholder={isHindi ? 'गुणवत्ता, ग्रेड, पैक विवरण, भंडारण जानकारी...' : 'Enter wholesale pack specifications, quality grade, shelf storage instructions...'}
                  className="w-full p-3 rounded-xl border border-slate-300 text-xs"
                />
              </div>
            </div>

            {/* C. PRODUCT IMAGES */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                8. {isHindi ? 'उत्पाद छवियाँ (मल्टी-इमेज, मुख्य चयन व रीऑर्डर)' : 'Product Images (Multi-Upload, Primary Selection & Reorder)'}
              </h4>
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-2 px-4 py-2 rounded-xl border border-blue-300 bg-blue-50 hover:bg-blue-100 text-xs font-bold text-blue-900 cursor-pointer">
                  <ImagePlus className="w-4 h-4" />
                  <span>{isHindi ? 'छवियाँ अपलोड करें (JPG/PNG/WEBP)' : 'Upload Product Image(s)'}</span>
                  <input
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp"
                    onChange={async (e) => {
                      const files = Array.from(e.target.files || []);
                      for (const f of files) await handleUploadImage(f);
                      e.target.value = '';
                    }}
                    className="hidden"
                  />
                </label>
                {uploadProgress !== null && (
                  <span className="text-xs font-bold text-blue-700">Uploading... {uploadProgress}%</span>
                )}
              </div>

              {images.length > 0 && (
                <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-3 pt-2">
                  {images.map((url, idx) => (
                    <div key={`${url}-${idx}`} className="p-2 rounded-xl border bg-slate-50 space-y-2 relative">
                      <img src={url} alt={`Product ${idx + 1}`} className="w-full h-24 object-cover rounded-lg border bg-white" />
                      {idx === 0 && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-bold">
                          <Star className="w-2.5 h-2.5" /> Primary
                        </span>
                      )}
                      <div className="flex flex-wrap gap-1 justify-between">
                        {idx > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              const picked = images[idx];
                              setImages([picked, ...images.filter((_, i) => i !== idx)]);
                            }}
                            className="text-[10px] font-bold text-blue-700 hover:underline"
                          >
                            Set Main
                          </button>
                        )}
                        <div className="flex items-center gap-1">
                          {idx > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...images];
                                [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                                setImages(next);
                              }}
                              className="p-1 rounded bg-white border text-slate-600"
                              title="Move Left"
                            >
                              <ArrowLeft className="w-3 h-3" />
                            </button>
                          )}
                          {idx < images.length - 1 && (
                            <button
                              type="button"
                              onClick={() => {
                                const next = [...images];
                                [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                                setImages(next);
                              }}
                              className="p-1 rounded bg-white border text-slate-600"
                              title="Move Right"
                            >
                              <ArrowRight className="w-3 h-3" />
                            </button>
                          )}
                          <label className="p-1 rounded bg-white border text-blue-600 cursor-pointer" title="Replace">
                            <Upload className="w-3 h-3" />
                            <input
                              type="file"
                              accept="image/jpeg,image/png,image/webp"
                              onChange={(e) => {
                                const f = e.target.files?.[0];
                                if (f) void handleUploadImage(f, idx);
                              }}
                              className="hidden"
                            />
                          </label>
                          <button
                            type="button"
                            onClick={() => setImages(images.filter((_, i) => i !== idx))}
                            className="p-1 rounded bg-white border text-rose-600"
                            title="Remove"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* D. UNIT AND PACKAGING */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                D. {isHindi ? 'इकाई और पैकेजिंग' : 'Unit & Packaging (Central Taxonomy)'}
              </h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">9. {isHindi ? 'इकाई *' : 'Unit *'}</label>
                  <select
                    required
                    value={form.unit}
                    onChange={(e) => setForm({ ...form, unit: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">Select Unit...</option>
                    {units.map((u) => (
                      <option key={u._id} value={u.code.toLowerCase()}>
                        {u.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">10. {isHindi ? 'पैकेजिंग प्रकार *' : 'Packaging Type *'}</label>
                  <select
                    required
                    value={form.packagingType}
                    onChange={(e) => {
                      const pk = packagingTypes.find((p) => p.name === e.target.value);
                      setForm({
                        ...form,
                        packagingType: e.target.value,
                        packagingId: pk?._id || '',
                      });
                    }}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    <option value="">Select Packaging...</option>
                    {packagingTypes.map((pk) => (
                      <option key={pk._id} value={pk.name}>
                        {pk.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'पैक आकार *' : 'Pack Size *'}</label>
                  <input
                    type="text"
                    required
                    value={form.packSize}
                    onChange={(e) => setForm({ ...form, packSize: e.target.value })}
                    placeholder="25 KG Bag / 12x1L Case"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'प्रति पैक इकाइयाँ' : 'Units Per Package'}</label>
                  <input
                    type="number"
                    min={1}
                    value={form.cartonQuantity}
                    onChange={(e) => setForm({ ...form, cartonQuantity: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'पैकेजिंग विवरण' : 'Packaging Notes'}</label>
                  <input
                    type="text"
                    value={form.packagingDescription}
                    onChange={(e) => setForm({ ...form, packagingDescription: e.target.value })}
                    placeholder="PP Woven Sack"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
              </div>
            </div>

            {/* E. PRICE AND TAX INFORMATION */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                E. {isHindi ? 'MRP, थोक मूल्य व GST श्रेणी' : 'MRP, Wholesale Price & Authorized GST Classification'}
              </h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">11. {isHindi ? 'MRP (₹) *' : 'MRP (₹) *'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={form.mrpRupees}
                    onChange={(e) => setForm({ ...form, mrpRupees: e.target.value })}
                    placeholder="1250.00"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'थोक बिक्री मूल्य (₹)' : 'Wholesale Price (₹) *'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={form.wholesaleRupees}
                    onChange={(e) => setForm({ ...form, wholesaleRupees: e.target.value })}
                    placeholder="1080.00"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'बल्क टियर मूल्य (₹)' : 'Bulk Tier Price (₹)'}</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={form.bulkRupees}
                    onChange={(e) => setForm({ ...form, bulkRupees: e.target.value })}
                    placeholder="1020.00"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">12. {isHindi ? 'GST श्रेणी *' : 'GST Category *'}</label>
                  <select
                    required
                    value={form.gstCategoryCode}
                    onChange={(e) => setForm({ ...form, gstCategoryCode: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    {gstCategories.map((g) => (
                      <option key={g.code} value={g.code}>
                        {g.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">HSN Code</label>
                  <input
                    type="text"
                    value={form.hsnCode}
                    onChange={(e) => setForm({ ...form, hsnCode: e.target.value })}
                    placeholder="1101"
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                  />
                </div>
              </div>
            </div>

            {/* F. ORDER QUANTITY AND INVENTORY */}
            <div className="space-y-3 border-t pt-4">
              <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                F. {isHindi ? 'ऑर्डर मात्रा (MOQ/अधिकतम) और इन्वेंटरी स्टॉक' : 'Order Quantities (MOQ / Max Qty) & Warehouse Inventory'}
              </h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
                <div>
                  <label className="block font-bold text-slate-700 mb-1">13. {isHindi ? 'न्यूनतम ऑर्डर (MOQ) *' : 'Min Order Qty (MOQ) *'}</label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={form.moq}
                    onChange={(e) => setForm({ ...form, moq: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="font-bold text-slate-700">14. {isHindi ? 'अधिकतम ऑर्डर' : 'Max Order Qty'}</label>
                    <label className="inline-flex items-center gap-1 text-[10px] font-semibold text-blue-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={form.unlimitedMaxOrder}
                        onChange={(e) => setForm({ ...form, unlimitedMaxOrder: e.target.checked })}
                      />
                      {isHindi ? 'असीमित' : 'Unlimited'}
                    </label>
                  </div>
                  <input
                    type="number"
                    min={1}
                    disabled={form.unlimitedMaxOrder}
                    value={form.unlimitedMaxOrder ? '' : form.maxOrderQty}
                    onChange={(e) => setForm({ ...form, maxOrderQty: e.target.value })}
                    placeholder={form.unlimitedMaxOrder ? 'Unlimited' : '500'}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">15. {isHindi ? 'स्टॉक मात्रा *' : 'Stock Quantity *'}</label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={form.initialStock}
                    onChange={(e) => setForm({ ...form, initialStock: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 font-bold"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'लो-स्टॉक सीमा' : 'Low Stock Alert Threshold'}</label>
                  <input
                    type="number"
                    min={0}
                    value={form.lowStockThreshold}
                    onChange={(e) => setForm({ ...form, lowStockThreshold: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300"
                  />
                </div>
                <div>
                  <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'गोदाम (Warehouse)' : 'Assigned Warehouse'}</label>
                  <select
                    value={form.warehouseId}
                    onChange={(e) => setForm({ ...form, warehouseId: e.target.value })}
                    className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                  >
                    {warehouses.map((wh) => (
                      <option key={wh._id} value={wh._id}>
                        {wh.name} ({wh.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            {/* G. EXPIRY MANAGEMENT */}
            <div className="space-y-3 border-t pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-black uppercase tracking-wider text-blue-700">
                  16. {isHindi ? 'समाप्ति व बैच प्रबंधन (Expiry Tracking)' : 'Expiry & Batch Information'}
                </h4>
                <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.hasExpiry}
                    onChange={(e) => setForm({ ...form, hasExpiry: e.target.checked })}
                  />
                  <span>{isHindi ? 'इस उत्पाद की समाप्ति तिथि (Expiry Date) है' : 'This product has an Expiry Date'}</span>
                </label>
              </div>
              {form.hasExpiry && (
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs p-3.5 rounded-xl bg-amber-50/50 border border-amber-200">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'निर्माण तिथि (Mfg Date)' : 'Manufacturing Date'}</label>
                    <input
                      type="date"
                      value={form.manufacturingDate}
                      onChange={(e) => setForm({ ...form, manufacturingDate: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'समाप्ति तिथि (Expiry Date) *' : 'Expiry Date *'}</label>
                    <input
                      type="date"
                      required={form.hasExpiry}
                      value={form.expiryDate}
                      onChange={(e) => setForm({ ...form, expiryDate: e.target.value })}
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'बैच नंबर' : 'Batch Number'}</label>
                    <input
                      type="text"
                      value={form.batchNo}
                      onChange={(e) => setForm({ ...form, batchNo: e.target.value })}
                      placeholder="BCH-2026-12A"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'शेल्फ लाइफ (दिन)' : 'Shelf Life (Days)'}</label>
                    <input
                      type="number"
                      min={1}
                      value={form.shelfLifeDays}
                      onChange={(e) => setForm({ ...form, shelfLifeDays: e.target.value })}
                      placeholder="180"
                      className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* ACTIONS */}
            <div className="flex flex-wrap items-center justify-end gap-3 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                loading={savingProduct}
                onClick={() => void handleSaveProduct(false)}
              >
                {editingProductId
                  ? isHindi
                    ? 'बदलाव सहेजें'
                    : 'Save Changes'
                  : isHindi
                  ? 'ड्राफ्ट के रूप में सहेजें'
                  : 'Save as Draft'}
              </Button>
              <Button
                type="button"
                loading={savingProduct}
                onClick={() => void handleSaveProduct(true)}
              >
                <Send className="w-3.5 h-3.5 mr-1.5" />
                {isHindi ? 'एडमिन अनुमोदन हेतु सबमिट करें' : 'Submit for Admin Approval'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* SUBMENU: PRODUCT VARIANTS */}
      {viewMode === 'products_variants' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                  <Layers className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'उत्पाद वेरिएंट प्रबंधन' : 'Wholesale Product Variants Manager'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'पैक आकार, वजन व पैकेजिंग के अनुसार वेरिएंट जोड़ें (इन्वेंटरी से स्वतः सिंक)।'
                    : 'Manage pack-size, weight & packaging variants attached to your wholesale listings.'}
                </p>
              </div>
              <select
                value={selectedVariantParent?._id || ''}
                onChange={(e) => setVariantParentId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white min-w-[260px]"
              >
                {products.map((p) => (
                  <option key={p._id} value={p._id}>
                    {p.name} ({p.sku})
                  </option>
                ))}
              </select>
            </div>

            {selectedVariantParent && (
              <form onSubmit={handleAddVariant} className="grid sm:grid-cols-2 lg:grid-cols-6 gap-2.5 p-3.5 rounded-xl bg-slate-50 border text-xs">
                <input
                  required
                  value={variantForm.label}
                  onChange={(e) => setVariantForm({ ...variantForm, label: e.target.value })}
                  placeholder={isHindi ? 'वेरिएंट नाम (उदा. 50 KG बोरी)' : 'Variant label (e.g. 50 KG Sack)'}
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  required
                  value={variantForm.sku}
                  onChange={(e) => setVariantForm({ ...variantForm, sku: e.target.value.toUpperCase() })}
                  placeholder="Variant SKU *"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono"
                />
                <input
                  value={variantForm.barcode}
                  onChange={(e) => setVariantForm({ ...variantForm, barcode: e.target.value })}
                  placeholder="Barcode"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white font-mono"
                />
                <input
                  required
                  value={variantForm.packSize}
                  onChange={(e) => setVariantForm({ ...variantForm, packSize: e.target.value })}
                  placeholder="Pack Size (50 KG)"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  required
                  type="number"
                  step="0.01"
                  value={variantForm.mrpRupees}
                  onChange={(e) => setVariantForm({ ...variantForm, mrpRupees: e.target.value })}
                  placeholder="MRP (₹) *"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  required
                  type="number"
                  step="0.01"
                  value={variantForm.wholesaleRupees}
                  onChange={(e) => setVariantForm({ ...variantForm, wholesaleRupees: e.target.value })}
                  placeholder="Wholesale (₹) *"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  required
                  type="number"
                  min={1}
                  value={variantForm.moq}
                  onChange={(e) => setVariantForm({ ...variantForm, moq: e.target.value })}
                  placeholder="MOQ"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  type="number"
                  min={0}
                  value={variantForm.stockQty}
                  onChange={(e) => setVariantForm({ ...variantForm, stockQty: e.target.value })}
                  placeholder="Stock Qty"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  value={variantForm.batchNo}
                  onChange={(e) => setVariantForm({ ...variantForm, batchNo: e.target.value })}
                  placeholder="Batch No"
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <input
                  type="date"
                  value={variantForm.expiryDate}
                  onChange={(e) => setVariantForm({ ...variantForm, expiryDate: e.target.value })}
                  className="h-9 px-2.5 rounded-lg border border-slate-300 bg-white"
                />
                <Button type="submit" size="sm" loading={savingVariant} className="lg:col-span-2">
                  <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'वेरिएंट जोड़ें' : 'Add Variant'}
                </Button>
              </form>
            )}

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="border-b text-[11px] font-black text-slate-500 uppercase">
                    <th className="py-2 pr-3">Parent Product</th>
                    <th className="py-2 pr-3">Variant</th>
                    <th className="py-2 pr-3">SKU / Barcode</th>
                    <th className="py-2 pr-3">MRP / Wholesale</th>
                    <th className="py-2 pr-3">Stock</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {(variantsOverview?.variants || []).length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-6 text-center text-slate-500">
                        {t('wholesaler:erp.common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    (variantsOverview.variants as Array<ProductVariantRow & { parentProductId: string; parentName: string }>).map(
                      (v) => (
                        <tr key={v.variantId || v.sku} className="border-b border-slate-100">
                          <td className="py-2 pr-3 font-bold text-slate-900">{v.parentName}</td>
                          <td className="py-2 pr-3">
                            {v.label} ({v.packSize})
                          </td>
                          <td className="py-2 pr-3 font-mono text-[11px]">
                            {v.sku} {v.barcode ? `· ${v.barcode}` : ''}
                          </td>
                          <td className="py-2 pr-3">
                            MRP {formatINR(v.mrpPaise)} · <b>{formatINR(v.wholesalePricePaise)}</b>
                          </td>
                          <td className="py-2 pr-3 font-bold">{v.stockQty}</td>
                          <td className="py-2 pr-3">
                            <Badge tone={v.status === 'active' ? 'green' : 'amber'}>{v.status || 'active'}</Badge>
                          </td>
                          <td className="py-2">
                            <button
                              type="button"
                              onClick={async () => {
                                await api.delete(`/wholesaler/products/${v.parentProductId}/variants/${v.variantId}`);
                                invalidateAll();
                              }}
                              className="text-rose-600 font-bold hover:underline"
                            >
                              Remove
                            </button>
                          </td>
                        </tr>
                      )
                    )
                  )}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* SUBMENU: PRODUCT HISTORY */}
      {viewMode === 'products_history' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <History className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उत्पाद स्थिति, मूल्य व स्टॉक परिवर्तन इतिहास' : 'Product Status, Approval, Price & Inventory History'}
          </h3>
          {globalHistLoading ? (
            <p className="text-xs text-slate-500">Loading product audit history...</p>
          ) : (
            <div className="grid lg:grid-cols-2 gap-4 text-xs">
              <div className="space-y-2">
                <div className="font-black text-slate-700 uppercase text-[11px]">
                  {isHindi ? 'स्थिति व अनुमोदन इतिहास' : 'Status & Admin Approval Timeline'}
                </div>
                {(globalHistoryRes?.statusLogs || []).length === 0 ? (
                  <p className="text-slate-500">{t('wholesaler:erp.common.noRecords')}</p>
                ) : (
                  (globalHistoryRes.statusLogs as Array<{ _id: string; productId?: { name?: string; sku?: string }; newStatus: string; reason?: string; createdAt?: string }>).map(
                    (row) => (
                      <div key={row._id} className="p-2.5 rounded-xl bg-slate-50 border flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {row.productId?.name || 'Product'} ({row.productId?.sku || ''})
                          </div>
                          <div className="text-[11px] text-slate-600">
                            <Badge tone="blue">{row.newStatus}</Badge> {row.reason || ''}
                          </div>
                        </div>
                        <span className="text-[10px] text-slate-500">{row.createdAt ? formatDateIST(row.createdAt) : ''}</span>
                      </div>
                    )
                  )
                )}
              </div>
              <div className="space-y-2">
                <div className="font-black text-slate-700 uppercase text-[11px]">
                  {isHindi ? 'मूल्य व स्टॉक इतिहास' : 'Price & Stock Ledger Events'}
                </div>
                {(globalHistoryRes?.priceLogs || []).slice(0, 15).map((row: { _id: string; productId?: { name?: string }; newPricePaise: number; previousPricePaise: number; reason?: string; createdAt?: string }) => (
                  <div key={row._id} className="p-2.5 rounded-xl bg-slate-50 border flex items-center justify-between gap-2">
                    <div>
                      <div className="font-bold text-slate-900">{row.productId?.name || 'Product'}</div>
                      <div className="text-[11px] text-slate-600">
                        {formatINR(row.previousPricePaise)} → <b>{formatINR(row.newPricePaise)}</b> ({row.reason || 'Updated'})
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-500">{row.createdAt ? formatDateIST(row.createdAt) : ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* SUBMENU: PRODUCT SETTINGS */}
      {viewMode === 'products_settings' && prodSettings && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Settings className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उत्पाद प्रबंधन सेटिंग्स' : 'Wholesaler Product Management Settings'}
          </h3>
          <form onSubmit={handleSaveSettings} className="space-y-4 text-xs">
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'SKU उपसर्ग (Prefix)' : 'Auto SKU Prefix'}</label>
                <input
                  type="text"
                  maxLength={12}
                  value={(settingsDraft || prodSettings).skuPrefix}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), skuPrefix: e.target.value.toUpperCase() })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 font-mono"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'डिफ़ॉल्ट लो-स्टॉक सीमा' : 'Default Low-Stock Threshold'}</label>
                <input
                  type="number"
                  min={1}
                  value={(settingsDraft || prodSettings).defaultLowStockThreshold}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), defaultLowStockThreshold: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'निकट-समाप्ति चेतावनी (दिन)' : 'Near-Expiry Alert Window (Days)'}</label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={(settingsDraft || prodSettings).nearExpiryAlertDays}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), nearExpiryAlertDays: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
              <div>
                <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'अधिकतम छवि आकार (MB)' : 'Max Upload Image Size (MB)'}</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  value={(settingsDraft || prodSettings).maxImageSizeMb}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), maxImageSizeMb: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-xl border border-slate-300"
                />
              </div>
            </div>
            <div className="space-y-2">
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean((settingsDraft || prodSettings).blockExpiredStockSale)}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), blockExpiredStockSale: e.target.checked })
                  }
                />
                <span>{isHindi ? 'समाप्त हो चुके बैच की बिक्री स्वतः रोकें' : 'Block sale of expired stock batches'}</span>
              </label>
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={Boolean((settingsDraft || prodSettings).requireReapprovalOnMajorEdit)}
                  onChange={(e) =>
                    setSettingsDraft({ ...(settingsDraft || prodSettings), requireReapprovalOnMajorEdit: e.target.checked })
                  }
                />
                <span>
                  {isHindi
                    ? 'मुख्य पहचान बदलने पर उत्पाद को पुनः Admin अनुमोदन हेतु भेजें'
                    : 'Require Admin reapproval when core identity fields (name, category, brand, barcode, unit, GST) change'}
                </span>
              </label>
            </div>
            <Button type="submit" loading={savingSettings}>
              {t('wholesaler:erp.common.saveChanges')}
            </Button>
          </form>
        </Card>
      )}

      {/* SUBMENUS: ALL / PENDING / APPROVED / REJECTED / DRAFT / ACTIVE / INACTIVE / OUT OF STOCK */}
      {Boolean(MODE_STATUS_FILTER[viewMode]) && (
        <div className="space-y-4">
          {/* Search & Multi-Filters Bar */}
          <Card className="p-4 space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={isHindi ? 'नाम, SKU, बारकोड या ब्रांड खोजें...' : 'Search product name, SKU, barcode, brand...'}
                  className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-300"
                />
              </div>
              <select
                value={catFilter}
                onChange={(e) => {
                  setCatFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
              >
                <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
                {categories.map((c) => (
                  <option key={c._id} value={c._id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={brandFilter}
                onChange={(e) => {
                  setBrandFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
              >
                <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
                {brands.map((b) => (
                  <option key={b._id} value={b.name}>
                    {b.name}
                  </option>
                ))}
              </select>
              <select
                value={stockFilter}
                onChange={(e) => {
                  setStockFilter(e.target.value);
                  setPage(1);
                }}
                className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
              >
                <option value="">{isHindi ? 'सभी स्टॉक / समाप्ति' : 'All Stock & Expiry'}</option>
                <option value="low">{isHindi ? 'कम स्टॉक' : 'Low Stock'}</option>
                <option value="out">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
                <option value="near_expiry">{isHindi ? 'शीघ्र समाप्ति (Near Expiry)' : 'Near Expiry'}</option>
                <option value="expired">{isHindi ? 'समाप्त (Expired)' : 'Expired'}</option>
              </select>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
              >
                <option value="updated_desc">{isHindi ? 'नवीनतम अपडेट' : 'Latest Updated'}</option>
                <option value="name_asc">{isHindi ? 'नाम (A-Z)' : 'Name (A-Z)'}</option>
                <option value="mrp_desc">{isHindi ? 'उच्चतम MRP' : 'Highest MRP'}</option>
                <option value="mrp_asc">{isHindi ? 'न्यूनतम MRP' : 'Lowest MRP'}</option>
                <option value="stock_asc">{isHindi ? 'सबसे कम स्टॉक' : 'Lowest Stock'}</option>
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-300" />
                <span className="text-slate-400">→</span>
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-300" />
                {(catFilter || brandFilter || stockFilter || fromDate || toDate || search) && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearch('');
                      setCatFilter('');
                      setBrandFilter('');
                      setStockFilter('');
                      setFromDate('');
                      setToDate('');
                    }}
                  >
                    Clear Filters
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-2">
                {selectedIds.length > 0 && (
                  <>
                    <Button size="sm" variant="outline" onClick={() => void handleBulkStatus(true)}>
                      Activate ({selectedIds.length})
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void handleBulkStatus(false)}>
                      Deactivate ({selectedIds.length})
                    </Button>
                  </>
                )}
                <Button size="sm" onClick={() => { setEditingProductId(null); setForm(EMPTY_FORM); setImages([]); setViewMode('products_add'); }}>
                  <Plus className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.modules.products_add')}
                </Button>
              </div>
            </div>
          </Card>

          {listLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">Loading wholesale products...</Card>
          ) : listErr ? (
            <Card className="p-6 text-center space-y-2 border-rose-200 bg-rose-50/40">
              <ShieldAlert className="w-7 h-7 text-rose-600 mx-auto" />
              <p className="text-xs font-bold text-rose-800">{getApiError(listErrObj)}</p>
              <Button size="sm" onClick={() => refetch()}>
                <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.refresh')}
              </Button>
            </Card>
          ) : products.length === 0 ? (
            <Card className="p-10 text-center space-y-2">
              <Package className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-xs font-bold text-slate-600">{t('wholesaler:erp.common.noRecords')}</p>
            </Card>
          ) : (
            <Card className="p-0 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b text-[11px] font-black text-slate-600 uppercase">
                    <tr>
                      <th className="p-3 w-8">
                        <input
                          type="checkbox"
                          checked={products.length > 0 && selectedIds.length === products.length}
                          onChange={(e) => setSelectedIds(e.target.checked ? products.map((p) => p._id) : [])}
                        />
                      </th>
                      <th className="p-3">{isHindi ? 'उत्पाद व SKU' : 'Product / SKU / Barcode'}</th>
                      <th className="p-3">{isHindi ? 'श्रेणी व ब्रांड' : 'Category & Brand'}</th>
                      <th className="p-3">{isHindi ? 'इकाई व पैक' : 'Unit & Pack'}</th>
                      <th className="p-3">{isHindi ? 'MRP / थोक / GST' : 'MRP / Wholesale / GST'}</th>
                      <th className="p-3">{isHindi ? 'MOQ व स्टॉक' : 'MOQ / Max / Stock'}</th>
                      <th className="p-3">{isHindi ? 'स्थिति व अनुमोदन' : 'Status & Approval'}</th>
                      <th className="p-3 text-right">{isHindi ? 'कार्रवाई' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {products.map((p) => {
                      const canActivate = p.approvalStatus === 'approved' && p.availableStock > 0;
                      const isRejected = p.approvalStatus === 'rejected' || p.effectiveStatus === 'rejected';
                      const isDraftOrRejected = p.effectiveStatus === 'draft' || p.approvalStatus === 'draft' || isRejected;
                      return (
                        <tr key={p._id} className="border-b border-slate-100 hover:bg-blue-50/30">
                          <td className="p-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(p._id)}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, p._id] : prev.filter((id) => id !== p._id)
                                )
                              }
                            />
                          </td>
                          <td className="p-3">
                            <div className="flex items-center gap-2.5">
                              {p.images?.[0] ? (
                                <img src={p.images[0]} alt={p.name} className="w-10 h-10 rounded-lg object-cover border shrink-0" />
                              ) : (
                                <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                                  <Boxes className="w-4 h-4 text-slate-400" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <div className="font-bold text-slate-900 truncate max-w-[200px]">{p.name}</div>
                                <div className="text-[11px] font-mono text-slate-500">
                                  {p.sku} {p.barcode ? `· ${p.barcode}` : ''}
                                </div>
                                {p.masterProductId && (
                                  <span className="text-[10px] font-bold text-blue-700">
                                    Master: {p.masterProductId.sku}
                                  </span>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="p-3">
                            <div className="font-semibold text-slate-800">{p.categoryId?.name || '—'}</div>
                            {p.subcategoryId?.name && <div className="text-[11px] text-slate-500">{p.subcategoryId.name}</div>}
                            <div className="text-[11px] font-bold text-blue-700">{p.brand}</div>
                          </td>
                          <td className="p-3">
                            <div>
                              {p.unit} · {p.packSize}
                            </div>
                            <div className="text-[11px] text-slate-500">{p.packagingType}</div>
                          </td>
                          <td className="p-3">
                            <div className="text-[11px] text-slate-500">MRP {formatINR(p.mrpPaise)}</div>
                            <div className="font-black text-slate-900">{formatINR(p.wholesalePricePaise ?? p.sellingPricePaise)}</div>
                            <div className="text-[10px] text-slate-600">{p.taxClass || `GST ${(p.gstBps || 0) / 100}%`}</div>
                          </td>
                          <td className="p-3">
                            <div className="text-[11px] text-slate-600">
                              MOQ {p.moq} · Max {p.maxOrderQty ?? '∞'}
                            </div>
                            <div className={`font-black ${p.availableStock <= 0 ? 'text-rose-600' : p.availableStock <= p.lowStockThreshold ? 'text-amber-700' : 'text-emerald-700'}`}>
                              {p.availableStock} / {p.totalStock} avail
                            </div>
                            {p.expiryDate && (
                              <div className="text-[10px] text-slate-500">
                                Exp: {String(p.expiryDate).slice(0, 10)} ({p.expiryTrackingStatus})
                              </div>
                            )}
                          </td>
                          <td className="p-3 space-y-1">
                            <div className="flex flex-wrap gap-1">
                              <Badge
                                tone={
                                  p.effectiveStatus === 'active'
                                    ? 'green'
                                    : p.effectiveStatus === 'out_of_stock' || isRejected
                                    ? 'red'
                                    : 'amber'
                                }
                              >
                                {p.effectiveStatus}
                              </Badge>
                              <Badge
                                tone={
                                  p.approvalStatus === 'approved'
                                    ? 'green'
                                    : p.approvalStatus === 'rejected'
                                    ? 'red'
                                    : 'blue'
                                }
                              >
                                {p.approvalStatus}
                              </Badge>
                            </div>
                            {isRejected && (p.rejectionReason || p.approvalRequestId?.rejectionReason) && (
                              <div className="text-[10px] font-bold text-rose-700 max-w-[180px]">
                                Reason: {p.rejectionReason || p.approvalRequestId?.rejectionReason}
                              </div>
                            )}
                            {p.updatedAt && (
                              <div className="text-[10px] text-slate-400">{formatDateIST(p.updatedAt)}</div>
                            )}
                          </td>
                          <td className="p-3 text-right space-y-1 whitespace-nowrap">
                            <div className="flex items-center justify-end gap-1 flex-wrap">
                              <Button size="sm" variant="outline" onClick={() => startEditProduct(p)}>
                                <Edit3 className="w-3 h-3 mr-1" /> Edit
                              </Button>
                              {isDraftOrRejected && (
                                <Button size="sm" onClick={() => void handleSubmitForApproval(p._id)}>
                                  <Send className="w-3 h-3 mr-1" /> Submit
                                </Button>
                              )}
                              {p.approvalStatus === 'approved' && (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  disabled={!p.isActive && !canActivate}
                                  onClick={() => void handleToggleActive(p, p.isActive ? 'inactive' : 'active')}
                                >
                                  {p.isActive ? 'Deactivate' : 'Activate'}
                                </Button>
                              )}
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setVariantParentId(p._id);
                                  setViewMode('products_variants');
                                }}
                              >
                                Variants ({p.variants?.length || 0})
                              </Button>
                              <Button size="sm" variant="outline" onClick={() => setHistoryProductId(p._id)}>
                                <Clock className="w-3 h-3" />
                              </Button>
                              {isDraftOrRejected && (
                                <Button size="sm" variant="danger" onClick={() => void handleDeleteDraft(p._id)}>
                                  <Trash2 className="w-3 h-3" />
                                </Button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {pagination.pages > 1 && (
                <div className="p-3 border-t flex items-center justify-between text-xs">
                  <span>
                    Page {pagination.page} of {pagination.pages} ({pagination.total} products)
                  </span>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                      Prev
                    </Button>
                    <Button size="sm" variant="outline" disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </Card>
          )}
        </div>
      )}

      {/* Single Product Timeline Modal */}
      {historyProductId && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-4">
            <div className="flex items-center justify-between border-b pb-2">
              <h4 className="text-sm font-black text-slate-900">
                {singleHistoryRes?.product?.name || 'Product'} — History & Audit Trail
              </h4>
              <Button size="sm" variant="outline" onClick={() => setHistoryProductId(null)}>
                {t('wholesaler:erp.common.close')}
              </Button>
            </div>
            {singleHistLoading ? (
              <p className="text-xs text-slate-500">Loading history...</p>
            ) : (
              <div className="space-y-3 text-xs">
                {(singleHistoryRes?.statusHistory || []).map((h: { _id: string; newStatus: string; reason?: string; createdAt?: string }) => (
                  <div key={h._id} className="p-2.5 rounded-xl bg-slate-50 border flex items-center justify-between">
                    <div>
                      <Badge tone="blue">{h.newStatus}</Badge> <span className="ml-1.5">{h.reason}</span>
                    </div>
                    <span className="text-[11px] text-slate-500">{h.createdAt ? formatDateIST(h.createdAt) : ''}</span>
                  </div>
                ))}
                {(singleHistoryRes?.priceHistory || []).map((ph: { _id: string; previousPricePaise: number; newPricePaise: number; reason?: string; createdAt?: string }) => (
                  <div key={ph._id} className="p-2.5 rounded-xl bg-emerald-50/50 border flex items-center justify-between">
                    <div>
                      Price: {formatINR(ph.previousPricePaise)} → <b>{formatINR(ph.newPricePaise)}</b> ({ph.reason})
                    </div>
                    <span className="text-[11px] text-slate-500">{ph.createdAt ? formatDateIST(ph.createdAt) : ''}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  );
}
