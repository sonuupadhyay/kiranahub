import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FolderTree,
  Layers,
  Package,
  PackagePlus,
  Plus,
  Ruler,
  Search,
  SlidersHorizontal,
  Tag,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';

function localizeCatalogItem(
  item: { name?: string; nameI18n?: { hi?: string } } | null | undefined,
  isHindi: boolean
): string {
  if (!item) return '';
  return localizeField(item.name, item.nameI18n, isHindi ? 'hi' : 'en');
}

export type CatalogueSubTab =
  | 'categories'
  | 'subcategories'
  | 'brands'
  | 'attributes'
  | 'units'
  | 'packaging'
  | 'master-products'
  | 'approvals';

interface CategoryRecord {
  _id: string;
  name: string;
  nameI18n?: { hi?: string };
  slug: string;
  description?: string;
  descriptionI18n?: { hi?: string };
  imageUrl?: string;
  icon?: string;
  parentCategoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string } | string | null;
  displayOrder: number;
  isActive: boolean;
  isVisible?: boolean;
  subcategoriesCount?: number;
  masterProductsCount?: number;
  sellerProductsCount?: number;
}

interface TaxonomyRecord {
  _id: string;
  kind: 'brand' | 'attribute' | 'unit' | 'packaging';
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  logoUrl?: string;
  assignedCategoryIds?: Array<{ _id: string; name: string; slug?: string } | string>;
  metadata?: {
    dataType?: string;
    options?: string[];
    [key: string]: unknown;
  };
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

interface MasterVariantItem {
  sku: string;
  barcode?: string;
  label: string;
  unit: string;
  packSize: string;
  packagingType?: string;
  suggestedMrpPaise?: number;
}

interface MasterProductRecord {
  _id: string;
  name: string;
  nameI18n?: { hi?: string };
  sku: string;
  barcode?: string;
  images: string[];
  description?: string;
  categoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string } | string;
  subcategoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string } | string | null;
  brand: string;
  attributes?: Record<string, string>;
  unit: string;
  packSize: string;
  packagingType?: string;
  hsnCode?: string;
  taxClass?: string;
  gstBps?: number;
  suggestedMrpPaise: number;
  variants: MasterVariantItem[];
  status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'active' | 'inactive' | 'discontinued';
  isActive: boolean;
  visibility: 'public' | 'b2c_only' | 'b2b_only' | 'hidden';
  retailerListingsCount?: number;
  wholesalerListingsCount?: number;
  approvalHistory?: Array<{ action: string; reason?: string; notes?: string; actedAt: string }>;
  createdAt: string;
  updatedAt: string;
}

interface ApprovalRequestRecord {
  _id: string;
  sellerType: 'shop' | 'wholesaler';
  sellerName: string;
  requestType: 'new_master_product' | 'variant_addition';
  status: 'pending' | 'approved' | 'rejected' | 'modification_requested';
  name: string;
  nameHi?: string;
  sku?: string;
  barcode?: string;
  brand: string;
  categoryId?: { _id: string; name: string; nameI18n?: { hi?: string } } | string;
  subcategoryId?: { _id: string; name: string; nameI18n?: { hi?: string } } | string | null;
  unit: string;
  packSize: string;
  packagingType?: string;
  taxClass?: string;
  gstBps?: number;
  suggestedMrpPaise: number;
  sellerPricePaise: number;
  wholesalePricePaise?: number;
  moq?: number;
  initialStock: number;
  description?: string;
  images: string[];
  adminNotes?: string;
  rejectionReason?: string;
  masterProductId?: { _id: string; name: string; sku: string } | string | null;
  createdAt: string;
}

function statusTone(status: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (status === 'active' || status === 'approved') return 'green';
  if (status === 'pending' || status === 'pending_approval' || status === 'modification_requested') return 'amber';
  if (status === 'rejected' || status === 'discontinued') return 'red';
  return 'slate';
}

