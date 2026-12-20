import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Download,
  Edit3,
  Eye,
  FolderTree,
  GitMerge,
  Layers,
  Package,
  PackageCheck,
  PackagePlus,
  Plus,
  Ruler,
  Search,
  Settings,
  SlidersHorizontal,
  Tag,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';
import { AdminCatalogueAnalytics, AdminCatalogueSettings } from './AdminCatalogueAnalyticsAndSettings';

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
  | 'approvals'
  | 'status'
  | 'analytics'
  | 'settings';

export const CATALOGUE_SIDEBAR_TABS = new Set([
  'cat-categories',
  'cat-subcategories',
  'cat-brands',
  'cat-attributes',
  'cat-units',
  'cat-packaging',
  'cat-master-products',
  'cat-approvals',
  'cat-status',
  'cat-analytics',
  'cat-settings',
]);

export function mapSidebarTabToCatalogueSubTab(tabId: string): CatalogueSubTab {
  switch (tabId) {
    case 'cat-subcategories':
      return 'subcategories';
    case 'cat-brands':
      return 'brands';
    case 'cat-attributes':
      return 'attributes';
    case 'cat-units':
      return 'units';
    case 'cat-packaging':
      return 'packaging';
    case 'cat-master-products':
    case 'master-catalogue':
      return 'master-products';
    case 'cat-approvals':
    case 'catalogue-approvals':
      return 'approvals';
    case 'cat-status':
      return 'status';
    case 'cat-analytics':
      return 'analytics';
    case 'cat-settings':
      return 'settings';
    default:
      return 'categories';
  }
}

interface CategoryRecord {
  _id: string;
  name: string;
  nameI18n?: { hi?: string };
  code?: string;
  slug: string;
  description?: string;
  descriptionI18n?: { hi?: string };
  imageUrl?: string;
  icon?: string;
  parentCategoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string; isActive?: boolean } | string | null;
  displayOrder: number;
  seoTitle?: string;
  seoDescription?: string;
  seoKeywords?: string[];
  isActive: boolean;
  isVisible?: boolean;
  subcategoriesCount?: number;
  masterProductsCount?: number;
  sellerProductsCount?: number;
  createdAt?: string;
  updatedAt?: string;
}

interface TaxonomyRecord {
  _id: string;
  kind: 'brand' | 'attribute' | 'unit' | 'packaging';
  code: string;
  name: string;
  nameHi?: string;
  description?: string;
  logoUrl?: string;
  imageUrl?: string;
  assignedCategoryIds?: Array<{ _id: string; name: string; slug?: string } | string>;
  manufacturerName?: string;
  manufacturerInfo?: string;
  countryOfOrigin?: string;
  website?: string;
  supportEmail?: string;
  supportContact?: string;
  verificationStatus?: 'pending' | 'verified' | 'rejected';
  isFeatured?: boolean;
  attributeType?: 'text' | 'number' | 'boolean' | 'dropdown' | 'multi_select' | 'date' | 'measurement' | 'color' | 'image';
  allowedValues?: string[];
  defaultValue?: string;
  unit?: string;
  isRequired?: boolean;
  isFilterable?: boolean;
  isSearchable?: boolean;
  displayOnProductPage?: boolean;
  isVariantAttribute?: boolean;
  displayOrder?: number;
  symbol?: string;
  unitType?: 'weight' | 'volume' | 'count' | 'length' | 'bulk';
  baseUnit?: string;
  conversionFactor?: number;
  decimalPrecision?: number;
  material?: string;
  size?: string;
  packagingUnit?: string;
  unitsPerPack?: number;
  dimensions?: string;
  grossWeight?: string;
  netWeight?: string;
  isRecyclable?: boolean;
  isReturnable?: boolean;
  depositPaise?: number;
  metadata?: { dataType?: string; options?: string[]; [key: string]: unknown };
  isActive: boolean;
}

interface MasterVariantItem {
  variantId?: string;
  sku: string;
  barcode?: string;
  label: string;
  unit: string;
  packSize: string;
  packagingType?: string;
  suggestedMrpPaise?: number;
  status?: 'active' | 'inactive';
}

interface MasterProductRecord {
  _id: string;
  name: string;
  nameI18n?: { hi?: string };
  slug?: string;
  sku: string;
  barcode?: string;
  images: string[];
  shortDescription?: string;
  description?: string;
  categoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string } | string;
  subcategoryId?: { _id: string; name: string; nameI18n?: { hi?: string }; slug: string } | string | null;
  brand: string;
  manufacturer?: string;
  countryOfOrigin?: string;
  productType?: 'b2c' | 'b2b' | 'both' | 'raw_material';
  attributes?: Record<string, string>;
  unit: string;
  packSize: string;
  packagingType?: string;
  hsnCode?: string;
  taxClass?: string;
  gstBps?: number;
  shelfLife?: string;
  storageInstructions?: string;
  moq?: number;
  maxOrderQty?: number;
  suggestedMrpPaise: number;
  variants: MasterVariantItem[];
  status: 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'active' | 'inactive' | 'discontinued' | 'suspended' | 'archived';
  approvalStatus?: string;
  isActive: boolean;
  visibility: 'public' | 'b2c_only' | 'b2b_only' | 'hidden';
  retailerListingsCount?: number;
  wholesalerListingsCount?: number;
  approvalHistory?: Array<{ action: string; status?: string; reason?: string; actorName?: string; timestamp: string }>;
  createdAt: string;
  updatedAt: string;
}

interface ApprovalRequestRecord {
  _id: string;
  requestNumber?: string;
  sellerType: 'shop' | 'wholesaler';
  sellerName: string;
  status: string;
  name: string;
  nameHi?: string;
  sku?: string;
  barcode?: string;
  brand: string;
  categoryId?: { _id: string; name: string; nameI18n?: { hi?: string } } | string;
  unit: string;
  packSize: string;
  suggestedMrpPaise: number;
  sellerPricePaise: number;
  wholesalePricePaise?: number;
  moq?: number;
  initialStock: number;
  adminNotes?: string;
  rejectionReason?: string;
  history?: Array<{ action: string; notes?: string; timestamp: string }>;
  createdAt: string;
}

function statusTone(status: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (['active', 'approved', 'verified'].includes(status)) return 'green';
  if (['pending', 'pending_approval', 'pending_review', 'under_review', 'submitted', 'modification_requested', 'changes_requested'].includes(status)) {
    return 'amber';
  }
  if (['rejected', 'discontinued', 'suspended'].includes(status)) return 'red';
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
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [subTab, setSubTab] = useState<CatalogueSubTab>(initialTab);
  useEffect(() => {
    setSubTab(initialTab);
    setInspectMpId(null);
  }, [initialTab]);

  // Shared categories + taxonomy
  const { data: allCategories = [], isLoading: loadingCats } = useQuery<CategoryRecord[]>({
    queryKey: ['admin-catalogue-categories'],
    queryFn: async () => (await api.get('/admin/catalogue/categories')).data.data,
  });

  const rootCategories = useMemo(() => allCategories.filter((c) => !c.parentCategoryId), [allCategories]);
  const subCategories = useMemo(() => allCategories.filter((c) => Boolean(c.parentCategoryId)), [allCategories]);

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
  const [inspectCatId, setInspectCatId] = useState<string | null>(null);
  const [catForm, setCatForm] = useState({
    name: '',
    nameHi: '',
    code: '',
    description: '',
    imageUrl: '',
    icon: '',
    parentCategoryId: '',
    displayOrder: '0',
    seoTitle: '',
    seoDescription: '',
    isActive: true,
    isVisible: true,
  });

  const resetCatForm = (isSub = false) => {
    setEditingCatId(null);
    setCatForm({
      name: '',
      nameHi: '',
      code: '',
      description: '',
      imageUrl: '',
      icon: '',
      parentCategoryId: isSub ? rootCategories[0]?._id || '' : '',
      displayOrder: '0',
      seoTitle: '',
      seoDescription: '',
      isActive: true,
      isVisible: true,
    });
  };

  const { data: inspectCatData } = useQuery<{
    record: CategoryRecord;
    subcategories: CategoryRecord[];
    masterProducts: MasterProductRecord[];
    sellerProductsCount: number;
    performance: { totalOrders: number; totalUnits: number; totalGmvPaise: number };
  }>({
    queryKey: ['admin-catalogue-cat-detail', inspectCatId],
    enabled: Boolean(inspectCatId),
    queryFn: async () => (await api.get(`/admin/catalogue/categories/${inspectCatId}`)).data.data,
  });

  // ── Taxonomy (Brand / Attribute / Unit / Packaging) state ────
  const [taxSearch, setTaxSearch] = useState('');
  const [taxFilterExtra, setTaxFilterExtra] = useState('');
  const [editingTaxId, setEditingTaxId] = useState<string | null>(null);
  const [inspectTaxId, setInspectTaxId] = useState<string | null>(null);
  const [taxForm, setTaxForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    logoUrl: '',
    imageUrl: '',
    assignedCategoryIds: [] as string[],
    // Brand
    manufacturerName: '',
    countryOfOrigin: 'India',
    website: '',
    supportEmail: '',
    supportContact: '',
    verificationStatus: 'verified' as 'pending' | 'verified' | 'rejected',
    isFeatured: false,
    // Attribute
    attributeType: 'text' as NonNullable<TaxonomyRecord['attributeType']>,
    optionsCsv: '',
    defaultValue: '',
    unit: '',
    isRequired: false,
    isFilterable: true,
    isSearchable: true,
    displayOnProductPage: true,
    isVariantAttribute: false,
    displayOrder: '0',
    // Unit
    symbol: '',
    unitType: 'weight' as NonNullable<TaxonomyRecord['unitType']>,
    baseUnit: 'G',
    conversionFactor: '1',
    decimalPrecision: '2',
    // Packaging
    material: '',
    size: '',
    packagingUnit: 'piece',
    unitsPerPack: '1',
    dimensions: '',
    grossWeight: '',
    netWeight: '',
    isRecyclable: true,
    isReturnable: false,
    depositRupees: '0',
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
      imageUrl: '',
      assignedCategoryIds: [],
      manufacturerName: '',
      countryOfOrigin: 'India',
      website: '',
      supportEmail: '',
      supportContact: '',
      verificationStatus: 'verified',
      isFeatured: false,
      attributeType: 'text',
      optionsCsv: '',
      defaultValue: '',
      unit: '',
      isRequired: false,
      isFilterable: true,
      isSearchable: true,
      displayOnProductPage: true,
      isVariantAttribute: false,
      displayOrder: '0',
      symbol: '',
      unitType: 'weight',
      baseUnit: 'G',
      conversionFactor: '1',
      decimalPrecision: '2',
      material: '',
      size: '',
      packagingUnit: 'piece',
      unitsPerPack: '1',
      dimensions: '',
      grossWeight: '',
      netWeight: '',
      isRecyclable: true,
      isReturnable: false,
      depositRupees: '0',
      isActive: true,
    });
  };

  const { data: inspectTaxData } = useQuery<{
    record: TaxonomyRecord;
    associatedProducts: MasterProductRecord[];
  }>({
    queryKey: ['admin-catalogue-tax-detail', inspectTaxId, subTab],
    enabled: Boolean(inspectTaxId) && ['brands', 'attributes', 'units', 'packaging'].includes(subTab),
    queryFn: async () => (await api.get(`/admin/catalogue/${subTab}/${inspectTaxId}`)).data.data,
  });

  // ── Master Products + Status Management state ────────────────
  const [mpSearch, setMpSearch] = useState('');
  const [mpCategoryFilter, setMpCategoryFilter] = useState('');
  const [mpBrandFilter, setMpBrandFilter] = useState('');
  const [mpStatusFilter, setMpStatusFilter] = useState('');
  const [mpSellerTypeFilter, setMpSellerTypeFilter] = useState('');
  const [mpSortBy, setMpSortBy] = useState<'createdAt' | 'name' | 'sku' | 'suggestedMrpPaise'>('createdAt');
  const [mpSortDir, setMpSortDir] = useState<'asc' | 'desc'>('desc');
  const [mpPage, setMpPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [statusReason, setStatusReason] = useState('');
  const [editingMpId, setEditingMpId] = useState<string | null>(null);
  const [inspectMpId, setInspectMpId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'overview' | 'sellers' | 'orders' | 'history'>('overview');

  // Bulk import & duplicate merge modals
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [bulkCsvText, setBulkCsvText] = useState('name,sku,barcode,category,brand,unit,packSize,packagingType,suggestedMrpPaise\nDesi Chana Dal,M-CHANA-1KG,,Pulses & Dal,Tata Sampann,kg,1 kg,Pouch,12500');
  const [bulkImportResult, setBulkImportResult] = useState<{ created: number; skipped: number; errors: Array<{ row: number; sku: string; message: string }> } | null>(null);
  const [showDuplicatesModal, setShowDuplicatesModal] = useState(false);

  const [mpForm, setMpForm] = useState({
    name: '',
    nameHi: '',
    sku: '',
    barcode: '',
    imagesCsv: '',
    shortDescription: '',
    description: '',
    categoryId: '',
    subcategoryId: '',
    brand: '',
    manufacturer: '',
    countryOfOrigin: 'India',
    productType: 'both' as 'b2c' | 'b2b' | 'both' | 'raw_material',
    unit: 'kg',
    packSize: '1 kg',
    packagingType: 'Pouch',
    hsnCode: '',
    taxClass: 'GST 5%',
    gstBps: '500',
    shelfLife: '',
    storageInstructions: '',
    moq: '1',
    maxOrderQty: '500',
    suggestedMrpRupees: '',
    status: 'active' as MasterProductRecord['status'],
    visibility: 'public' as MasterProductRecord['visibility'],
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
      shortDescription: '',
      description: '',
      categoryId: rootCategories[0]?._id || '',
      subcategoryId: '',
      brand: brands[0]?.name || '',
      manufacturer: '',
      countryOfOrigin: 'India',
      productType: 'both',
      unit: units[0]?.code?.toLowerCase() || 'kg',
      packSize: '1 kg',
      packagingType: packagingTypes[0]?.name || 'Pouch',
      hsnCode: '',
      taxClass: 'GST 5%',
      gstBps: '500',
      shelfLife: '',
      storageInstructions: '',
      moq: '1',
      maxOrderQty: '500',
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
    queryKey: ['admin-master-products', mpSearch, mpCategoryFilter, mpBrandFilter, mpStatusFilter, mpSellerTypeFilter, mpSortBy, mpSortDir, mpPage],
    queryFn: async () =>
      (
        await api.get('/admin/catalogue/master-products', {
          params: {
            search: mpSearch || undefined,
            categoryId: mpCategoryFilter || undefined,
            brand: mpBrandFilter || undefined,
            status: mpStatusFilter || undefined,
            sellerType: mpSellerTypeFilter || undefined,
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
    brandDoc: TaxonomyRecord | null;
    packagingDoc: TaxonomyRecord | null;
    categoryAttributes: TaxonomyRecord[];
    sellerListings: Array<{
      _id: string;
      sellerType: 'shop' | 'wholesaler';
      sellerId: string;
      sellerName: string;
      sellerCity?: string;
      sellerPincode?: string;
      mrpPaise: number;
      sellingPricePaise: number;
      wholesalePricePaise?: number;
      moq?: number;
      availableStock: number;
      reservedStock?: number;
      isActive: boolean;
      status?: string;
    }>;
    statusHistory: Array<{ _id: string; previousStatus?: string; newStatus: string; reason?: string; actorName?: string; createdAt: string }>;
    recentOrders: Array<{ _id: string; orderNumber: string; orderType: string; status: string; totalPaise: number; createdAt: string }>;
    salesAnalytics: { b2cOrders: number; b2bOrders: number; totalUnitsSold: number; totalGmvPaise: number; totalStockAcrossSellers: number };
    auditLogs: Array<{ _id: string; action: string; actorRole?: string; createdAt: string }>;
  }>({
    queryKey: ['admin-master-product-detail', inspectMpId],
    enabled: Boolean(inspectMpId),
    queryFn: async () => (await api.get(`/admin/catalogue/master-products/${inspectMpId}`)).data.data,
  });

  const { data: duplicateGroups = [], refetch: refetchDuplicates } = useQuery<
    Array<{ matchKey: string; records: MasterProductRecord[] }>
  >({
    queryKey: ['admin-master-duplicates'],
    enabled: showDuplicatesModal,
    queryFn: async () => (await api.get('/admin/catalogue/master-products/duplicates')).data.data,
  });

  // ── Approval Requests state ──────────────────────────────────
  const [reqStatusFilter, setReqStatusFilter] = useState<'pending' | 'modification_requested' | 'approved' | 'rejected' | 'all'>('pending');
  const [reqSellerTypeFilter, setReqSellerTypeFilter] = useState<'' | 'shop' | 'wholesaler'>('');
  const [reqSearch, setReqSearch] = useState('');
  const [reviewReasons, setReviewReasons] = useState<Record<string, string>>({});
  const [selectedApprovalIds, setSelectedApprovalIds] = useState<string[]>([]);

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
      qc.invalidateQueries({ queryKey: ['admin-catalogue-analytics'] }),
      qc.invalidateQueries({ queryKey: ['admin-master-product-detail'] }),
      qc.invalidateQueries({ queryKey: ['admin-categories'] }),
    ]);
  };

  const tabsList: Array<{ id: CatalogueSubTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'categories', label: t('catalogue.tabs.categories'), icon: <Layers className="w-3.5 h-3.5" />, badge: rootCategories.length },
    { id: 'subcategories', label: t('catalogue.tabs.subcategories'), icon: <FolderTree className="w-3.5 h-3.5" />, badge: subCategories.length },
    { id: 'brands', label: t('catalogue.tabs.brands'), icon: <Tag className="w-3.5 h-3.5" />, badge: brands.length },
    { id: 'attributes', label: t('catalogue.tabs.attributes'), icon: <SlidersHorizontal className="w-3.5 h-3.5" />, badge: attributes.length },
    { id: 'units', label: t('catalogue.tabs.units'), icon: <Ruler className="w-3.5 h-3.5" />, badge: units.length },
    { id: 'packaging', label: t('catalogue.tabs.packaging'), icon: <Package className="w-3.5 h-3.5" />, badge: packagingTypes.length },
    { id: 'master-products', label: t('catalogue.tabs.masterProducts'), icon: <Boxes className="w-3.5 h-3.5" />, badge: masterProductsRes?.pagination.total },
    { id: 'approvals', label: t('catalogue.tabs.approvals'), icon: <ClipboardCheck className="w-3.5 h-3.5" />, badge: approvalRequests.filter((r) => r.status === 'pending').length || undefined },
    { id: 'status', label: t('catalogue.tabs.statusManagement'), icon: <PackageCheck className="w-3.5 h-3.5" /> },
    { id: 'analytics', label: t('catalogue.tabs.analytics'), icon: <BarChart3 className="w-3.5 h-3.5" /> },
    { id: 'settings', label: t('catalogue.tabs.settings'), icon: <Settings className="w-3.5 h-3.5" /> },
  ];

  const displayedCategories = useMemo(() => {
    const base = subTab === 'subcategories' ? subCategories : rootCategories;
    const q = catSearch.trim().toLowerCase();
    if (!q) return base;
    return base.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.nameI18n?.hi || '').toLowerCase().includes(q) ||
        (c.code || '').toLowerCase().includes(q) ||
        (c.slug || '').toLowerCase().includes(q)
    );
  }, [subTab, rootCategories, subCategories, catSearch]);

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
    return base.filter((x) => {
      if (q && !x.name.toLowerCase().includes(q) && !x.code.toLowerCase().includes(q) && !(x.nameHi || '').toLowerCase().includes(q)) {
        return false;
      }
      if (taxFilterExtra) {
        if (activeTaxKind === 'brand' && x.verificationStatus !== taxFilterExtra) return false;
        if (activeTaxKind === 'unit' && x.unitType !== taxFilterExtra) return false;
        if (activeTaxKind === 'attribute' && x.attributeType !== taxFilterExtra) return false;
      }
      return true;
    });
  }, [activeTaxKind, taxonomyItems, taxSearch, taxFilterExtra]);

  const subcategoriesForSelectedRoot = useMemo(() => {
    const cid = mpForm.categoryId || rootCategories[0]?._id;
    return subCategories.filter((sc) => {
      const pId = typeof sc.parentCategoryId === 'object' && sc.parentCategoryId ? sc.parentCategoryId._id : sc.parentCategoryId;
      return String(pId || '') === String(cid || '');
    });
  }, [subCategories, mpForm.categoryId, rootCategories]);

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/admin/catalogue/master-products/export', { responseType: 'blob' });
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

  // Dedicated Full-Page Master Product Detail View (18 sections)
  if (inspectMpId && inspectMpData) {
    const rec = inspectMpData.record;
    const catObj = typeof rec.categoryId === 'object' && rec.categoryId ? rec.categoryId : null;
    const subCatObj = typeof rec.subcategoryId === 'object' && rec.subcategoryId ? rec.subcategoryId : null;
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-blue-50 via-white to-indigo-50 border-blue-200">
          <div className="flex items-center gap-3">
            <Button size="sm" variant="outline" onClick={() => setInspectMpId(null)}>
              <ArrowLeft className="w-4 h-4" /> {isHindi ? 'कैटलॉग पर वापस जाएँ' : 'Back to Master Catalogue'}
            </Button>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-lg font-black text-slate-900">{localizeCatalogItem(rec, isHindi)}</h2>
                <Badge tone={statusTone(rec.status)}>{t(`catalogue.statuses.${rec.status}` as any)}</Badge>
                <Badge tone="blue">{rec.sku}</Badge>
                {rec.barcode && <Badge tone="slate">{rec.barcode}</Badge>}
              </div>
              <p className="text-xs text-slate-600 mt-0.5">
                {catObj ? localizeCatalogItem(catObj, isHindi) : '—'}
                {subCatObj ? ` › ${localizeCatalogItem(subCatObj, isHindi)}` : ''} • {rec.brand} • MRP {formatINR(rec.suggestedMrpPaise)}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(['overview', 'sellers', 'orders', 'history'] as const).map((dt) => (
              <button
                key={dt}
                onClick={() => setDetailTab(dt)}
                className={`px-3 py-1.5 rounded-xl font-bold border ${
                  detailTab === dt ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {dt === 'overview'
                  ? isHindi
                    ? 'अवलोकन व वेरिएंट'
                    : 'Overview & Variants'
                  : dt === 'sellers'
                  ? `${isHindi ? 'विक्रेता व स्टॉक' : 'Sellers & Stock'} (${inspectMpData.sellerListings.length})`
                  : dt === 'orders'
                  ? `${isHindi ? 'ऑर्डर व बिक्री' : 'Orders & Analytics'} (${inspectMpData.recentOrders.length})`
                  : `${isHindi ? 'इतिहास व ऑडिट' : 'Status & Audit'} (${inspectMpData.statusHistory.length})`}
              </button>
            ))}
          </div>
        </Card>

        {/* Sales KPI strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <Card className="p-3">
            <p className="text-[11px] text-slate-500 font-semibold">{isHindi ? 'जुड़े रिटेलर्स' : 'Associated Retailers'}</p>
            <p className="text-xl font-black text-blue-700">{inspectMpData.sellerListings.filter((s) => s.sellerType === 'shop').length}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-slate-500 font-semibold">{isHindi ? 'जुड़े थोक विक्रेता' : 'Associated Wholesalers'}</p>
            <p className="text-xl font-black text-emerald-700">{inspectMpData.sellerListings.filter((s) => s.sellerType === 'wholesaler').length}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-slate-500 font-semibold">{isHindi ? 'कुल विक्रेता स्टॉक' : 'Total Network Stock'}</p>
            <p className="text-xl font-black text-slate-900">{inspectMpData.salesAnalytics.totalStockAcrossSellers}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-slate-500 font-semibold">{isHindi ? 'बेची गई इकाइयाँ' : 'Units Sold'}</p>
            <p className="text-xl font-black text-slate-900">{inspectMpData.salesAnalytics.totalUnitsSold}</p>
          </Card>
          <Card className="p-3">
            <p className="text-[11px] text-slate-500 font-semibold">{isHindi ? 'कुल बिक्री GMV' : 'Product GMV'}</p>
            <p className="text-xl font-black text-emerald-700">{formatINR(inspectMpData.salesAnalytics.totalGmvPaise)}</p>
          </Card>
        </div>

        {detailTab === 'overview' && (
          <div className="grid lg:grid-cols-12 gap-4 text-xs">
            <Card className="lg:col-span-5 p-4 space-y-3">
              <h4 className="font-extrabold text-sm text-slate-900">{isHindi ? 'उत्पाद चित्र एवं पहचान' : 'Images & Classification'}</h4>
              <div className="flex flex-wrap gap-2">
                {(rec.images || []).map((img, i) => (
                  <img key={i} src={img} alt={rec.name} className="w-24 h-24 rounded-xl object-cover border border-slate-200" />
                ))}
                {(rec.images || []).length === 0 && (
                  <div className="w-24 h-24 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400">
                    <Boxes className="w-8 h-8" />
                  </div>
                )}
              </div>
              <div className="space-y-1.5 text-slate-700">
                <p><b>{isHindi ? 'मास्टर ID:' : 'Master Product ID:'}</b> <span className="font-mono">{rec._id}</span></p>
                <p><b>{isHindi ? 'ब्रांड:' : 'Brand:'}</b> {rec.brand} {inspectMpData.brandDoc?.manufacturerName ? `(${inspectMpData.brandDoc.manufacturerName})` : ''}</p>
                <p><b>{isHindi ? 'इकाई व पैक:' : 'Unit & Pack:'}</b> {rec.packSize} • {rec.unit} • {rec.packagingType || 'Pouch'}</p>
                <p><b>{isHindi ? 'कर व HSN:' : 'Tax & HSN:'}</b> {rec.taxClass || 'GST 5%'} ({(rec.gstBps || 0) / 100}%) {rec.hsnCode ? `• HSN ${rec.hsnCode}` : ''}</p>
                <p><b>{isHindi ? 'शेल्फ लाइफ / भंडारण:' : 'Shelf Life / Storage:'}</b> {rec.shelfLife || 'N/A'} • {rec.storageInstructions || 'Cool & dry place'}</p>
                <p><b>{isHindi ? 'निर्माता / मूल देश:' : 'Manufacturer / Origin:'}</b> {rec.manufacturer || 'N/A'} • {rec.countryOfOrigin || 'India'}</p>
                <p><b>{isHindi ? 'विवरण:' : 'Description:'}</b> {rec.description || 'N/A'}</p>
              </div>
              {rec.attributes && Object.keys(rec.attributes).length > 0 && (
                <div className="pt-2 border-t border-slate-200">
                  <p className="font-bold text-slate-800 mb-1.5">{t('catalogue.tabs.attributes')}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(rec.attributes).map(([k, v]) => (
                      <span key={k} className="px-2 py-1 rounded-lg bg-blue-50 text-blue-800 font-semibold">
                        {k}: {String(v)}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </Card>

            <Card className="lg:col-span-7 p-4 space-y-3">
              <h4 className="font-extrabold text-sm text-slate-900">
                {isHindi ? 'उत्पाद वेरिएंट' : 'Product Variants'} ({(rec.variants || []).length})
              </h4>
              {(rec.variants || []).length === 0 ? (
                <p className="text-slate-500">{isHindi ? 'कोई अतिरिक्त वेरिएंट नहीं जोड़ा गया।' : 'No additional pack/flavour variants configured.'}</p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-slate-500">
                        <th className="py-2 pr-3">SKU</th>
                        <th className="py-2 pr-3">Label</th>
                        <th className="py-2 pr-3">Pack / Unit</th>
                        <th className="py-2 pr-3">Barcode</th>
                        <th className="py-2 pr-3">Suggested MRP</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rec.variants.map((v, i) => (
                        <tr key={i}>
                          <td className="py-2 pr-3 font-mono font-bold">{v.sku}</td>
                          <td className="py-2 pr-3">{v.label}</td>
                          <td className="py-2 pr-3">{v.packSize} ({v.unit})</td>
                          <td className="py-2 pr-3 font-mono">{v.barcode || '—'}</td>
                          <td className="py-2 pr-3 font-bold">{v.suggestedMrpPaise ? formatINR(v.suggestedMrpPaise) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </div>
        )}

        {detailTab === 'sellers' && (
          <Card className="p-4 space-y-3 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900">
              {isHindi ? 'विक्रेता लिस्टिंग, स्वतंत्र मूल्य एवं स्टॉक' : 'Seller Product Listings, Independent Prices & Warehouse Stock'}
            </h4>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3">{isHindi ? 'विक्रेता' : 'Seller'}</th>
                    <th className="py-2 pr-3">{isHindi ? 'प्रकार' : 'Portal'}</th>
                    <th className="py-2 pr-3">{isHindi ? 'शहर / पिन' : 'Location'}</th>
                    <th className="py-2 pr-3">MRP</th>
                    <th className="py-2 pr-3">{isHindi ? 'विक्रेता मूल्य' : 'Seller Price'}</th>
                    <th className="py-2 pr-3">{isHindi ? 'उपलब्ध स्टॉक' : 'Stock'}</th>
                    <th className="py-2 pr-3">{isHindi ? 'स्थिति' : 'Listing Status'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {inspectMpData.sellerListings.map((sl) => (
                    <tr key={sl._id} className="hover:bg-blue-50/40">
                      <td className="py-2.5 pr-3">
                        <button
                          onClick={() => navigate(`/admin/records/${sl.sellerType === 'wholesaler' ? 'wholesaler' : 'shop'}/${sl.sellerId}?from=cat-master-products`)}
                          className="font-bold text-blue-700 hover:underline text-left"
                        >
                          {sl.sellerName}
                        </button>
                      </td>
                      <td className="py-2.5 pr-3 uppercase font-bold">{sl.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'}</td>
                      <td className="py-2.5 pr-3">{sl.sellerCity} {sl.sellerPincode ? `(${sl.sellerPincode})` : ''}</td>
                      <td className="py-2.5 pr-3">{formatINR(sl.mrpPaise)}</td>
                      <td className="py-2.5 pr-3 font-extrabold text-slate-900">
                        {formatINR(sl.wholesalePricePaise ?? sl.sellingPricePaise)}
                        {sl.moq && sl.moq > 1 ? <span className="ml-1 text-[10px] text-slate-500">MOQ {sl.moq}</span> : null}
                      </td>
                      <td className="py-2.5 pr-3 font-bold">{sl.availableStock}</td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={sl.isActive ? 'green' : 'slate'}>{sl.status || (sl.isActive ? 'active' : 'inactive')}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {detailTab === 'orders' && (
          <Card className="p-4 space-y-3 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900">{isHindi ? 'इस उत्पाद से जुड़े ऑर्डर' : 'Orders Using This Master Product'}</h4>
            <div className="space-y-2">
              {inspectMpData.recentOrders.map((ord) => (
                <div key={ord._id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between">
                  <div>
                    <button
                      onClick={() => navigate(`/admin/records/order/${ord._id}?from=cat-master-products`)}
                      className="font-bold text-blue-700 hover:underline font-mono"
                    >
                      {ord.orderNumber}
                    </button>
                    <span className="ml-2 uppercase text-[10px] px-1.5 py-0.5 rounded bg-slate-100">{ord.orderType}</span>
                    <span className="ml-2 text-slate-500">{formatDateIST(ord.createdAt)}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-extrabold">{formatINR(ord.totalPaise)}</span>
                    <Badge tone={statusTone(ord.status)}>{ord.status}</Badge>
                  </div>
                </div>
              ))}
              {inspectMpData.recentOrders.length === 0 && (
                <p className="text-slate-500">{isHindi ? 'अभी तक कोई ऑर्डर नहीं मिला।' : 'No orders recorded for this master product yet.'}</p>
              )}
            </div>
          </Card>
        )}

        {detailTab === 'history' && (
          <div className="grid lg:grid-cols-2 gap-4 text-xs">
            <Card className="p-4 space-y-2">
              <h4 className="font-extrabold text-sm text-slate-900">{isHindi ? 'स्थिति परिवर्तन इतिहास' : 'Product Status History'}</h4>
              {inspectMpData.statusHistory.map((sh) => (
                <div key={sh._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between gap-2">
                  <div>
                    <span className="font-bold">{sh.previousStatus || '—'} → {sh.newStatus}</span>
                    {sh.reason && <p className="text-slate-500">{sh.reason}</p>}
                  </div>
                  <span className="text-[11px] text-slate-400">{formatDateIST(sh.createdAt)}</span>
                </div>
              ))}
            </Card>
            <Card className="p-4 space-y-2">
              <h4 className="font-extrabold text-sm text-slate-900">{isHindi ? 'कैटलॉग ऑडिट लॉग' : 'Catalogue Audit History'}</h4>
              {(rec.approvalHistory || []).map((ah, i) => (
                <div key={i} className="p-2.5 rounded-xl border border-slate-200 flex justify-between gap-2">
                  <div>
                    <span className="font-bold">{ah.action} ({ah.status})</span>
                    {ah.reason && <p className="text-slate-500">{ah.reason}</p>}
                  </div>
                  <span className="text-[11px] text-slate-400">{formatDateIST(ah.timestamp)}</span>
                </div>
              ))}
            </Card>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Header & All 11 Module Pills */}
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

        <div className="mt-4 flex flex-wrap gap-1.5">
          {tabsList.map((tabItem) => {
            const active = subTab === tabItem.id;
            return (
              <button
                key={tabItem.id}
                onClick={() => {
                  setSubTab(tabItem.id);
                  setTaxFilterExtra('');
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
                  <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-extrabold ${active ? 'bg-white/20 text-white' : 'bg-slate-100 text-slate-700'}`}>
                    {tabItem.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Card>

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 1 & 2. CATEGORY & SUBCATEGORY MANAGEMENT                        */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {(subTab === 'categories' || subTab === 'subcategories') && (
        <div className="grid lg:grid-cols-12 gap-4">
          <Card className="lg:col-span-5 p-4 space-y-3 h-fit">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-sm text-slate-900">
                {editingCatId
                  ? t('catalogue.actions.edit')
                  : subTab === 'subcategories'
                  ? isHindi
                    ? 'नई उप-श्रेणी जोड़ें'
                    : 'Create Subcategory'
                  : isHindi
                  ? 'नई श्रेणी जोड़ें'
                  : 'Create Category'}
              </h3>
              {editingCatId && (
                <button onClick={() => resetCatForm(subTab === 'subcategories')} className="text-xs text-slate-500 underline">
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
                    code: catForm.code.trim() || undefined,
                    description: catForm.description.trim() || undefined,
                    imageUrl: catForm.imageUrl.trim() || undefined,
                    icon: catForm.icon.trim() || undefined,
                    parentCategoryId: subTab === 'subcategories' ? catForm.parentCategoryId || rootCategories[0]?._id || null : null,
                    displayOrder: Number(catForm.displayOrder || 0),
                    seoTitle: catForm.seoTitle.trim() || undefined,
                    seoDescription: catForm.seoDescription.trim() || undefined,
                    isActive: catForm.isActive,
                    isVisible: catForm.isVisible,
                  };
                  if (editingCatId) {
                    await api.patch(`/admin/catalogue/categories/${editingCatId}`, payload);
                    onNotify(isHindi ? 'श्रेणी अपडेट हो गई' : 'Category updated');
                  } else {
                    await api.post(subTab === 'subcategories' ? '/admin/catalogue/subcategories' : '/admin/catalogue/categories', payload);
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
                        {localizeCatalogItem(rc, isHindi)} {!rc.isActive ? '(Inactive)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.name')} *</label>
                  <input required value={catForm.name} onChange={(e) => setCatForm((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                  <input value={catForm.nameHi} onChange={(e) => setCatForm((s) => ({ ...s, nameHi: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.code')}</label>
                  <input value={catForm.code} onChange={(e) => setCatForm((s) => ({ ...s, code: e.target.value }))} placeholder="CAT-01" className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <ImageUploadInput
                    folder="kiranasetu/categories"
                    value={catForm.imageUrl}
                    onUploaded={(url) => setCatForm((s) => ({ ...s, imageUrl: url }))}
                    label={t('catalogue.fields.imageUrl')}
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.icon')}</label>
                  <input value={catForm.icon} onChange={(e) => setCatForm((s) => ({ ...s, icon: e.target.value }))} placeholder="🌾" className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
              </div>

              <div>
                <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.description')}</label>
                <textarea rows={2} value={catForm.description} onChange={(e) => setCatForm((s) => ({ ...s, description: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.seoTitle')}</label>
                  <input value={catForm.seoTitle} onChange={(e) => setCatForm((s) => ({ ...s, seoTitle: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.seoDescription')}</label>
                  <input value={catForm.seoDescription} onChange={(e) => setCatForm((s) => ({ ...s, seoDescription: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-2 items-center pt-1">
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.displayOrder')}</label>
                  <input type="number" value={catForm.displayOrder} onChange={(e) => setCatForm((s) => ({ ...s, displayOrder: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 pt-4">
                  <input type="checkbox" checked={catForm.isActive} onChange={(e) => setCatForm((s) => ({ ...s, isActive: e.target.checked }))} />
                  {t('catalogue.fields.active')}
                </label>
                <label className="inline-flex items-center gap-1.5 font-semibold text-slate-700 pt-4">
                  <input type="checkbox" checked={catForm.isVisible} onChange={(e) => setCatForm((s) => ({ ...s, isVisible: e.target.checked }))} />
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
                <input value={catSearch} onChange={(e) => setCatSearch(e.target.value)} placeholder={isHindi ? 'नाम, कोड या स्लग से खोजें...' : 'Search by name, code or slug...'} className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl" />
              </div>
              <span className="text-xs text-slate-500 font-semibold">{displayedCategories.length} {isHindi ? 'रिकॉर्ड' : 'records'}</span>
            </div>

            {loadingCats ? (
              <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : (
              <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                {displayedCategories.map((c) => {
                  const parentObj = typeof c.parentCategoryId === 'object' && c.parentCategoryId ? c.parentCategoryId : null;
                  return (
                    <div key={c._id} className="p-3 rounded-xl border border-slate-200 bg-white hover:border-blue-300 flex flex-wrap items-center justify-between gap-3">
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
                            {c.code && <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-100">{c.code}</span>}
                            <Badge tone={c.isActive ? 'green' : 'slate'}>{c.isActive ? t('catalogue.statuses.active') : t('catalogue.statuses.inactive')}</Badge>
                          </div>
                          <p className="text-[11px] text-slate-500">
                            {parentObj ? `${localizeCatalogItem(parentObj, isHindi)} • ` : ''}
                            #{c.displayOrder} • {c.subcategoriesCount ?? 0} sub • {c.masterProductsCount ?? 0} master • {c.sellerProductsCount ?? 0} seller
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        <Button size="sm" variant="ghost" onClick={() => setInspectCatId(c._id)}>
                          <Eye className="w-3.5 h-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setEditingCatId(c._id);
                            setCatForm({
                              name: c.name,
                              nameHi: c.nameI18n?.hi || '',
                              code: c.code || '',
                              description: c.description || '',
                              imageUrl: c.imageUrl || '',
                              icon: c.icon || '',
                              parentCategoryId: parentObj?._id || '',
                              displayOrder: String(c.displayOrder || 0),
                              seoTitle: c.seoTitle || '',
                              seoDescription: c.seoDescription || '',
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
              </div>
            )}
          </Card>

          {inspectCatId && inspectCatData && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-3 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="text-base font-extrabold text-slate-900">{localizeCatalogItem(inspectCatData.record, isHindi)}</h4>
                    <p className="text-slate-500">Orders: {inspectCatData.performance.totalOrders} • Units Sold: {inspectCatData.performance.totalUnits} • GMV: {formatINR(inspectCatData.performance.totalGmvPaise)}</p>
                  </div>
                  <button onClick={() => setInspectCatId(null)} className="p-1 rounded hover:bg-slate-100"><X className="w-4 h-4" /></button>
                </div>
                <div>
                  <b>{isHindi ? 'संबद्ध उप-श्रेणियाँ' : 'Subcategories'} ({inspectCatData.subcategories.length}):</b>{' '}
                  {inspectCatData.subcategories.map((sc) => sc.name).join(', ') || 'None'}
                </div>
                <div>
                  <b>{isHindi ? 'संबद्ध मास्टर उत्पाद' : 'Associated Master Products'} ({inspectCatData.masterProducts.length}):</b>
                  <div className="mt-1.5 space-y-1">
                    {inspectCatData.masterProducts.slice(0, 12).map((m) => (
                      <div key={m._id} className="p-2 rounded-lg border border-slate-200 flex justify-between">
                        <span className="font-bold">{m.name} ({m.sku})</span>
                        <span>{formatINR(m.suggestedMrpPaise)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </Card>
            </div>
          )}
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
                <button onClick={resetTaxForm} className="text-xs text-slate-500 underline">{t('catalogue.actions.cancelEdit')}</button>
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
                    isActive: taxForm.isActive,
                  };
                  if (activeTaxKind === 'brand') {
                    payload.logoUrl = taxForm.logoUrl.trim() || undefined;
                    payload.manufacturerName = taxForm.manufacturerName.trim() || undefined;
                    payload.countryOfOrigin = taxForm.countryOfOrigin.trim() || 'India';
                    payload.website = taxForm.website.trim() || undefined;
                    payload.supportEmail = taxForm.supportEmail.trim() || undefined;
                    payload.supportContact = taxForm.supportContact.trim() || undefined;
                    payload.verificationStatus = taxForm.verificationStatus;
                    payload.isFeatured = taxForm.isFeatured;
                    payload.assignedCategoryIds = taxForm.assignedCategoryIds;
                  } else if (activeTaxKind === 'attribute') {
                    payload.attributeType = taxForm.attributeType;
                    payload.allowedValues = taxForm.optionsCsv.split(',').map((x) => x.trim()).filter(Boolean);
                    payload.defaultValue = taxForm.defaultValue.trim() || undefined;
                    payload.unit = taxForm.unit.trim() || undefined;
                    payload.isRequired = taxForm.isRequired;
                    payload.isFilterable = taxForm.isFilterable;
                    payload.isSearchable = taxForm.isSearchable;
                    payload.displayOnProductPage = taxForm.displayOnProductPage;
                    payload.isVariantAttribute = taxForm.isVariantAttribute;
                    payload.displayOrder = Number(taxForm.displayOrder || 0);
                    payload.assignedCategoryIds = taxForm.assignedCategoryIds;
                  } else if (activeTaxKind === 'unit') {
                    payload.symbol = taxForm.symbol.trim() || taxForm.code.trim().toLowerCase();
                    payload.unitType = taxForm.unitType;
                    payload.baseUnit = taxForm.baseUnit.trim() || undefined;
                    payload.conversionFactor = Number(taxForm.conversionFactor || 1);
                    payload.decimalPrecision = Number(taxForm.decimalPrecision || 2);
                  } else if (activeTaxKind === 'packaging') {
                    payload.imageUrl = taxForm.imageUrl.trim() || undefined;
                    payload.material = taxForm.material.trim() || undefined;
                    payload.size = taxForm.size.trim() || undefined;
                    payload.packagingUnit = taxForm.packagingUnit.trim() || undefined;
                    payload.unitsPerPack = Number(taxForm.unitsPerPack || 1);
                    payload.dimensions = taxForm.dimensions.trim() || undefined;
                    payload.grossWeight = taxForm.grossWeight.trim() || undefined;
                    payload.netWeight = taxForm.netWeight.trim() || undefined;
                    payload.isRecyclable = taxForm.isRecyclable;
                    payload.isReturnable = taxForm.isReturnable;
                    payload.depositPaise = toPaiseInput(Number(taxForm.depositRupees || 0));
                  }

                  if (editingTaxId) {
                    await api.patch(`/admin/catalogue/taxonomy/${editingTaxId}`, payload);
                    onNotify(isHindi ? 'अपडेट सहेजा गया' : 'Saved successfully');
                  } else {
                    await api.post(`/admin/catalogue/${subTab}`, payload);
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
                  <input required disabled={Boolean(editingTaxId)} value={taxForm.code} onChange={(e) => setTaxForm((s) => ({ ...s, code: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl disabled:bg-slate-100 font-mono" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.name')} *</label>
                  <input required value={taxForm.name} onChange={(e) => setTaxForm((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                  <input value={taxForm.nameHi} onChange={(e) => setTaxForm((s) => ({ ...s, nameHi: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
              </div>

              {activeTaxKind === 'brand' && (
                <>
                  <ImageUploadInput
                    folder="kiranasetu/brands"
                    value={taxForm.logoUrl}
                    onUploaded={(url) => setTaxForm((s) => ({ ...s, logoUrl: url }))}
                    label={t('catalogue.fields.imageUrl')}
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input placeholder={t('catalogue.fields.manufacturer')} value={taxForm.manufacturerName} onChange={(e) => setTaxForm((s) => ({ ...s, manufacturerName: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input placeholder={t('catalogue.fields.countryOfOrigin')} value={taxForm.countryOfOrigin} onChange={(e) => setTaxForm((s) => ({ ...s, countryOfOrigin: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input placeholder="Website URL" value={taxForm.website} onChange={(e) => setTaxForm((s) => ({ ...s, website: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input placeholder="Support Email / Contact" value={taxForm.supportEmail} onChange={(e) => setTaxForm((s) => ({ ...s, supportEmail: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div className="grid grid-cols-2 gap-2 items-center">
                    <select value={taxForm.verificationStatus} onChange={(e) => setTaxForm((s) => ({ ...s, verificationStatus: e.target.value as 'pending' | 'verified' | 'rejected' }))} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      <option value="verified">Verified</option>
                      <option value="pending">Pending</option>
                      <option value="rejected">Rejected</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 font-semibold">
                      <input type="checkbox" checked={taxForm.isFeatured} onChange={(e) => setTaxForm((s) => ({ ...s, isFeatured: e.target.checked }))} />
                      {isHindi ? 'फ़ीचर्ड ब्रांड' : 'Featured Brand'}
                    </label>
                  </div>
                </>
              )}

              {activeTaxKind === 'attribute' && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={taxForm.attributeType} onChange={(e) => setTaxForm((s) => ({ ...s, attributeType: e.target.value as NonNullable<TaxonomyRecord['attributeType']> }))} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      <option value="text">Text</option>
                      <option value="number">Number</option>
                      <option value="boolean">Boolean</option>
                      <option value="dropdown">Dropdown</option>
                      <option value="multi_select">Multi-select</option>
                      <option value="date">Date</option>
                      <option value="measurement">Measurement</option>
                      <option value="color">Colour</option>
                      <option value="image">Image</option>
                    </select>
                    <input placeholder={t('catalogue.fields.options')} value={taxForm.optionsCsv} onChange={(e) => setTaxForm((s) => ({ ...s, optionsCsv: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px]">
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isRequired} onChange={(e) => setTaxForm((s) => ({ ...s, isRequired: e.target.checked }))} /> Required</label>
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isFilterable} onChange={(e) => setTaxForm((s) => ({ ...s, isFilterable: e.target.checked }))} /> Filterable</label>
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isSearchable} onChange={(e) => setTaxForm((s) => ({ ...s, isSearchable: e.target.checked }))} /> Searchable</label>
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isVariantAttribute} onChange={(e) => setTaxForm((s) => ({ ...s, isVariantAttribute: e.target.checked }))} /> Variant Attribute</label>
                  </div>
                </>
              )}

              {activeTaxKind === 'unit' && (
                <div className="grid grid-cols-2 gap-2">
                  <input placeholder={t('catalogue.fields.symbol')} value={taxForm.symbol} onChange={(e) => setTaxForm((s) => ({ ...s, symbol: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <select value={taxForm.unitType} onChange={(e) => setTaxForm((s) => ({ ...s, unitType: e.target.value as NonNullable<TaxonomyRecord['unitType']> }))} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
                    <option value="weight">Weight</option>
                    <option value="volume">Volume</option>
                    <option value="count">Count</option>
                    <option value="length">Length</option>
                    <option value="bulk">Bulk / Carton</option>
                  </select>
                  <input placeholder={t('catalogue.fields.baseUnit')} value={taxForm.baseUnit} onChange={(e) => setTaxForm((s) => ({ ...s, baseUnit: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input type="number" step="0.001" min="0.0001" placeholder={t('catalogue.fields.conversionFactor')} value={taxForm.conversionFactor} onChange={(e) => setTaxForm((s) => ({ ...s, conversionFactor: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                </div>
              )}

              {activeTaxKind === 'packaging' && (
                <>
                  <div className="grid grid-cols-2 gap-2">
                    <input placeholder={t('catalogue.fields.material')} value={taxForm.material} onChange={(e) => setTaxForm((s) => ({ ...s, material: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input placeholder="Dimensions (e.g. 30x20x10 cm)" value={taxForm.dimensions} onChange={(e) => setTaxForm((s) => ({ ...s, dimensions: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input type="number" placeholder="Units per pack" value={taxForm.unitsPerPack} onChange={(e) => setTaxForm((s) => ({ ...s, unitsPerPack: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                    <input type="number" placeholder="Deposit (₹)" value={taxForm.depositRupees} onChange={(e) => setTaxForm((s) => ({ ...s, depositRupees: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div className="flex flex-wrap gap-3 text-[11px]">
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isRecyclable} onChange={(e) => setTaxForm((s) => ({ ...s, isRecyclable: e.target.checked }))} /> Recyclable</label>
                    <label className="inline-flex items-center gap-1"><input type="checkbox" checked={taxForm.isReturnable} onChange={(e) => setTaxForm((s) => ({ ...s, isReturnable: e.target.checked }))} /> Returnable</label>
                  </div>
                </>
              )}

              <div>
                <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.description')}</label>
                <textarea rows={2} value={taxForm.description} onChange={(e) => setTaxForm((s) => ({ ...s, description: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
              </div>

              {(activeTaxKind === 'brand' || activeTaxKind === 'attribute') && (
                <div>
                  <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.assignedCategories')}</label>
                  <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto p-2 border border-slate-200 rounded-xl bg-slate-50/70">
                    {rootCategories.map((rc) => {
                      const checked = taxForm.assignedCategoryIds.includes(rc._id);
                      return (
                        <button
                          key={rc._id}
                          type="button"
                          onClick={() =>
                            setTaxForm((s) => ({
                              ...s,
                              assignedCategoryIds: checked ? s.assignedCategoryIds.filter((x) => x !== rc._id) : [...s.assignedCategoryIds, rc._id],
                            }))
                          }
                          className={`px-2 py-1 rounded-lg text-[11px] font-semibold border ${checked ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
                        >
                          {localizeCatalogItem(rc, isHindi)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label className="inline-flex items-center gap-2 font-semibold text-slate-700">
                <input type="checkbox" checked={taxForm.isActive} onChange={(e) => setTaxForm((s) => ({ ...s, isActive: e.target.checked }))} />
                {t('catalogue.fields.active')}
              </label>

              <Button type="submit" size="sm" className="w-full">
                {editingTaxId ? t('catalogue.actions.saveChanges') : t('catalogue.actions.create')}
              </Button>
            </form>
          </Card>

          <Card className="lg:col-span-7 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={taxSearch} onChange={(e) => setTaxSearch(e.target.value)} placeholder={isHindi ? 'कोड या नाम से खोजें...' : 'Search by code or name...'} className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl" />
              </div>
              {activeTaxKind === 'brand' && (
                <select value={taxFilterExtra} onChange={(e) => setTaxFilterExtra(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">All Verification</option>
                  <option value="verified">Verified</option>
                  <option value="pending">Pending</option>
                  <option value="rejected">Rejected</option>
                </select>
              )}
              {activeTaxKind === 'unit' && (
                <select value={taxFilterExtra} onChange={(e) => setTaxFilterExtra(e.target.value)} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">All Unit Types</option>
                  <option value="weight">Weight</option>
                  <option value="volume">Volume</option>
                  <option value="count">Count</option>
                  <option value="bulk">Bulk</option>
                </select>
              )}
              <span className="text-xs text-slate-500 font-semibold">{displayedTaxItems.length}</span>
            </div>

            {loadingTax ? (
              <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
            ) : (
              <div className="space-y-2 max-h-[560px] overflow-y-auto pr-1">
                {displayedTaxItems.map((item) => (
                  <div key={item._id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-3 min-w-0">
                      {(item.logoUrl || item.imageUrl) && (
                        <img src={item.logoUrl || item.imageUrl} alt={item.name} className="w-9 h-9 rounded-lg object-contain border border-slate-200 p-0.5" />
                      )}
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-sm text-slate-900">{isHindi && item.nameHi ? item.nameHi : item.name}</span>
                          <span className="text-[11px] font-mono px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">{item.code}</span>
                          <Badge tone={item.isActive ? 'green' : 'slate'}>{item.isActive ? t('catalogue.statuses.active') : t('catalogue.statuses.inactive')}</Badge>
                          {item.kind === 'brand' && item.verificationStatus && (
                            <Badge tone={statusTone(item.verificationStatus)}>{item.verificationStatus}</Badge>
                          )}
                          {item.kind === 'unit' && item.unitType && (
                            <Badge tone="blue">{item.unitType} • ×{item.conversionFactor || 1} {item.baseUnit || ''}</Badge>
                          )}
                          {item.kind === 'packaging' && item.material && (
                            <Badge tone="slate">{item.material}</Badge>
                          )}
                        </div>
                        {item.description && <p className="text-[11px] text-slate-500">{item.description}</p>}
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setInspectTaxId(item._id)}>
                        <Eye className="w-3.5 h-3.5" />
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setEditingTaxId(item._id);
                          setTaxForm((s) => ({
                            ...s,
                            code: item.code,
                            name: item.name,
                            nameHi: item.nameHi || '',
                            description: item.description || '',
                            logoUrl: item.logoUrl || '',
                            imageUrl: item.imageUrl || '',
                            manufacturerName: item.manufacturerName || '',
                            countryOfOrigin: item.countryOfOrigin || 'India',
                            website: item.website || '',
                            supportEmail: item.supportEmail || '',
                            verificationStatus: item.verificationStatus || 'verified',
                            isFeatured: Boolean(item.isFeatured),
                            attributeType: item.attributeType || 'text',
                            optionsCsv: (item.allowedValues || item.metadata?.options || []).join(', '),
                            isRequired: Boolean(item.isRequired),
                            isFilterable: item.isFilterable !== false,
                            isSearchable: item.isSearchable !== false,
                            isVariantAttribute: Boolean(item.isVariantAttribute),
                            symbol: item.symbol || '',
                            unitType: item.unitType || 'weight',
                            baseUnit: item.baseUnit || '',
                            conversionFactor: String(item.conversionFactor || 1),
                            material: item.material || '',
                            dimensions: item.dimensions || '',
                            unitsPerPack: String(item.unitsPerPack || 1),
                            isRecyclable: item.isRecyclable !== false,
                            isReturnable: Boolean(item.isReturnable),
                            depositRupees: String((item.depositPaise || 0) / 100),
                            assignedCategoryIds: (item.assignedCategoryIds || []).map((c) => (typeof c === 'string' ? c : c._id)),
                            isActive: item.isActive,
                          }));
                        }}
                      >
                        <Edit3 className="w-3.5 h-3.5" />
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

          {inspectTaxId && inspectTaxData && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-3 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="text-base font-extrabold text-slate-900">{inspectTaxData.record.name} ({inspectTaxData.record.code})</h4>
                    <p className="text-slate-500">{inspectTaxData.record.description || '—'}</p>
                  </div>
                  <button onClick={() => setInspectTaxId(null)} className="p-1 rounded hover:bg-slate-100"><X className="w-4 h-4" /></button>
                </div>
                <p className="font-bold text-slate-700">{isHindi ? 'संबद्ध मास्टर उत्पाद' : 'Associated Master Products'} ({inspectTaxData.associatedProducts.length})</p>
                <div className="space-y-1.5">
                  {inspectTaxData.associatedProducts.map((mp) => (
                    <div key={mp._id} className="p-2 rounded-lg border border-slate-200 flex justify-between">
                      <span className="font-bold">{mp.name} ({mp.sku})</span>
                      <span>{formatINR(mp.suggestedMrpPaise)}</span>
                    </div>
                  ))}
                  {inspectTaxData.associatedProducts.length === 0 && <p className="text-slate-500">None linked yet.</p>}
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 7 & 9. MASTER PRODUCT CATALOGUE + PRODUCT STATUS MANAGEMENT     */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {(subTab === 'master-products' || subTab === 'status') && (
        <div className="space-y-4">
          {subTab === 'master-products' && (
            <Card className="p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-2">
                  <PackagePlus className="w-4 h-4 text-blue-600" />
                  {editingMpId ? t('catalogue.actions.edit') : isHindi ? 'नया मास्टर उत्पाद बनाएँ' : 'Create Master Product'}
                </h3>
                <div className="flex flex-wrap items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => setShowBulkImport((v) => !v)}>
                    <Upload className="w-3.5 h-3.5" /> {t('catalogue.actions.bulkImport')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setShowDuplicatesModal(true)}>
                    <GitMerge className="w-3.5 h-3.5" /> {t('catalogue.actions.mergeDuplicates')}
                  </Button>
                  {editingMpId && (
                    <button onClick={resetMpForm} className="text-xs text-slate-500 underline">{t('catalogue.actions.cancelEdit')}</button>
                  )}
                </div>
              </div>

              {showBulkImport && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
                  <p className="font-bold text-slate-800">{isHindi ? 'CSV पंक्तियाँ पेस्ट करें' : 'Paste CSV Rows (header + lines)'}</p>
                  <textarea rows={4} value={bulkCsvText} onChange={(e) => setBulkCsvText(e.target.value)} className="w-full p-2 border rounded-lg font-mono text-[11px] bg-white" />
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          const lines = bulkCsvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                          if (lines.length < 2) {
                            onNotify('Provide CSV header and at least one row');
                            return;
                          }
                          const headers = lines[0].split(',').map((h) => h.trim());
                          const rows = lines.slice(1).map((line) => {
                            const vals = line.split(',').map((v) => v.trim());
                            const obj: Record<string, unknown> = {};
                            headers.forEach((h, i) => {
                              obj[h] = h === 'suggestedMrpPaise' ? Number(vals[i] || 10000) : vals[i] || '';
                            });
                            return obj;
                          });
                          const res = await api.post('/admin/catalogue/master-products/bulk-import', { rows });
                          setBulkImportResult(res.data.data);
                          onNotify(res.data.message || 'Imported');
                          await invalidateCatalogue();
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      Run CSV Import
                    </Button>
                    {bulkImportResult && (
                      <span className="font-bold text-blue-700">
                        Created: {bulkImportResult.created} | Errors: {bulkImportResult.skipped}
                      </span>
                    )}
                  </div>
                </div>
              )}

              <form
                className="space-y-3 text-xs"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    const attrs: Record<string, string> = {};
                    for (const pair of mpForm.attributesPairs) {
                      if (pair.key.trim() && pair.value.trim()) attrs[pair.key.trim()] = pair.value.trim();
                    }
                    const payload = {
                      name: mpForm.name.trim(),
                      nameHi: mpForm.nameHi.trim() || undefined,
                      sku: mpForm.sku.trim(),
                      barcode: mpForm.barcode.trim() || undefined,
                      images: mpForm.imagesCsv.split(/[,\n]/).map((x) => x.trim()).filter(Boolean),
                      shortDescription: mpForm.shortDescription.trim() || undefined,
                      description: mpForm.description.trim() || undefined,
                      categoryId: mpForm.categoryId || rootCategories[0]?._id,
                      subcategoryId: mpForm.subcategoryId || null,
                      brand: mpForm.brand.trim(),
                      manufacturer: mpForm.manufacturer.trim() || undefined,
                      countryOfOrigin: mpForm.countryOfOrigin.trim() || 'India',
                      productType: mpForm.productType,
                      attributes: attrs,
                      unit: mpForm.unit,
                      packSize: mpForm.packSize.trim(),
                      packagingType: mpForm.packagingType,
                      hsnCode: mpForm.hsnCode.trim() || undefined,
                      taxClass: mpForm.taxClass.trim() || 'GST 5%',
                      gstBps: Number(mpForm.gstBps || 0),
                      shelfLife: mpForm.shelfLife.trim() || undefined,
                      storageInstructions: mpForm.storageInstructions.trim() || undefined,
                      moq: Number(mpForm.moq || 1),
                      maxOrderQty: Number(mpForm.maxOrderQty || 500),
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
                    <input required value={mpForm.name} onChange={(e) => setMpForm((s) => ({ ...s, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.nameHi')}</label>
                    <input value={mpForm.nameHi} onChange={(e) => setMpForm((s) => ({ ...s, nameHi: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.sku')} *</label>
                    <input required value={mpForm.sku} onChange={(e) => setMpForm((s) => ({ ...s, sku: e.target.value }))} placeholder="M-AASH-5KG" className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.barcode')}</label>
                    <input value={mpForm.barcode} onChange={(e) => setMpForm((s) => ({ ...s, barcode: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.category')} *</label>
                    <select required value={mpForm.categoryId || rootCategories[0]?._id || ''} onChange={(e) => setMpForm((s) => ({ ...s, categoryId: e.target.value, subcategoryId: '' }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      {rootCategories.map((c) => (
                        <option key={c._id} value={c._id}>{localizeCatalogItem(c, isHindi)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.subcategory')}</label>
                    <select value={mpForm.subcategoryId} onChange={(e) => setMpForm((s) => ({ ...s, subcategoryId: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      <option value="">-- {isHindi ? 'कोई नहीं' : 'None'} --</option>
                      {subcategoriesForSelectedRoot.map((sc) => (
                        <option key={sc._id} value={sc._id}>{localizeCatalogItem(sc, isHindi)}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.brand')} *</label>
                    <input required list="admin-brand-options" value={mpForm.brand} onChange={(e) => setMpForm((s) => ({ ...s, brand: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                    <datalist id="admin-brand-options">{brands.map((b) => <option key={b._id} value={b.name} />)}</datalist>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.suggestedMrp')} *</label>
                    <input required type="number" min="1" step="0.01" value={mpForm.suggestedMrpRupees} onChange={(e) => setMpForm((s) => ({ ...s, suggestedMrpRupees: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>

                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.unit')} *</label>
                    <select value={mpForm.unit} onChange={(e) => setMpForm((s) => ({ ...s, unit: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      {units.map((u) => (
                        <option key={u._id} value={u.code.toLowerCase()}>{u.name} ({u.code})</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.packSize')} *</label>
                    <input required value={mpForm.packSize} onChange={(e) => setMpForm((s) => ({ ...s, packSize: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl" />
                  </div>
                  <div>
                    <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.packagingType')}</label>
                    <select value={mpForm.packagingType} onChange={(e) => setMpForm((s) => ({ ...s, packagingType: e.target.value }))} className="w-full px-3 py-2 border border-slate-300 rounded-xl bg-white">
                      {packagingTypes.map((pk) => <option key={pk._id} value={pk.name}>{pk.name}</option>)}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.status')}</label>
                      <select value={mpForm.status} onChange={(e) => setMpForm((s) => ({ ...s, status: e.target.value as MasterProductRecord['status'] }))} className="w-full px-2 py-2 border border-slate-300 rounded-xl bg-white">
                        {(['active', 'approved', 'draft', 'pending_approval', 'inactive', 'suspended', 'discontinued', 'archived'] as const).map((st) => (
                          <option key={st} value={st}>{t(`catalogue.statuses.${st}` as any)}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block font-semibold text-slate-600 mb-1">{t('catalogue.fields.visibility')}</label>
                      <select value={mpForm.visibility} onChange={(e) => setMpForm((s) => ({ ...s, visibility: e.target.value as MasterProductRecord['visibility'] }))} className="w-full px-2 py-2 border border-slate-300 rounded-xl bg-white">
                        <option value="public">Public</option>
                        <option value="b2c_only">B2C</option>
                        <option value="b2b_only">B2B</option>
                        <option value="hidden">Hidden</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-4 gap-2.5">
                  <input placeholder={t('catalogue.fields.hsnCode')} value={mpForm.hsnCode} onChange={(e) => setMpForm((s) => ({ ...s, hsnCode: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl font-mono" />
                  <input placeholder={t('catalogue.fields.taxClass')} value={mpForm.taxClass} onChange={(e) => setMpForm((s) => ({ ...s, taxClass: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input placeholder="Shelf Life (e.g. 9 Months)" value={mpForm.shelfLife} onChange={(e) => setMpForm((s) => ({ ...s, shelfLife: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input placeholder={t('catalogue.fields.manufacturer')} value={mpForm.manufacturer} onChange={(e) => setMpForm((s) => ({ ...s, manufacturer: e.target.value }))} className="px-3 py-2 border border-slate-300 rounded-xl" />
                </div>

                <div className="grid sm:grid-cols-2 gap-2.5">
                  <input value={mpForm.imagesCsv} onChange={(e) => setMpForm((s) => ({ ...s, imagesCsv: e.target.value }))} placeholder={`${t('catalogue.fields.imageUrl')} (comma separated)`} className="px-3 py-2 border border-slate-300 rounded-xl" />
                  <input value={mpForm.description} onChange={(e) => setMpForm((s) => ({ ...s, description: e.target.value }))} placeholder={t('catalogue.fields.description')} className="px-3 py-2 border border-slate-300 rounded-xl" />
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
                          variants: [...s.variants, { sku: s.sku ? `${s.sku}-V${s.variants.length + 1}` : '', barcode: '', label: '', unit: s.unit, packSize: '', packagingType: s.packagingType, suggestedMrpRupees: '' }],
                        }))
                      }
                      className="text-blue-700 font-bold inline-flex items-center gap-1"
                    >
                      <Plus className="w-3.5 h-3.5" /> {t('catalogue.actions.addVariant')}
                    </button>
                  </div>
                  {mpForm.variants.map((v, idx) => (
                    <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-1.5 items-center">
                      <input placeholder="Variant SKU *" value={v.sku} onChange={(e) => setMpForm((s) => ({ ...s, variants: s.variants.map((item, i) => (i === idx ? { ...item, sku: e.target.value } : item)) }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono" />
                      <input placeholder="Label (10 kg)" value={v.label} onChange={(e) => setMpForm((s) => ({ ...s, variants: s.variants.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)) }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white" />
                      <input placeholder="Pack Size" value={v.packSize} onChange={(e) => setMpForm((s) => ({ ...s, variants: s.variants.map((item, i) => (i === idx ? { ...item, packSize: e.target.value } : item)) }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white" />
                      <input placeholder="Barcode" value={v.barcode} onChange={(e) => setMpForm((s) => ({ ...s, variants: s.variants.map((item, i) => (i === idx ? { ...item, barcode: e.target.value } : item)) }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white font-mono" />
                      <input type="number" placeholder="MRP ₹" value={v.suggestedMrpRupees} onChange={(e) => setMpForm((s) => ({ ...s, variants: s.variants.map((item, i) => (i === idx ? { ...item, suggestedMrpRupees: e.target.value } : item)) }))} className="px-2 py-1.5 border border-slate-300 rounded-lg bg-white" />
                      <button type="button" onClick={() => setMpForm((s) => ({ ...s, variants: s.variants.filter((_, i) => i !== idx) }))} className="px-2 py-1.5 text-rose-600 font-bold text-left">{t('catalogue.actions.delete')}</button>
                    </div>
                  ))}
                </div>

                <Button type="submit" size="sm">
                  {editingMpId ? t('catalogue.actions.saveChanges') : t('catalogue.actions.create')}
                </Button>
              </form>
            </Card>
          )}

          {/* Filter Bar, Bulk Status Actions & Table */}
          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div className="flex flex-wrap items-center gap-2 flex-1">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input value={mpSearch} onChange={(e) => { setMpSearch(e.target.value); setMpPage(1); }} placeholder={isHindi ? 'नाम, SKU, बारकोड, ब्रांड या विक्रेता...' : 'Search name, SKU, barcode, brand, seller...'} className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 rounded-xl" />
                </div>
                <select value={mpCategoryFilter} onChange={(e) => { setMpCategoryFilter(e.target.value); setMpPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
                  {rootCategories.map((c) => <option key={c._id} value={c._id}>{localizeCatalogItem(c, isHindi)}</option>)}
                </select>
                <select value={mpBrandFilter} onChange={(e) => { setMpBrandFilter(e.target.value); setMpPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
                  {brands.map((b) => <option key={b._id} value={b.name}>{b.name}</option>)}
                </select>
                <select value={mpStatusFilter} onChange={(e) => { setMpStatusFilter(e.target.value); setMpPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
                  {(['active', 'approved', 'inactive', 'suspended', 'discontinued', 'archived', 'pending_approval', 'draft'] as const).map((st) => (
                    <option key={st} value={st}>{t(`catalogue.statuses.${st}` as any)}</option>
                  ))}
                </select>
                <select value={mpSellerTypeFilter} onChange={(e) => { setMpSellerTypeFilter(e.target.value); setMpPage(1); }} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                  <option value="">All Portals</option>
                  <option value="shop">Listed by Retailers</option>
                  <option value="wholesaler">Listed by Wholesalers</option>
                </select>
              </div>
              <Button size="sm" variant="outline" onClick={handleExportCsv}>
                <Download className="w-3.5 h-3.5" /> {t('catalogue.actions.exportCsv')}
              </Button>
            </div>

            {selectedIds.length > 0 && (
              <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-bold text-blue-900">{selectedIds.length} selected</span>
                <input
                  value={statusReason}
                  onChange={(e) => setStatusReason(e.target.value)}
                  placeholder={isHindi ? 'स्थिति परिवर्तन का कारण...' : 'Status change reason...'}
                  className="px-2.5 py-1 border border-blue-300 rounded-lg bg-white flex-1 min-w-[160px]"
                />
                <div className="flex flex-wrap items-center gap-1.5">
                  {(['active', 'inactive', 'suspended', 'archived', 'discontinued'] as const).map((nextSt) => (
                    <Button
                      key={nextSt}
                      size="sm"
                      variant={nextSt === 'active' ? 'primary' : nextSt === 'suspended' || nextSt === 'discontinued' ? 'danger' : 'outline'}
                      onClick={async () => {
                        try {
                          await api.post('/admin/catalogue/master-products/bulk-status', { ids: selectedIds, status: nextSt, reason: statusReason || undefined });
                          onNotify(isHindi ? 'थोक स्थिति अपडेट हुई' : 'Bulk status updated');
                          setSelectedIds([]);
                          setStatusReason('');
                          await invalidateCatalogue();
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      {t(`catalogue.statuses.${nextSt}` as any)}
                    </Button>
                  ))}
                  <button onClick={() => setSelectedIds([])} className="text-slate-600 underline ml-2">{t('catalogue.actions.clearSelection')}</button>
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
                          checked={(masterProductsRes?.items.length || 0) > 0 && masterProductsRes?.items.every((item) => selectedIds.includes(item._id))}
                          onChange={(e) => setSelectedIds(e.target.checked ? (masterProductsRes?.items || []).map((i) => i._id) : [])}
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
                              onChange={(e) => setSelectedIds((prev) => (e.target.checked ? [...prev, mp._id] : prev.filter((id) => id !== mp._id)))}
                            />
                          </td>
                          <td className="py-2.5 pr-3">
                            <button onClick={() => setInspectMpId(mp._id)} className="text-left group">
                              <p className="font-bold text-blue-700 group-hover:underline">{localizeCatalogItem(mp, isHindi)}</p>
                              <p className="text-[11px] text-slate-500 font-mono">{mp.sku} {mp.barcode ? `• ${mp.barcode}` : ''} • {mp.brand}</p>
                            </button>
                          </td>
                          <td className="py-2.5 pr-3">{catObj ? localizeCatalogItem(catObj, isHindi) : '—'}</td>
                          <td className="py-2.5 pr-3">{mp.packSize} ({mp.unit})</td>
                          <td className="py-2.5 pr-3 font-bold text-slate-900">{formatINR(mp.suggestedMrpPaise)}</td>
                          <td className="py-2.5 pr-3 text-[11px]">
                            <span className="text-blue-700 font-semibold">{mp.retailerListingsCount ?? 0} RTL</span> • <span className="text-emerald-700 font-semibold">{mp.wholesalerListingsCount ?? 0} WSL</span>
                          </td>
                          <td className="py-2.5 pr-3">
                            <Badge tone={statusTone(mp.status)}>{t(`catalogue.statuses.${mp.status}` as any)}</Badge>
                          </td>
                          <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                            <Button size="sm" variant="ghost" onClick={() => setInspectMpId(mp._id)}>
                              <Eye className="w-3.5 h-3.5" />
                            </Button>
                            {subTab === 'master-products' && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setEditingMpId(mp._id);
                                  const cId = typeof mp.categoryId === 'object' && mp.categoryId ? mp.categoryId._id : String(mp.categoryId || '');
                                  const scId = typeof mp.subcategoryId === 'object' && mp.subcategoryId ? mp.subcategoryId._id : String(mp.subcategoryId || '');
                                  setMpForm((s) => ({
                                    ...s,
                                    name: mp.name,
                                    nameHi: mp.nameI18n?.hi || '',
                                    sku: mp.sku,
                                    barcode: mp.barcode || '',
                                    imagesCsv: (mp.images || []).join(', '),
                                    description: mp.description || '',
                                    categoryId: cId,
                                    subcategoryId: scId,
                                    brand: mp.brand,
                                    manufacturer: mp.manufacturer || '',
                                    unit: mp.unit,
                                    packSize: mp.packSize,
                                    packagingType: mp.packagingType || 'Pouch',
                                    hsnCode: mp.hsnCode || '',
                                    taxClass: mp.taxClass || 'GST 5%',
                                    gstBps: String(mp.gstBps || 500),
                                    suggestedMrpRupees: String((mp.suggestedMrpPaise || 0) / 100),
                                    status: mp.status,
                                    visibility: mp.visibility || 'public',
                                  }));
                                }}
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant={mp.isActive ? 'danger' : 'primary'}
                              onClick={async () => {
                                try {
                                  await api.patch(`/admin/catalogue/master-products/${mp._id}/status`, {
                                    status: mp.isActive ? (subTab === 'status' ? 'suspended' : 'inactive') : 'active',
                                    reason: statusReason || undefined,
                                  });
                                  onNotify(isHindi ? 'स्थिति अपडेट की गई' : 'Status updated');
                                  await invalidateCatalogue();
                                } catch (err) {
                                  onNotify(getApiError(err));
                                }
                              }}
                            >
                              {mp.isActive ? (subTab === 'status' ? t('catalogue.actions.suspend') : t('catalogue.actions.deactivate')) : t('catalogue.actions.activate')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {masterProductsRes && masterProductsRes.pagination.pages > 1 && (
              <div className="flex items-center justify-between pt-2 text-xs text-slate-600">
                <span>Page {masterProductsRes.pagination.page} / {masterProductsRes.pagination.pages}</span>
                <div className="flex items-center gap-1.5">
                  <Button size="sm" variant="outline" disabled={mpPage <= 1} onClick={() => setMpPage((p) => p - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={mpPage >= masterProductsRes.pagination.pages} onClick={() => setMpPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>

          {showDuplicatesModal && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <Card className="w-full max-w-2xl max-h-[85vh] overflow-y-auto p-5 space-y-3 text-xs">
                <div className="flex items-start justify-between">
                  <div>
                    <h4 className="text-base font-extrabold text-slate-900 flex items-center gap-2"><AlertTriangle className="w-4 h-4 text-amber-600" /> {t('catalogue.actions.mergeDuplicates')}</h4>
                    <p className="text-slate-500">Matched by normalized Brand + Name + Pack Size.</p>
                  </div>
                  <button onClick={() => setShowDuplicatesModal(false)} className="p-1 rounded hover:bg-slate-100"><X className="w-4 h-4" /></button>
                </div>
                {duplicateGroups.length === 0 ? (
                  <p className="text-slate-500 py-6 text-center">{isHindi ? 'कोई डुप्लिकेट मास्टर उत्पाद नहीं मिला।' : 'No duplicate master product groups detected.'}</p>
                ) : (
                  duplicateGroups.map((grp) => (
                    <div key={grp.matchKey} className="p-3 rounded-xl border border-amber-200 bg-amber-50/40 space-y-2">
                      <p className="font-bold text-slate-900">{grp.records.length} potential matches ({grp.records[0].brand} — {grp.records[0].name})</p>
                      <div className="flex flex-wrap gap-2">
                        {grp.records.slice(1).map((dup) => (
                          <Button
                            key={dup._id}
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await api.post('/admin/catalogue/master-products/merge', {
                                  sourceMasterId: dup._id,
                                  targetMasterId: grp.records[0]._id,
                                  reason: 'Admin merged duplicate master product',
                                });
                                onNotify(`Merged ${dup.sku} into ${grp.records[0].sku}`);
                                await refetchDuplicates();
                                await invalidateCatalogue();
                              } catch (err) {
                                onNotify(getApiError(err));
                              }
                            }}
                          >
                            Merge {dup.sku} → {grp.records[0].sku}
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 8. PRODUCT APPROVAL WORKFLOW                                    */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {subTab === 'approvals' && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(['pending', 'modification_requested', 'approved', 'rejected', 'all'] as const).map((st) => (
                <button
                  key={st}
                  onClick={() => setReqStatusFilter(st)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${reqStatusFilter === st ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
                >
                  {st === 'all' ? (isHindi ? 'सभी' : 'All') : t(`catalogue.statuses.${st}` as any)}
                </button>
              ))}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {selectedApprovalIds.length > 0 && (
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.post('/admin/catalogue/approvals/bulk-approve', { ids: selectedApprovalIds });
                      onNotify(`Bulk approved ${selectedApprovalIds.length} requests`);
                      setSelectedApprovalIds([]);
                      await invalidateCatalogue();
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  {t('catalogue.actions.bulkApprove')} ({selectedApprovalIds.length})
                </Button>
              )}
              <select value={reqSellerTypeFilter} onChange={(e) => setReqSellerTypeFilter(e.target.value as '' | 'shop' | 'wholesaler')} className="px-2.5 py-1.5 text-xs border border-slate-300 rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी विक्रेता' : 'All Sellers'}</option>
                <option value="shop">{isHindi ? 'रिटेल दुकानदार' : 'Retailer'}</option>
                <option value="wholesaler">{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</option>
              </select>
              <input value={reqSearch} onChange={(e) => setReqSearch(e.target.value)} placeholder={isHindi ? 'उत्पाद या विक्रेता खोजें...' : 'Search product or seller...'} className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl" />
            </div>
          </div>

          {loadingReqs ? (
            <p className="text-xs text-slate-500 py-8 text-center">{isHindi ? 'लोड हो रहा है...' : 'Loading...'}</p>
          ) : (
            <div className="space-y-3">
              {approvalRequests.map((reqItem) => {
                const catObj = typeof reqItem.categoryId === 'object' && reqItem.categoryId ? reqItem.categoryId : null;
                const actionEligible = ['pending', 'modification_requested', 'pending_review', 'under_review', 'submitted'].includes(reqItem.status);
                return (
                  <div key={reqItem._id} className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5 text-xs">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="flex items-start gap-2.5">
                        {actionEligible && (
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={selectedApprovalIds.includes(reqItem._id)}
                            onChange={(e) => setSelectedApprovalIds((prev) => (e.target.checked ? [...prev, reqItem._id] : prev.filter((id) => id !== reqItem._id)))}
                          />
                        )}
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-extrabold text-sm text-slate-900">{reqItem.name}</span>
                            <Badge tone={statusTone(reqItem.status)}>{t(`catalogue.statuses.${reqItem.status}` as any)}</Badge>
                            <Badge tone="blue">{reqItem.sellerType === 'wholesaler' ? 'Wholesaler' : 'Retailer'}</Badge>
                          </div>
                          <p className="text-slate-600 mt-0.5">
                            {reqItem.sellerName} • {reqItem.brand} • {reqItem.packSize} ({reqItem.unit})
                            {catObj ? ` • ${localizeCatalogItem(catObj, isHindi)}` : ''} • MRP {formatINR(reqItem.suggestedMrpPaise)} • Offer {formatINR(reqItem.sellerPricePaise)} • Stock {reqItem.initialStock}
                          </p>
                          {reqItem.sku && <p className="font-mono text-[11px] text-slate-500">SKU: {reqItem.sku}</p>}
                          {reqItem.rejectionReason && <p className="text-rose-700 font-semibold mt-1">{reqItem.rejectionReason}</p>}
                        </div>
                      </div>
                      <span className="text-[11px] text-slate-400">{formatDateIST(reqItem.createdAt)}</span>
                    </div>

                    {actionEligible && (
                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
                        <input
                          value={reviewReasons[reqItem._id] || ''}
                          onChange={(e) => setReviewReasons((prev) => ({ ...prev, [reqItem._id]: e.target.value }))}
                          placeholder={isHindi ? 'अस्वीकार / संशोधन हेतु टिप्पणी या कारण लिखें...' : 'Rejection reason or review notes...'}
                          className="flex-1 min-w-[220px] px-3 py-1.5 border border-slate-300 rounded-xl"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, { action: 'approve', notes: reviewReasons[reqItem._id] || undefined });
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
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, { action: 'request_modifications', notes: reviewReasons[reqItem._id] || undefined });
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
                            const reason = (reviewReasons[reqItem._id] || '').trim();
                            if (!reason) {
                              onNotify(isHindi ? 'कृपया अस्वीकार करने का कारण लिखें।' : 'Please enter a rejection reason.');
                              return;
                            }
                            try {
                              await api.patch(`/admin/catalogue/approval-requests/${reqItem._id}/review`, { action: 'reject', rejectionReason: reason });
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
                <p className="text-xs text-slate-500 text-center py-8">{isHindi ? 'कोई उत्पाद स्वीकृति अनुरोध लंबित नहीं है।' : 'No product approval requests found.'}</p>
              )}
            </div>
          )}
        </Card>
      )}

      {/* ─────────────────────────────────────────────────────────────── */}
      {/* 10 & 11. CATALOGUE ANALYTICS & CATALOGUE SETTINGS               */}
      {/* ─────────────────────────────────────────────────────────────── */}
      {subTab === 'analytics' && <AdminCatalogueAnalytics onSelectMasterProduct={(id) => { setSubTab('master-products'); setInspectMpId(id); }} />}
      {subTab === 'settings' && <AdminCatalogueSettings onNotify={onNotify} />}
    </div>
  );
}