export function AdminCatalogueManagement({
  initialTab = 'master-products',
  onNotify,
}: {
  initialTab?: CatalogueSubTab;
  onNotify: (msg: string) => void;
}) {
  const { t } = useTranslation('admin');
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [subTab, setSubTab] = useState<CatalogueSubTab>(initialTab);

  // Shared categories list (all root + subcategories)
  const { data: allCategories = [], isLoading: loadingCats } = useQuery<CategoryRecord[]>({
    queryKey: ['admin-catalogue-categories'],
    queryFn: async () => (await api.get('/admin/catalogue/categories')).data.data,
  });

  const rootCategories = useMemo(
    () => allCategories.filter((c) => !c.parentCategoryId),
    [allCategories]
  );
  const subCategories = useMemo(
    () => allCategories.filter((c) => Boolean(c.parentCategoryId)),
    [allCategories]
  );

  const { data: taxonomyItems = [], isLoading: loadingTax } = useQuery<TaxonomyRecord[]>({
    queryKey: ['admin-catalogue-taxonomy'],
    queryFn: async () => (await api.get('/admin/catalogue/taxonomy')).data.data,
  });

  const brands = useMemo(() => taxonomyItems.filter((x) => x.kind === 'brand'), [taxonomyItems]);
  const attributes = useMemo(() => taxonomyItems.filter((x) => x.kind === 'attribute'), [taxonomyItems]);
  const units = useMemo(() => taxonomyItems.filter((x) => x.kind === 'unit'), [taxonomyItems]);
  const packagingTypes = useMemo(() => taxonomyItems.filter((x) => x.kind === 'packaging'), [taxonomyItems]);

  // ── Category / Subcategory state ─────────────────────────────
  const [catSearch, setCatSearch] = useState('');
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [catForm, setCatForm] = useState({
    name: '',
    nameHi: '',
    description: '',
    descriptionHi: '',
    imageUrl: '',
    icon: '',
    parentCategoryId: '',
    displayOrder: '0',
    isActive: true,
    isVisible: true,
  });

  const resetCatForm = (isSub = false) => {
    setEditingCatId(null);
    setCatForm({
      name: '',
      nameHi: '',
      description: '',
      descriptionHi: '',
      imageUrl: '',
      icon: '',
      parentCategoryId: isSub ? rootCategories[0]?._id || '' : '',
      displayOrder: '0',
      isActive: true,
      isVisible: true,
    });
  };

  // ── Taxonomy (Brand / Attribute / Unit / Packaging) state ────
  const [taxSearch, setTaxSearch] = useState('');
  const [editingTaxId, setEditingTaxId] = useState<string | null>(null);
  const [taxForm, setTaxForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    logoUrl: '',
    assignedCategoryIds: [] as string[],
    dataType: 'text',
    optionsCsv: '',
    isActive: true,
  });

  const resetTaxForm = () => {
    setEditingTaxId(null);
    setTaxForm({
      code: '',
      name: '',
      nameHi: '',
      description: '',
      logoUrl: '',
      assignedCategoryIds: [],
      dataType: 'text',
      optionsCsv: '',
      isActive: true,
    });
  };

  // ── Master Products state ────────────────────────────────────
  const [mpSearch, setMpSearch] = useState('');
  const [mpCategoryFilter, setMpCategoryFilter] = useState('');
  const [mpBrandFilter, setMpBrandFilter] = useState('');
  const [mpStatusFilter, setMpStatusFilter] = useState('');
  const [mpSortBy, setMpSortBy] = useState<'createdAt' | 'name' | 'sku' | 'suggestedMrpPaise'>('createdAt');
  const [mpSortDir, setMpSortDir] = useState<'asc' | 'desc'>('desc');
  const [mpPage, setMpPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editingMpId, setEditingMpId] = useState<string | null>(null);
  const [inspectMpId, setInspectMpId] = useState<string | null>(null);

  const [mpForm, setMpForm] = useState({
    name: '',
    nameHi: '',
    sku: '',
    barcode: '',
    imagesCsv: '',
    description: '',
    categoryId: '',
    subcategoryId: '',
    brand: '',
    unit: 'kg',
    packSize: '1 kg',
    packagingType: 'Pouch',
    hsnCode: '',
    taxClass: 'GST 5%',
    gstBps: '500',
    suggestedMrpRupees: '',
    status: 'active' as MasterProductRecord['status'],
    visibility: 'public' as 'public' | 'b2c_only' | 'b2b_only' | 'hidden',
    attributesPairs: [{ key: 'Shelf Life', value: '' }] as Array<{ key: string; value: string }>,
    variants: [] as Array<{
      sku: string;
      barcode: string;
      label: string;
      unit: string;
      packSize: string;
      packagingType: string;
      suggestedMrpRupees: string;
    }>,
  });

  const resetMpForm = () => {
    setEditingMpId(null);
    setMpForm({
      name: '',
      nameHi: '',
      sku: '',
      barcode: '',
      imagesCsv: '',
      description: '',
      categoryId: rootCategories[0]?._id || '',
      subcategoryId: '',
      brand: brands[0]?.name || '',
      unit: units[0]?.code || 'kg',
      packSize: '1 kg',
      packagingType: packagingTypes[0]?.name || 'Pouch',
      hsnCode: '',
      taxClass: 'GST 5%',
      gstBps: '500',
      suggestedMrpRupees: '',
      status: 'active',
      visibility: 'public',
      attributesPairs: [{ key: 'Shelf Life', value: '' }],
      variants: [],
    });
  };

  const { data: masterProductsRes, isLoading: loadingMp } = useQuery<{
    items: MasterProductRecord[];
    pagination: { page: number; limit: number; total: number; pages: number };
  }>({
    queryKey: ['admin-master-products', mpSearch, mpCategoryFilter, mpBrandFilter, mpStatusFilter, mpSortBy, mpSortDir, mpPage],
    queryFn: async () =>
      (
        await api.get('/admin/catalogue/master-products', {
          params: {
            search: mpSearch || undefined,
            categoryId: mpCategoryFilter || undefined,
            brand: mpBrandFilter || undefined,
            status: mpStatusFilter || undefined,
            sortBy: mpSortBy,
            sortDir: mpSortDir,
            page: mpPage,
            limit: 15,
          },
        })
      ).data.data,
  });

  const { data: inspectMpData } = useQuery<{
    record: MasterProductRecord;
    sellerListings: Array<{
      _id: string;
      sellerType: 'shop' | 'wholesaler';
      sellerName: string;
      sellerPincode?: string;
      mrpPaise: number;
      sellingPricePaise: number;
      wholesalePricePaise?: number;
      availableStock: number;
      isActive: boolean;
    }>;
  }>({
    queryKey: ['admin-master-product-detail', inspectMpId],
    enabled: Boolean(inspectMpId),
    queryFn: async () => (await api.get(`/admin/catalogue/master-products/${inspectMpId}`)).data.data,
  });

  // ── Approval Requests state ──────────────────────────────────
  const [reqStatusFilter, setReqStatusFilter] = useState<'pending' | 'modification_requested' | 'approved' | 'rejected' | 'all'>('pending');
  const [reqSellerTypeFilter, setReqSellerTypeFilter] = useState<'' | 'shop' | 'wholesaler'>('');
  const [reqSearch, setReqSearch] = useState('');
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});

  const { data: approvalRequests = [], isLoading: loadingReqs } = useQuery<ApprovalRequestRecord[]>({
    queryKey: ['admin-catalogue-approvals', reqStatusFilter, reqSellerTypeFilter, reqSearch],
    queryFn: async () =>
      (
        await api.get('/admin/catalogue/approval-requests', {
          params: {
            status: reqStatusFilter === 'all' ? undefined : reqStatusFilter,
            sellerType: reqSellerTypeFilter || undefined,
            search: reqSearch || undefined,
          },
        })
      ).data.data,
  });

  const invalidateCatalogue = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-catalogue-categories'] }),
      qc.invalidateQueries({ queryKey: ['admin-catalogue-taxonomy'] }),
      qc.invalidateQueries({ queryKey: ['admin-master-products'] }),
      qc.invalidateQueries({ queryKey: ['admin-catalogue-approvals'] }),
      qc.invalidateQueries({ queryKey: ['admin-categories'] }),
    ]);
  };

  const tabsList: Array<{ id: CatalogueSubTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'master-products', label: t('catalogue.tabs.masterProducts'), icon: <Boxes className="w-3.5 h-3.5" />, badge: masterProductsRes?.pagination.total },
    { id: 'approvals', label: t('catalogue.tabs.approvals'), icon: <ClipboardCheck className="w-3.5 h-3.5" />, badge: approvalRequests.filter((r) => r.status === 'pending').length || undefined },
    { id: 'categories', label: t('catalogue.tabs.categories'), icon: <Layers className="w-3.5 h-3.5" />, badge: rootCategories.length },
    { id: 'subcategories', label: t('catalogue.tabs.subcategories'), icon: <FolderTree className="w-3.5 h-3.5" />, badge: subCategories.length },
    { id: 'brands', label: t('catalogue.tabs.brands'), icon: <Tag className="w-3.5 h-3.5" />, badge: brands.length },
    { id: 'attributes', label: t('catalogue.tabs.attributes'), icon: <SlidersHorizontal className="w-3.5 h-3.5" />, badge: attributes.length },
    { id: 'units', label: t('catalogue.tabs.units'), icon: <Ruler className="w-3.5 h-3.5" />, badge: units.length },
    { id: 'packaging', label: t('catalogue.tabs.packaging'), icon: <Package className="w-3.5 h-3.5" />, badge: packagingTypes.length },
  ];

  // Filter categories list for current mode (root vs subcategories)
  const displayedCategories = useMemo(() => {
    const base = subTab === 'subcategories' ? subCategories : rootCategories;
    const q = catSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.nameI18n?.hi || '').toLowerCase().includes(q) ||
        (c.slug || '').toLowerCase().includes(q)
    );
  }, [subTab, rootCategories, subCategories, catSearch]);

  // Taxonomy items filtered by active subTab kind
  const activeTaxKind: TaxonomyRecord['kind'] | null =
    subTab === 'brands'
      ? 'brand'
      : subTab === 'attributes'
      ? 'attribute'
      : subTab === 'units'
      ? 'unit'
      : subTab === 'packaging'
      ? 'packaging'
      : null;

  const displayedTaxItems = useMemo(() => {
    if (!activeTaxKind) return [];
    const base = taxonomyItems.filter((x) => x.kind === activeTaxKind);
    const q = taxSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (x) =>
        x.name.toLowerCase().includes(q) ||
        x.code.toLowerCase().includes(q) ||
        (x.nameHi || '').toLowerCase().includes(q)
    );
  }, [activeTaxKind, taxonomyItems, taxSearch]);

  const subcategoriesForSelectedRoot = useMemo(() => {
    const cid = mpForm.categoryId || rootCategories[0]?._id;
    return subCategories.filter((sc) => {
      const pId = typeof sc.parentCategoryId === 'object' && sc.parentCategoryId ? sc.parentCategoryId._id : sc.parentCategoryId;
      return String(pId || '') === String(cid || '');
    });
  }, [subCategories, mpForm.categoryId, rootCategories]);

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/admin/catalogue/master-products/export', {
        params: {
          search: mpSearch || undefined,
          categoryId: mpCategoryFilter || undefined,
          brand: mpBrandFilter || undefined,
          status: mpStatusFilter || undefined,
        },
        responseType: 'blob',
      });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-master-catalogue-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <Card className="p-4 sm:p-5 bg-gradient-to-r from-blue-50/90 via-white to-indigo-50/80 border-blue-200/80">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Boxes className="w-5 h-5 text-blue-600" />
              {t('catalogue.title')}
            </h2>
            <p className="text-xs text-slate-600 mt-0.5">{t('catalogue.subtitle')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="blue">{rootCategories.length} {t('catalogue.tabs.categories')}</Badge>
            <Badge tone="slate">{brands.length} {t('catalogue.tabs.brands')}</Badge>
            <Badge tone="green">{masterProductsRes?.pagination.total ?? 0} {t('catalogue.tabs.masterProducts')}</Badge>
          </div>
        </div>

        {/* Sub-module Pills */}
        <div className="mt-4 flex flex-wrap gap-1.5">
          {tabsList.map((tabItem) => {
            const active = subTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                onClick={() => {
                  setSubTab(tabItem.id);
                  if (tabItem.id === 'categories') resetCatForm(false);
                  if (tabItem.id === 'subcategories') resetCatForm(true);
                  if (['brands', 'attributes', 'units', 'packaging'].includes(tabItem.id)) resetTaxForm();
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-all border ${
                  active
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-blue-300 hover:bg-blue-50/60'
                }`}
              >
                {tabItem.icon}
                <span>{tabItem.label}</span>
                {tabItem.badge !== undefined && (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${
                      active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'
                    }`}
                  >
                    {tabItem.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 1 & 2. CATEGORIES & SUBCATEGORIES                               */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {(subTab === 'categories' || subTab === 'subcategories') && (
        <div className="grid lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5 p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-slate-900">
                {editingCatId
                  ? isHindi
                    ? 'संपादित करें'
                    : 'Edit Record'
                  : subTab === 'subcategories'
                  ? isHindi
                    ? 'नई उप-श्रेणी जोड़ें'
                    : 'Create Subcategory'
                  : isHindi
                  ? 'नई श्रेणी जोड़ें'
                  : 'Create Category'}
              </h3>
              {editingCatId && (
                <button
                  onClick={() => resetCatForm(subTab === 'subcategories')}
                  className="text-xs text-slate-500 hover:text-slate-800 underline"
                >
                  {t('catalogue.actions.cancelEdit')}
                </button>
              )}
            </div>

            <form
              className="space-y-2.5 text-xs"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const payload = {
                    name: catForm.name.trim(),
                    nameHi: catForm.nameHi.trim() || undefined,
                    description: catForm.description.trim() || undefined,
                    descriptionHi: catForm.descriptionHi.trim() || undefined,
                    imageUrl: catForm.imageUrl.trim() || undefined,
                    icon: catForm.icon.trim() || undefined,
                    parentCategoryId:
                      subTab === 'subcategories'
                        ? catForm.parentCategoryId || rootCategories[0]?._id || null
                        : null,
                    displayOrder: Number(catForm.displayOrder || 0),
                    isActive: catForm.isActive,
                    isVisible: catForm.isVisible,
                  };
                  if (editingCatId) {
                    await api.patch(`/admin/catalogue/categories/${editingCatId}`, payload);
                    onNotify(isHindi ? 'श्रेणी अपडेट हो गई' : 'Category updated');
                  } else {
                    await api.post('/admin/catalogue/categories', payload);
                    onNotify(isHindi ? 'श्रेणी बनाई गई' : 'Category created');
                  }
                  resetCatForm(subTab === 'subcategories');
                  await invalidateCatalogue();
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              {subTab === 'subcategories' && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.parentCategory')} *</label>
                  <select
                    required
                    value={catForm.parentCategoryId || rootCategories[0]?._id || ''}
                    onChange={(e) => setCatForm((s) => ({ ...s, parentCategoryId: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    {rootCategories.map((rc) => (
                      <option key={rc._id} value={rc._id}>
                        {localizeCatalogItem(rc, isHindi)}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.name')} *</label>
                  <input
                    required
                    value={catForm.name}
                    onChange={(e) => setCatForm((s) => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                  <input
                    value={catForm.nameHi}
                    onChange={(e) => setCatForm((s) => ({ ...s, nameHi: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.imageUrl')}</label>
                  <input
                    value={catForm.imageUrl}
                    onChange={(e) => setCatForm((s) => ({ ...s, imageUrl: e.target.value }))}
                    placeholder="https://..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.icon')}</label>
                  <input
                    value={catForm.icon}
                    onChange={(e) => setCatForm((s) => ({ ...s, icon: e.target.value }))}
                    placeholder="🌾"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.description')}</label>
                <textarea
                  rows={2}
                  value={catForm.description}
                  onChange={(e) => setCatForm((s) => ({ ...s, description: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              <div className="grid grid-cols-3 gap-2 items-center pt-1">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.displayOrder')}</label>
                  <input
                    type="number"
                    value={catForm.displayOrder}
                    onChange={(e) => setCatForm((s) => ({ ...s, displayOrder: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 pt-4">
                  <input
                    type="checkbox"
                    checked={catForm.isActive}
                    onChange={(e) => setCatForm((s) => ({ ...s, isActive: e.target.checked }))}
                  />
                  {t('catalogue.fields.active')}
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 pt-4">
                  <input
                    type="checkbox"
                    checked={catForm.isVisible}
                    onChange={(e) => setCatForm((s) => ({ ...s, isVisible: e.target.checked }))}
                  />
                  {t('catalogue.fields.visible')}
                </label>
              </div>

              <Button type="submit" size="sm" className="w-full">
                {editingCatId ? t('catalogue.actions.saveChanges') : t('catalogue.actions.create')}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={catSearch}
                  onChange={(e) => setCatSearch(e.target.value)}
                  placeholder={isHindi ? 'नाम या स्लग से खोजें...' : 'Search by name or slug...'}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>
              <span className="text-xs text-slate-500 font-semibold">
                {displayedCategories.length} {isHindi ? 'रिकॉर्ड' : 'records'}
              </span>
            </div>

            {loadingCats ? (
              <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {displayedCategories.map((c) => {
                  const parentObj = typeof c.parentCategoryId === 'object' && c.parentCategoryId ? c.parentCategoryId : null;
                  return (
                    <div
                      key={c._id}
                      className="p-3 rounded-xl border border-slate-200 bg-white hover:border-blue-300 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        {c.imageUrl ? (
                          <img src={c.imageUrl} alt={c.name} className="w-10 h-10 rounded-lg object-cover border border-slate-200" />
                        ) : (
                          <div className="w-10 h-10 rounded-lg bg-blue-50 text-blue-700 flex items-center justify-center font-bold text-base">
                            {c.icon || c.name.slice(0, 1)}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-bold text-sm text-slate-900 truncate">{localizeCatalogItem(c, isHindi)}</span>
                            <Badge tone={c.isActive ? 'green' : 'slate'}>
                              {c.isActive ? t('catalogue.statuses.active') : t('catalogue.statuses.inactive')}
                            </Badge>
                            {c.isVisible === false && <Badge tone="amber">Hidden</Badge>}
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {parentObj ? `${localizeCatalogItem(parentObj, isHindi)} • ` : ''}
                            #{c.displayOrder} • {c.masterProductsCount ?? 0} {isHindi ? 'मास्टर उत्पाद' : 'master'} •{' '}
                            {c.sellerProductsCount ?? 0} {isHindi ? 'लिस्टिंग' : 'seller'}
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingCatId(c._id);
                            setCatForm({
                              name: c.name,
                              nameHi: c.nameI18n?.hi || '',
                              description: c.description || '',
                              descriptionHi: c.descriptionI18n?.hi || '',
                              imageUrl: c.imageUrl || '',
                              icon: c.icon || '',
                              parentCategoryId: parentObj?._id || '',
                              displayOrder: String(c.displayOrder || 0),
                              isActive: c.isActive,
                              isVisible: c.isVisible !== false,
                            });
                          }}
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            try {
                              await api.patch(`/admin/catalogue/categories/${c._id}`, { isActive: !c.isActive });
                              await invalidateCatalogue();
                            } catch (err) {
                              onNotify(getApiError(err));
                            }
                          }}
                        >
                          {c.isActive ? t('catalogue.actions.deactivate') : t('catalogue.actions.activate')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.delete(`/admin/catalogue/categories/${c._id}`);
                              onNotify(isHindi ? 'श्रेणी हटाई गई' : 'Category deleted');
                              await invalidateCatalogue();
                            } catch (err) {
                              onNotify(getApiError(err));
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
                {displayedCategories.length === 0 && (
                  <p className="text-xs text-slate-500 text-center py-8">{isHindi ? 'कोई रिकॉर्ड नहीं मिला।' : 'No categories found.'}</p>
                )}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 3, 4, 5, 6. BRANDS / ATTRIBUTES / UNITS / PACKAGING TYPES       */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {activeTaxKind && (
        <div className="grid lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5 p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-slate-900">
                {editingTaxId ? t('catalogue.actions.edit') : t('catalogue.actions.create')} ({t(`catalogue.tabs.${subTab}` as any)})
              </h3>
              {editingTaxId && (
                <button onClick={resetTaxForm} className="text-xs text-slate-500 underline">
                  {t('catalogue.actions.cancelEdit')}
                </button>
              )}
            </div>

            <form
              className="space-y-2.5 text-xs"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const payload: Record<string, unknown> = {
                    kind: activeTaxKind,
                    code: taxForm.code.trim(),
                    name: taxForm.name.trim(),
                    nameHi: taxForm.nameHi.trim() || undefined,
                    description: taxForm.description.trim() || undefined,
                    logoUrl: activeTaxKind === 'brand' ? taxForm.logoUrl.trim() || undefined : undefined,
                    assignedCategoryIds:
                      activeTaxKind === 'brand' || activeTaxKind === 'attribute'
                        ? taxForm.assignedCategoryIds
                        : undefined,
                    metadata:
                      activeTaxKind === 'attribute'
                        ? {
                            dataType: taxForm.dataType,
                            options: taxForm.optionsCsv
                              .split(',')
                              .map((x) => x.trim())
                              .filter(Boolean),
                          }
                        : undefined,
                    isActive: taxForm.isActive,
                  };
                  if (editingTaxId) {
                    await api.patch(`/admin/catalogue/taxonomy/${editingTaxId}`, payload);
                    onNotify(isHindi ? 'अपडेट सहेजा गया' : 'Saved successfully');
                  } else {
                    await api.post('/admin/catalogue/taxonomy', payload);
                    onNotify(isHindi ? 'नया आइटम जोड़ा गया' : 'Created successfully');
                  }
                  resetTaxForm();
                  await invalidateCatalogue();
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.code')} *</label>
                  <input
                    required
                    disabled={Boolean(editingTaxId)}
                    value={taxForm.code}
                    onChange={(e) => setTaxForm((s) => ({ ...s, code: e.target.value }))}
                    placeholder={activeTaxKind === 'unit' ? 'kg' : 'code'}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.name')} *</label>
                  <input
                    required
                    value={taxForm.name}
                    onChange={(e) => setTaxForm((s) => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                  <input
                    value={taxForm.nameHi}
                    onChange={(e) => setTaxForm((s) => ({ ...s, nameHi: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              {activeTaxKind === 'brand' && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.imageUrl')}</label>
                  <input
                    value={taxForm.logoUrl}
                    onChange={(e) => setTaxForm((s) => ({ ...s, logoUrl: e.target.value }))}
                    placeholder="https://..."
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              )}

              <div>
                <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.description')}</label>
                <textarea
                  rows={2}
                  value={taxForm.description}
                  onChange={(e) => setTaxForm((s) => ({ ...s, description: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                />
              </div>

              {activeTaxKind === 'attribute' && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.dataType')}</label>
                    <select
                      value={taxForm.dataType}
                      onChange={(e) => setTaxForm((s) => ({ ...s, dataType: e.target.value }))}
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="text">Text</option>
                      <option value="number">Number</option>
                      <option value="select">Select Options</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.options')}</label>
                    <input
                      value={taxForm.optionsCsv}
                      onChange={(e) => setTaxForm((s) => ({ ...s, optionsCsv: e.target.value }))}
                      placeholder="100g, 500g, 1kg"
                      className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                    />
                  </div>
                </div>
              )}

              {(activeTaxKind === 'brand' || activeTaxKind === 'attribute') && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.assignedCategories')}</label>
                  <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto p-2 border border-slate-200 rounded-xl bg-slate-50/70">
                    {rootCategories.map((rc) => {
                      const checked = taxForm.assignedCategoryIds.includes(rc._id);
                      return (
                        <button
                          key={rc._id}
                          type="button"
                          onClick={() =>
                            setTaxForm((s) => ({
                              ...s,
                              assignedCategoryIds: checked
                                ? s.assignedCategoryIds.filter((x) => x !== rc._id)
                                : [...s.assignedCategoryIds, rc._id],
                            }))
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${
                            checked ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                          }`}
                        >
                          {localizeCatalogItem(rc, isHindi)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={taxForm.isActive}
                  onChange={(e) => setTaxForm((s) => ({ ...s, isActive: e.target.checked }))}
                />
                {t('catalogue.fields.active')}
              </label>

              <Button type="submit" size="sm" className="w-full">
                {editingTaxId ? t('catalogue.actions.saveChanges') : t('catalogue.actions.create')}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="relative flex-1">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  value={taxSearch}
                  onChange={(e) => setTaxSearch(e.target.value)}
                  placeholder={isHindi ? 'कोड या नाम से खोजें...' : 'Search by code or name...'}
                  className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                />
              </div>
              <span className="text-xs text-slate-500 font-semibold">{displayedTaxItems.length}</span>
            </div>

            {loadingTax ? (
              <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : (
              <div className="space-y-2 max-h-[540px] overflow-y-auto pr-1">
                {displayedTaxItems.map((item) => (
                  <div
                    key={item._id}
                    className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      {item.logoUrl && (
                        <img src={item.logoUrl} alt={item.name} className="w-9 h-9 rounded-lg object-contain border border-slate-200 p-0.5" />
                      )}
                      <div>
                        <div className="flex items-center gap-1.5">
                          <span className="font-bold text-sm text-slate-900">
                            {isHindi && item.nameHi ? item.nameHi : item.name}
                          </span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{item.code}</span>
                          <Badge tone={item.isActive ? 'green' : 'slate'}>
                            {item.isActive ? t('catalogue.statuses.active') : t('catalogue.statuses.inactive')}
                          </Badge>
                        </div>
                        {item.description && <p className="text-[11px] text-slate-500">{item.description}</p>}
                        {Array.isArray(item.assignedCategoryIds) && item.assignedCategoryIds.length > 0 && (
                          <div className="flex flex-wrap gap-1 mt-1">
                            {item.assignedCategoryIds.map((c) => (
                              <span key={typeof c === 'string' ? c : c._id} className="text-[10px] px-1.5 py-0.5 rounded bg-blue-50 text-blue-700">
                                {typeof c === 'string' ? c : localizeCatalogItem(c, isHindi)}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingTaxId(item._id);
                          setTaxForm({
                            code: item.code,
                            name: item.name,
                            nameHi: item.nameHi || '',
                            description: item.description || '',
                            logoUrl: item.logoUrl || '',
                            assignedCategoryIds: (item.assignedCategoryIds || []).map((c) => (typeof c === 'string' ? c : c._id)),
                            dataType: item.metadata?.dataType || 'text',
                            optionsCsv: Array.isArray(item.metadata?.options) ? item.metadata.options.join(', ') : '',
                            isActive: item.isActive,
                          });
                        }}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await api.patch(`/admin/catalogue/taxonomy/${item._id}`, { isActive: !item.isActive });
                            await invalidateCatalogue();
                          } catch (err) {
                            onNotify(getApiError(err));
                          }
                        }}
                      >
                        {item.isActive ? t('catalogue.actions.deactivate') : t('catalogue.actions.activate')}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={async () => {
                          try {
                            await api.delete(`/admin/catalogue/taxonomy/${item._id}`);
                            onNotify(isHindi ? 'आइटम हटाया गया' : 'Deleted');
                            await invalidateCatalogue();
                          } catch (err) {
                            onNotify(getApiError(err));
                          }
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 7. MASTER PRODUCT CATALOGUE + VARIANT BUILDER + BULK STATUS     */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {subTab === 'master-products' && (
        <div className="space-y-4">
          {/* Creation / Editor Panel */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                <PackagePlus className="w-4 h-4 text-blue-600" />
                {editingMpId
                  ? isHindi
                    ? 'मास्टर उत्पाद संपादित करें'
                    : 'Edit Master Product'
                  : isHindi
                  ? 'नया मास्टर उत्पाद बनाएँ'
                  : 'Create Master Product'}
              </h3>
              {editingMpId && (
                <button onClick={resetMpForm} className="text-xs text-slate-500 underline">
                  {t('catalogue.actions.cancelEdit')}
                </button>
              )}
            </div>

            <form
              className="space-y-3 text-xs"
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const attrs: Record<string, string> = {};
                  for (const pair of mpForm.attributesPairs) {
                    if (pair.key.trim() && pair.value.trim()) {
                      attrs[pair.key.trim()] = pair.value.trim();
                    }
                  }
                  const payload = {
                    name: mpForm.name.trim(),
                    nameHi: mpForm.nameHi.trim() || undefined,
                    sku: mpForm.sku.trim(),
                    barcode: mpForm.barcode.trim() || undefined,
                    images: mpForm.imagesCsv
                      .split(/[,\n]/)
                      .map((x) => x.trim())
                      .filter(Boolean),
                    description: mpForm.description.trim() || undefined,
                    categoryId: mpForm.categoryId || rootCategories[0]?._id,
                    subcategoryId: mpForm.subcategoryId || null,
                    brand: mpForm.brand.trim(),
                    attributes: attrs,
                    unit: mpForm.unit,
                    packSize: mpForm.packSize.trim(),
                    packagingType: mpForm.packagingType,
                    hsnCode: mpForm.hsnCode.trim() || undefined,
                    taxClass: mpForm.taxClass.trim() || 'GST 5%',
                    gstBps: Number(mpForm.gstBps || 0),
                    suggestedMrpPaise: toPaiseInput(Number(mpForm.suggestedMrpRupees || 0)),
                    status: mpForm.status,
                    visibility: mpForm.visibility,
                    variants: mpForm.variants
                      .filter((v) => v.sku.trim() && v.label.trim())
                      .map((v) => ({
                        sku: v.sku.trim(),
                        barcode: v.barcode.trim() || undefined,
                        label: v.label.trim(),
                        unit: v.unit || mpForm.unit,
                        packSize: v.packSize.trim() || mpForm.packSize,
                        packagingType: v.packagingType || mpForm.packagingType,
                        suggestedMrpPaise: v.suggestedMrpRupees ? toPaiseInput(Number(v.suggestedMrpRupees)) : undefined,
                      })),
                  };
                  if (editingMpId) {
                    await api.patch(`/admin/catalogue/master-products/${editingMpId}`, payload);
                    onNotify(isHindi ? 'मास्टर उत्पाद अपडेट किया गया' : 'Master product updated');
                  } else {
                    await api.post('/admin/catalogue/master-products', payload);
                    onNotify(isHindi ? 'मास्टर उत्पाद बनाया गया' : 'Master product created');
                  }
                  resetMpForm();
                  await invalidateCatalogue();
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.name')} *</label>
                  <input
                    required
                    value={mpForm.name}
                    onChange={(e) => setMpForm((s) => ({ ...s, name: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                  <input
                    value={mpForm.nameHi}
                    onChange={(e) => setMpForm((s) => ({ ...s, nameHi: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.sku')} *</label>
                  <input
                    required
                    value={mpForm.sku}
                    onChange={(e) => setMpForm((s) => ({ ...s, sku: e.target.value }))}
                    placeholder="M-AASH-5KG"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.barcode')}</label>
                  <input
                    value={mpForm.barcode}
                    onChange={(e) => setMpForm((s) => ({ ...s, barcode: e.target.value }))}
                    placeholder="8901234567890"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.category')} *</label>
                  <select
                    required
                    value={mpForm.categoryId || rootCategories[0]?._id || ''}
                    onChange={(e) => setMpForm((s) => ({ ...s, categoryId: e.target.value, subcategoryId: '' }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    {rootCategories.map((c) => (
                      <option key={c._id} value={c._id}>
                        {localizeCatalogItem(c, isHindi)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.subcategory')}</label>
                  <select
                    value={mpForm.subcategoryId}
                    onChange={(e) => setMpForm((s) => ({ ...s, subcategoryId: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    <option value="">-- {isHindi ? 'कोई नहीं' : 'None'} --</option>
                    {subcategoriesForSelectedRoot.map((sc) => (
                      <option key={sc._id} value={sc._id}>
                        {localizeCatalogItem(sc, isHindi)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.brand')} *</label>
                  <input
                    required
                    list="admin-brand-options"
                    value={mpForm.brand}
                    onChange={(e) => setMpForm((s) => ({ ...s, brand: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                  <datalist id="admin-brand-options">
                    {brands.map((b) => (
                      <option key={b._id} value={b.name} />
                    ))}
                  </datalist>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.suggestedMrp')} *</label>
                  <input
                    required
                    type="number"
                    min="0"
                    step="0.01"
                    value={mpForm.suggestedMrpRupees}
                    onChange={(e) => setMpForm((s) => ({ ...s, suggestedMrpRupees: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.unit')} *</label>
                  <select
                    value={mpForm.unit}
                    onChange={(e) => setMpForm((s) => ({ ...s, unit: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    {units.map((u) => (
                      <option key={u._id} value={u.code}>
                        {isHindi && u.nameHi ? `${u.nameHi} (${u.code})` : `${u.name} (${u.code})`}
                      </option>
                    ))}
                    {units.length === 0 && (
                      <>
                        <option value="kg">kg</option>
                        <option value="g">g</option>
                        <option value="l">l</option>
                        <option value="ml">ml</option>
                        <option value="piece">piece</option>
                        <option value="pack">pack</option>
                      </>
                    )}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.packSize')} *</label>
                  <input
                    required
                    value={mpForm.packSize}
                    onChange={(e) => setMpForm((s) => ({ ...s, packSize: e.target.value }))}
                    placeholder="5 kg"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.packagingType')}</label>
                  <select
                    value={mpForm.packagingType}
                    onChange={(e) => setMpForm((s) => ({ ...s, packagingType: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white"
                  >
                    {packagingTypes.map((pk) => (
                      <option key={pk._id} value={pk.name}>
                        {isHindi && pk.nameHi ? pk.nameHi : pk.name}
                      </option>
                    ))}
                    {packagingTypes.length === 0 && <option value="Pouch">Pouch</option>}
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.status')}</label>
                    <select
                      value={mpForm.status}
                      onChange={(e) => setMpForm((s) => ({ ...s, status: e.target.value as MasterProductRecord['status'] }))}
                      className="w-full px-2 py-2 border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="active">{t('catalogue.statuses.active')}</option>
                      <option value="approved">{t('catalogue.statuses.approved')}</option>
                      <option value="draft">{t('catalogue.statuses.draft')}</option>
                      <option value="pending_approval">{t('catalogue.statuses.pending_approval')}</option>
                      <option value="inactive">{t('catalogue.statuses.inactive')}</option>
                      <option value="discontinued">{t('catalogue.statuses.discontinued')}</option>
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.visibility')}</label>
                    <select
                      value={mpForm.visibility}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          visibility: e.target.value as 'public' | 'b2c_only' | 'b2b_only' | 'hidden',
                        }))
                      }
                      className="w-full px-2 py-2 border border-slate-300 rounded-xl bg-white"
                    >
                      <option value="public">Public (B2C + B2B)</option>
                      <option value="b2c_only">B2C Only</option>
                      <option value="b2b_only">B2B Only</option>
                      <option value="hidden">Hidden</option>
                    </select>
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-2.5">
                <div className="sm:col-span-2">
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.imageUrl')} (comma separated)</label>
                  <input
                    value={mpForm.imagesCsv}
                    onChange={(e) => setMpForm((s) => ({ ...s, imagesCsv: e.target.value }))}
                    placeholder="/images/products/atta.jpg"
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.taxClass')}</label>
                  <input
                    value={mpForm.taxClass}
                    onChange={(e) => setMpForm((s) => ({ ...s, taxClass: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-xl"
                  />
                </div>
              </div>

              {/* Dynamic Attributes */}
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-700">{t('catalogue.tabs.attributes')}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setMpForm((s) => ({
                        ...s,
                        attributesPairs: [...s.attributesPairs, { key: '', value: '' }],
                      }))
                    }
                    className="text-blue-600 font-bold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> {isHindi ? 'गुण जोड़ें' : 'Add Attribute'}
                  </button>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                  {mpForm.attributesPairs.map((pair, idx) => (
                    <div key={idx} className="flex items-center gap-1">
                      <input
                        list="admin-attr-keys"
                        value={pair.key}
                        onChange={(e) =>
                          setMpForm((s) => ({
                            ...s,
                            attributesPairs: s.attributesPairs.map((p, i) => (i === idx ? { ...p, key: e.target.value } : p)),
                          }))
                        }
                        placeholder="Key (e.g. Flavour)"
                        className="w-1/2 px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                      <input
                        value={pair.value}
                        onChange={(e) =>
                          setMpForm((s) => ({
                            ...s,
                            attributesPairs: s.attributesPairs.map((p, i) => (i === idx ? { ...p, value: e.target.value } : p)),
                          }))
                        }
                        placeholder="Value"
                        className="w-1/2 px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                      />
                    </div>
                  ))}
                  <datalist id="admin-attr-keys">
                    {attributes.map((a) => (
                      <option key={a._id} value={a.name} />
                    ))}
                  </datalist>
                </div>
              </div>

              {/* Variants Builder */}
              <div className="p-3 rounded-xl bg-blue-50/50 border border-blue-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-800">{isHindi ? 'उत्पाद वेरिएंट (Variants)' : 'Product Variants'}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setMpForm((s) => ({
                        ...s,
                        variants: [
                          ...s.variants,
                          {
                            sku: s.sku ? `${s.sku}-V${s.variants.length + 1}` : '',
                            barcode: '',
                            label: '',
                            unit: s.unit,
                            packSize: '',
                            packagingType: s.packagingType,
                            suggestedMrpRupees: '',
                          },
                        ],
                      }))
                    }
                    className="text-blue-700 font-bold inline-flex items-center gap-1"
                  >
                    <Plus className="w-3.5 h-3.5" /> {t('catalogue.actions.addVariant')}
                  </button>
                </div>
                {mpForm.variants.map((v, idx) => (
                  <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-1.5 items-center">
                    <input
                      placeholder="Variant SKU *"
                      value={v.sku}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.map((item, i) => (i === idx ? { ...item, sku: e.target.value } : item)),
                        }))
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                    />
                    <input
                      placeholder="Label (10 kg)"
                      value={v.label}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)),
                        }))
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                    <input
                      placeholder="Pack Size"
                      value={v.packSize}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.map((item, i) => (i === idx ? { ...item, packSize: e.target.value } : item)),
                        }))
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                    <input
                      placeholder="Barcode"
                      value={v.barcode}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.map((item, i) => (i === idx ? { ...item, barcode: e.target.value } : item)),
                        }))
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono"
                    />
                    <input
                      type="number"
                      placeholder="MRP ₹"
                      value={v.suggestedMrpRupees}
                      onChange={(e) =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.map((item, i) =>
                            i === idx ? { ...item, suggestedMrpRupees: e.target.value } : item
                          ),
                        }))
                      }
                      className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setMpForm((s) => ({
                          ...s,
                          variants: s.variants.filter((_, i) => i !== idx),
                        }))
                      }
                      className="px-2 py-1.5 text-rose-600 font-bold text-left"
                    >
                      {t('catalogue.actions.delete')}
                    </button>
                  </div>
                ))}
              </div>

              <Button type="submit" size="sm">
                {editingMpId ? t('catalogue.actions.saveChanges') : t('catalogue.actions.create')}
              </Button>
            </form>
          </Card>

          {/* Search, Filters, Bulk Status, Export */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    value={mpSearch}
                    onChange={(e) => {
                      setMpSearch(e.target.value);
                      setMpPage(1);
                    }}
                    placeholder={isHindi ? 'नाम, SKU, बारकोड या ब्रांड खोजें...' : 'Search name, SKU, barcode, brand...'}
                    className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl"
                  />
                </div>
                <select
                  value={mpCategoryFilter}
                  onChange={(e) => {
                    setMpCategoryFilter(e.target.value);
                    setMpPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
                  {rootCategories.map((c) => (
                    <option key={c._id} value={c._id}>
                      {localizeCatalogItem(c, isHindi)}
                    </option>
                  ))}
                </select>
                <select
                  value={mpBrandFilter}
                  onChange={(e) => {
                    setMpBrandFilter(e.target.value);
                    setMpPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
                  {brands.map((b) => (
                    <option key={b._id} value={b.name}>
                      {b.name}
                    </option>
                  ))}
                </select>
                <select
                  value={mpStatusFilter}
                  onChange={(e) => {
                    setMpStatusFilter(e.target.value);
                    setMpPage(1);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value="">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
                  <option value="active">{t('catalogue.statuses.active')}</option>
                  <option value="approved">{t('catalogue.statuses.approved')}</option>
                  <option value="inactive">{t('catalogue.statuses.inactive')}</option>
                  <option value="discontinued">{t('catalogue.statuses.discontinued')}</option>
                  <option value="pending_approval">{t('catalogue.statuses.pending_approval')}</option>
                  <option value="draft">{t('catalogue.statuses.draft')}</option>
                </select>
                <select
                  value={`${mpSortBy}:${mpSortDir}`}
                  onChange={(e) => {
                    const [by, dir] = e.target.value.split(':') as [typeof mpSortBy, typeof mpSortDir];
                    setMpSortBy(by);
                    setMpSortDir(dir);
                  }}
                  className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
                >
                  <option value="createdAt:desc">{isHindi ? 'नवीनतम पहले' : 'Newest First'}</option>
                  <option value="name:asc">{isHindi ? 'नाम A–Z' : 'Name A–Z'}</option>
                  <option value="sku:asc">SKU A–Z</option>
                  <option value="suggestedMrpPaise:desc">{isHindi ? 'अधिकतम MRP' : 'Highest MRP'}</option>
                </select>
              </div>
              <Button size="sm" variant="outline" onClick={handleExportCsv}>
                <Download className="w-3.5 h-3.5" /> {t('catalogue.actions.exportCsv')}
              </Button>
            </div>

            {selectedIds.length > 0 && (
              <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-blue-900">
                  {selectedIds.length} {isHindi ? 'चयनित' : 'selected'}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['active', 'inactive', 'discontinued'] as const).map((nextSt) => (
                    <Button
                      key={nextSt}
                      size="sm"
                      variant={nextSt === 'active' ? 'primary' : nextSt === 'discontinued' ? 'danger' : 'outline'}
                      onClick={async () => {
                        try {
                          await api.post('/admin/catalogue/master-products/bulk-status', {
                            ids: selectedIds,
                            status: nextSt,
                          });
                          onNotify(isHindi ? 'थोक स्थिति अपडेट हुई' : 'Bulk status updated');
                          setSelectedIds([]);
                          await invalidateCatalogue();
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      {t(`catalogue.statuses.${nextSt}` as any)}
                    </Button>
                  ))}
                  <button onClick={() => setSelectedIds([])} className="text-slate-600 underline ml-2">
                    {t('catalogue.actions.clearSelection')}
                  </button>
                </div>
              </div>
            )}

            {loadingMp ? (
              <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2 pr-2">
                        <input
                          type="checkbox"
                          checked={
                            (masterProductsRes?.items.length || 0) > 0 &&
                            masterProductsRes?.items.every((item) => selectedIds.includes(item._id))
                          }
                          onChange={(e) =>
                            setSelectedIds(
                              e.target.checked ? (masterProductsRes?.items || []).map((i) => i._id) : []
                            )
                          }
                        />
                      </th>
                      <th className="py-2 pr-3">{isHindi ? 'उत्पाद व SKU' : 'Product & SKU'}</th>
                      <th className="py-2 pr-3">{t('catalogue.fields.category')}</th>
                      <th className="py-2 pr-3">{t('catalogue.fields.packSize')}</th>
                      <th className="py-2 pr-3">{t('catalogue.fields.suggestedMrp')}</th>
                      <th className="py-2 pr-3">{isHindi ? 'विक्रेता लिस्टिंग' : 'Seller Listings'}</th>
                      <th className="py-2 pr-3">{t('catalogue.fields.status')}</th>
                      <th className="py-2 text-right">{isHindi ? 'कार्रवाई' : 'Actions'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(masterProductsRes?.items || []).map((mp) => {
                      const catObj = typeof mp.categoryId === 'object' && mp.categoryId ? mp.categoryId : null;
                      return (
                        <tr key={mp._id} className="hover:bg-blue-50/40">
                          <td className="py-2.5 pr-2">
                            <input
                              type="checkbox"
                              checked={selectedIds.includes(mp._id)}
                              onChange={(e) =>
                                setSelectedIds((prev) =>
                                  e.target.checked ? [...prev, mp._id] : prev.filter((id) => id !== mp._id)
                                )
                              }
                            />
                          </td>
                          <td className="py-2.5 pr-3">
                            <div className="flex items-center gap-2.5">
                              {mp.images?.[0] ? (
                                <img src={mp.images[0]} alt={mp.name} className="w-9 h-9 rounded-lg object-cover border border-slate-200" />
                              ) : (
                                <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400">
                                  <Boxes className="w-4 h-4" />
                                </div>
                              )}
                              <div>
                                <p className="font-bold text-slate-900">{localizeCatalogItem(mp, isHindi)}</p>
                                <p className="text-[11px] text-slate-500 font-mono">
                                  {mp.sku}
                                  {mp.barcode ? ` • ${mp.barcode}` : ''} • {mp.brand}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-2.5 pr-3">{catObj ? localizeCatalogItem(catObj, isHindi) : '—'}</td>
                          <td className="py-2.5 pr-3">
                            {mp.packSize} ({mp.unit})
                            {mp.variants?.length > 0 && (
                              <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-bold">
                                +{mp.variants.length} var
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 pr-3 font-bold text-slate-900">{formatINR(mp.suggestedMrpPaise)}</td>
                          <td className="py-2.5 pr-3 text-[11px]">
                            <span className="text-blue-700 font-semibold">{mp.retailerListingsCount ?? 0} RTL</span> •{' '}
                            <span className="text-emerald-700 font-semibold">{mp.wholesalerListingsCount ?? 0} WSL</span>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge tone={statusTone(mp.status)}>{t(`catalogue.statuses.${mp.status}` as any)}</Badge>
                          </td>
                          <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                            <Button size="sm" variant="ghost" onClick={() => setInspectMpId(mp._id)}>
                              <Eye className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingMpId(mp._id);
                                const cId = typeof mp.categoryId === 'object' && mp.categoryId ? mp.categoryId._id : String(mp.categoryId || '');
                                const scId =
                                  typeof mp.subcategoryId === 'object' && mp.subcategoryId
                                    ? mp.subcategoryId._id
                                    : String(mp.subcategoryId || '');
                                const attrEntries = Object.entries(mp.attributes || {});
                                setMpForm({
                                  name: mp.name,
                                  nameHi: mp.nameI18n?.hi || '',
                                  sku: mp.sku,
                                  barcode: mp.barcode || '',
                                  imagesCsv: (mp.images || []).join(', '),
                                  description: mp.description || '',
                                  categoryId: cId,
                                  subcategoryId: scId,
                                  brand: mp.brand,
                                  unit: mp.unit,
                                  packSize: mp.packSize,
                                  packagingType: mp.packagingType || 'Pouch',
                                  hsnCode: mp.hsnCode || '',
                                  taxClass: mp.taxClass || 'GST 5%',
                                  gstBps: String(mp.gstBps || 500),
                                  suggestedMrpRupees: String((mp.suggestedMrpPaise || 0) / 100),
                                  status: mp.status,
                                  visibility: mp.visibility || 'public',
                                  attributesPairs: attrEntries.length
                                    ? attrEntries.map(([key, value]) => ({ key, value: String(value) }))
                                    : [{ key: 'Shelf Life', value: '' }],
                                  variants: (mp.variants || []).map((v) => ({
                                    sku: v.sku,
                                    barcode: v.barcode || '',
                                    label: v.label,
                                    unit: v.unit,
                                    packSize: v.packSize,
                                    packagingType: v.packagingType || 'Pouch',
                                    suggestedMrpRupees: v.suggestedMrpPaise ? String(v.suggestedMrpPaise / 100) : '',
                                  })),
                                });
                              }}
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </Button>
                            <Button
                              size="sm"
                              variant={mp.isActive ? 'danger' : 'primary'}
                              onClick={async () => {
                                try {
                                  await api.patch(`/admin/catalogue/master-products/${mp._id}`, {
                                    status: mp.isActive ? 'inactive' : 'active',
                                  });
                                  onNotify(
                                    mp.isActive
                                      ? isHindi
                                        ? 'मास्टर उत्पाद निष्क्रिय किया गया'
                                        : 'Master product deactivated'
                                      : isHindi
                                      ? 'मास्टर उत्पाद सक्रिय किया गया'
                                      : 'Master product activated'
                                  );
                                  await invalidateCatalogue();
                                } catch (err) {
                                  onNotify(getApiError(err));
                                }
                              }}
                            >
                              {mp.isActive ? t('catalogue.actions.deactivate') : t('catalogue.actions.activate')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination */}
            {masterProductsRes && masterProductsRes.pagination.pages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                <span>
                  Page {masterProductsRes.pagination.page} / {masterProductsRes.pagination.pages} ({masterProductsRes.pagination.total})
                </span>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={mpPage <= 1} onClick={() => setMpPage((p) => p - 1)}>
                    Prev
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={mpPage >= masterProductsRes.pagination.pages}
                    onClick={() => setMpPage((p) => p + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>

          {/* Inspect Modal */}
          {inspectMpId && inspectMpData && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
              <Card className="w-full max-w-3xl max-h-[85vh] overflow-y-auto p-5 space-y-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h4 className="text-base font-extrabold text-slate-900">
                      {localizeCatalogItem(inspectMpData.record, isHindi)}
                    </h4>
                    <p className="text-xs text-slate-500 font-mono">
                      {inspectMpData.record.sku}
                      {inspectMpData.record.barcode ? ` • ${inspectMpData.record.barcode}` : ''} • {inspectMpData.record.brand}
                    </p>
                  </div>
                  <button onClick={() => setInspectMpId(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {inspectMpData.record.description && (
                  <p className="text-xs text-slate-700">{inspectMpData.record.description}</p>
                )}

                <div>
                  <h5 className="text-xs font-extrabold text-slate-700 mb-2">
                    {isHindi ? 'जुड़ी हुई विक्रेता लिस्टिंग' : 'Linked Retailer & Wholesaler Listings'} ({inspectMpData.sellerListings.length})
                  </h5>
                  <div className="space-y-1.5 text-xs">
                    {inspectMpData.sellerListings.map((sl) => (
                      <div key={sl._id} className="p-2.5 rounded-xl border border-slate-200 flex items-center justify-between">
                        <div>
                          <span className="font-bold">{sl.sellerName}</span>
                          <span className="ml-2 text-[11px] uppercase px-1.5 py-0.5 rounded bg-slate-100">{sl.sellerType}</span>
                          {sl.sellerPincode && <span className="ml-2 text-slate-500">{sl.sellerPincode}</span>}
                        </div>
                        <div className="font-semibold">
                          {formatINR(sl.sellingPricePaise)} • Stock: {sl.availableStock}
                        </div>
                      </div>
                    ))}
                    {inspectMpData.sellerListings.length === 0 && (
                      <p className="text-slate-500">{isHindi ? 'अभी किसी विक्रेता ने यह उत्पाद नहीं अपनाया है।' : 'No seller has adopted this master product yet.'}</p>
                    )}
                  </div>
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 8. PRODUCT APPROVAL REQUESTS WORKFLOW                           */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {subTab === 'approvals' && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['pending', 'modification_requested', 'approved', 'rejected', 'all'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setReqStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                    reqStatusFilter === st
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {st === 'all' ? (isHindi ? 'सभी' : 'All') : t(`catalogue.statuses.${st}` as any)}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <select
                value={reqSellerTypeFilter}
                onChange={(e) => setReqSellerTypeFilter(e.target.value as '' | 'shop' | 'wholesaler')}
                className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white"
              >
                <option value="">{isHindi ? 'सभी विक्रेता' : 'All Sellers'}</option>
                <option value="shop">{isHindi ? 'रिटेल दुकानदार' : 'Retailer'}</option>
                <option value="wholesaler">{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</option>
              </select>
              <input
                value={reqSearch}
                onChange={(e) => setReqSearch(e.target.value)}
                placeholder={isHindi ? 'उत्पाद या विक्रेता खोजें...' : 'Search product or seller...'}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl"
              />
            </div>
          </div>

          {loadingReqs ? (
            <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
          ) : (
            <div className="space-y-3">
              {approvalRequests.map((reqItem) => {
                const catObj = typeof reqItem.categoryId === 'object' && reqItem.categoryId ? reqItem.categoryId : null;
                return (
                  <div key={reqItem._id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-extrabold text-sm text-slate-900">{reqItem.name}</span>
                          <Badge tone={statusTone(reqItem.status)}>{t(`catalogue.statuses.${reqItem.status}` as any)}</Badge>
                          <Badge tone="blue">{reqItem.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'}</Badge>
                        </div>
                        <p className="text-slate-600 mt-0.5">
                          {reqItem.sellerName} • {reqItem.brand} • {reqItem.packSize} ({reqItem.unit})
                          {catObj ? ` • ${localizeCatalogItem(catObj, isHindi)}` : ''} • MRP {formatINR(reqItem.suggestedMrpPaise)} • Offer{' '}
                          {formatINR(reqItem.sellerPricePaise)} • Stock {reqItem.initialStock}
                        </p>
                        {reqItem.sku && <p className="font-mono text-[11px] text-slate-500">SKU: {reqItem.sku}</p>}
                        {reqItem.rejectionReason && (
                          <p className="text-rose-700 font-semibold mt-1">
                            {isHindi ? 'अस्वीकृति कारण:' : 'Rejection Reason:'} {reqItem.rejectionReason}
                          </p>
                        )}
                      </div>
                      <span className="text-[11px] text-slate-400">{formatDateIST(reqItem.createdAt)}</span>
                    </div>

                    {(reqItem.status === 'pending' || reqItem.status === 'modification_requested') && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <input
                          value={reviewReasons[reqItem._id] || ''}
                          onChange={(e) => setReviewReasons((prev) => ({ ...prev, [reqItem._id]: e.target.value }))}
                          placeholder={
                            isHindi
                              ? 'अस्वीकार / संशोधन हेतु टिप्पणी या कारण लिखें...'
                              : 'Rejection reason or review notes...'
                          }
                          className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-300 rounded-xl"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, {
                                action: 'approve',
                                notes: reviewReasons[reqItem._id] || undefined,
                              });
                              onNotify(isHindi ? 'उत्पाद स्वीकृत एवं कैटलॉग में जोड़ा गया' : 'Approved and published to Master Catalogue');
                              await invalidateCatalogue();
                            } catch (err) {
                              onNotify(getApiError(err));
                            }
                          }}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> {t('catalogue.actions.approve')}
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            try {
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, {
                                action: 'request_modifications',
                                notes: reviewReasons[reqItem._id] || undefined,
                              });
                              onNotify(isHindi ? 'संशोधन अनुरोध भेजा गया' : 'Modifications requested');
                              await invalidateCatalogue();
                            } catch (err) {
                              onNotify(getApiError(err));
                            }
                          }}
                        >
                          {t('catalogue.actions.requestModifications')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              const reason = (reviewReasons[reqItem._id] || '').trim();
                              if (!reason) {
                                onNotify(isHindi ? 'कृपया अस्वीकार करने का कारण लिखें।' : 'Please enter a rejection reason.');
                                return;
                              }
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, {
                                action: 'reject',
                                rejectionReason: reason,
                              });
                              onNotify(isHindi ? 'अनुरोध अस्वीकार किया गया' : 'Request rejected');
                              await invalidateCatalogue();
                            } catch (err) {
                              onNotify(getApiError(err));
                            }
                          }}
                        >
                          <XCircle className="w-3.5 h-3.5" /> {t('catalogue.actions.reject')}
                        </Button>
                      </div>
                    )}
                  </div>
                );
              })}
              {approvalRequests.length === 0 && (
                <p className="text-xs text-slate-500 text-center py-8">
                  {isHindi ? 'कोई उत्पाद स्वीकृति अनुरोध लंबित नहीं है।' : 'No product approval requests found.'}
                </p>
              )}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
