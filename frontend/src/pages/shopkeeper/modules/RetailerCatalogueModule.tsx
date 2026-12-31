import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Boxes,
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  Eye,
  FileSpreadsheet,
  Filter,
  History,
  Image as ImageIcon,
  Layers,
  LayoutGrid,
  List,
  Lock,
  Package,
  PackageCheck,
  PackagePlus,
  PackageX,
  Percent,
  Plus,
  Power,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import {
  AmazonStyleProductWizard,
  ProductFormMetadata,
  buildExpandedProductPayload,
} from '../../../components/products/AmazonStyleProductWizard';
import {
  EMPTY_AMAZON_PRODUCT_FORM,
  mapProductRecordToFormState,
} from '../../../components/products/productListingTypes';

export type CatalogueSubTab =
  | 'catalogue_overview'
  | 'browse_master_products'
  | 'my_store_products'
  | 'add_new_product'
  | 'product_variants'
  | 'selling_price_mgmt'
  | 'product_discounts'
  | 'product_availability'
  | 'product_images'
  | 'pending_product_approvals'
  | 'inactive_products'
  | 'product_activity_history';

const CATALOGUE_SECTIONS: Array<{ id: CatalogueSubTab; en: string; hi: string }> = [
  { id: 'catalogue_overview', en: 'Overview', hi: 'अवलोकन' },
  { id: 'browse_master_products', en: 'Master Catalogue', hi: 'मास्टर कैटलॉग' },
  { id: 'my_store_products', en: 'My Products', hi: 'मेरे उत्पाद' },
  { id: 'add_new_product', en: 'Add Product', hi: 'उत्पाद जोड़ें' },
  { id: 'product_variants', en: 'Variants', hi: 'वेरिएंट्स' },
  { id: 'selling_price_mgmt', en: 'Selling Prices', hi: 'बिक्री मूल्य' },
  { id: 'product_discounts', en: 'Discounts', hi: 'छूट' },
  { id: 'product_availability', en: 'Availability', hi: 'उपलब्धता' },
  { id: 'product_images', en: 'Images', hi: 'छवियाँ' },
  { id: 'pending_product_approvals', en: 'Approvals', hi: 'स्वीकृतियाँ' },
  { id: 'inactive_products', en: 'Inactive', hi: 'निष्क्रिय' },
  { id: 'product_activity_history', en: 'History', hi: 'इतिहास' },
];

interface ProductFilterState {
  search: string;
  categoryId: string;
  brand: string;
  status: string;
  stockStatus: string;
  approvalStatus: string;
  hasDiscount: boolean;
  hasVariants: boolean;
  recentOnly: boolean;
  sort: string;
}

const DEFAULT_FILTER: ProductFilterState = {
  search: '',
  categoryId: '',
  brand: '',
  status: '',
  stockStatus: '',
  approvalStatus: '',
  hasDiscount: false,
  hasVariants: false,
  recentOnly: false,
  sort: 'newest',
};

function statusTone(state: string): 'green' | 'amber' | 'red' | 'blue' {
  if (state === 'active' || state === 'approved') return 'green';
  if (state === 'low_stock' || state === 'pending_approval' || state === 'unavailable') return 'amber';
  if (state === 'out_of_stock' || state === 'rejected' || state === 'globally_deactivated' || state === 'inactive') return 'red';
  return 'blue';
}

export function RetailerCatalogueModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: {
  activeSection: CatalogueSubTab;
  onNavigateSection: (tab: CatalogueSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}) {
  const qc = useQueryClient();
  const [filterState, setFilterState] = useState<ProductFilterState>(DEFAULT_FILTER);
  const [selectedMasterForAdd, setSelectedMasterForAdd] = useState<Record<string, any> | null>(null);
  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [detailProductId, setDetailProductId] = useState<string | null>(null);
  const [editingStoreProductId, setEditingStoreProductId] = useState<string | null>(null);

  const {
    data: overview,
    isLoading: overviewLoading,
    refetch: refetchOverview,
  } = useQuery({
    queryKey: ['retailer-catalogue-overview'],
    queryFn: async () => (await api.get('/retailer/catalogue/overview')).data.data,
    refetchInterval: 30_000,
  });

  const invalidateCatalogue = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-overview'] }),
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-master'] }),
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-my-products'] }),
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-all-lite'] }),
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-activity'] }),
      qc.invalidateQueries({ queryKey: ['retailer-catalogue-detail'] }),
      qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }),
      qc.invalidateQueries({ queryKey: ['shopkeeper-master-catalogue'] }),
      qc.invalidateQueries({ queryKey: ['shopkeeper-product-requests'] }),
      qc.invalidateQueries({ queryKey: ['marketplace-products'] }),
      qc.invalidateQueries({ queryKey: ['shop-detail'] }),
      qc.invalidateQueries({ queryKey: ['shop-products'] }),
      qc.invalidateQueries({ queryKey: ['shop-categories'] }),
      qc.invalidateQueries({ queryKey: ['stores-directory'] }),
      qc.invalidateQueries({ queryKey: ['homepage-feed'] }),
      qc.invalidateQueries({ queryKey: ['product-detail'] }),
      qc.refetchQueries({ queryKey: ['retailer-catalogue-overview'] }),
      qc.refetchQueries({ queryKey: ['retailer-catalogue-my-products'] }),
      qc.refetchQueries({ queryKey: ['retailer-catalogue-all-lite'] }),
    ]);
  };

  const { data: allProductsData } = useQuery({
    queryKey: ['retailer-catalogue-all-lite'],
    queryFn: async () => (await api.get('/retailer/catalogue/my-products?limit=200')).data.data,
  });
  const allStoreProducts: Array<Record<string, any>> = useMemo(
    () => (Array.isArray(allProductsData?.items) ? allProductsData.items : []),
    [allProductsData]
  );

  useEffect(() => {
    if (!selectedProductId && allStoreProducts.length > 0) {
      setSelectedProductId(String(allStoreProducts[0]._id));
    }
  }, [allStoreProducts, selectedProductId]);

  const stats = overview?.stats || {};
  const facets = overview?.facets || { categories: [], brands: [], units: [] };
  const policy = overview?.policy || {
    allowSellerCustomImages: true,
    allowRetailerMrpOverride: true,
    requireApprovalForNewRetailerListing: false,
  };
  const perms = overview?.permissions || { canManageCatalogue: true, canManagePricing: true, canManagePromos: true };

  const jumpToFilteredProducts = (patch: Partial<ProductFilterState>, targetTab: CatalogueSubTab = 'my_store_products') => {
    setFilterState({ ...DEFAULT_FILTER, ...patch });
    onNavigateSection(targetTab);
  };

  return (
    <div className="space-y-4">
      <Card className="p-3 border-blue-200/80 bg-gradient-to-r from-blue-600/5 via-sky-50/70 to-white">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200/70">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Boxes className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-black text-slate-900">
                  {isHindi ? 'उत्पाद कैटलॉग प्रबंधन' : 'Retailer Product Catalogue'}
                </h2>
                <Badge tone="blue">
                  {stats.totalProducts ?? 0} {isHindi ? 'कुल उत्पाद' : 'SKUs Listed'}
                </Badge>
                <Badge tone="green">
                  {stats.activeProducts ?? 0} {isHindi ? 'सक्रिय' : 'Active'}
                </Badge>
                {(stats.pendingApprovalProducts ?? 0) > 0 && (
                  <Badge tone="amber">
                    {stats.pendingApprovalProducts} {isHindi ? 'लंबित' : 'Pending'}
                  </Badge>
                )}
              </div>
              <p className="text-[11px] text-slate-500 truncate">
                {isHindi
                  ? 'एडमिन मास्टर कैटलॉग से जुड़े खुदरा उत्पाद, मूल्य, वेरिएंट, छूट एवं उपलब्धता नियंत्रण।'
                  : 'Admin-governed Master Catalogue adoption, independent retail pricing, variants, store discounts & live customer sync.'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => void refetchOverview()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'ताज़ा करें' : 'Refresh'}
            </Button>
            {perms.canManageCatalogue && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSelectedMasterForAdd(null);
                    onNavigateSection('browse_master_products');
                  }}
                >
                  <Boxes className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'मास्टर कैटलॉग' : 'Browse Master'}
                </Button>
                <Button
                  size="sm"
                  onClick={() => {
                    setSelectedMasterForAdd(null);
                    setEditingStoreProductId(null);
                    onNavigateSection('add_new_product');
                  }}
                >
                  <PackagePlus className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'नया उत्पाद जोड़ें' : 'Add New Product'}
                </Button>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2.5">
          {CATALOGUE_SECTIONS.map((sec) => {
            const active = sec.id === activeSection;
            return (
              <button
                key={sec.id}
                type="button"
                onClick={() => onNavigateSection(sec.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-sky-600 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-sky-50 hover:text-blue-700'
                }`}
              >
                {isHindi ? sec.hi : sec.en}
              </button>
            );
          })}
        </div>
      </Card>

      {activeSection === 'catalogue_overview' && (
        <CatalogueOverviewSection
          stats={stats}
          policy={policy}
          isLoading={overviewLoading}
          isHindi={isHindi}
          onCardClick={jumpToFilteredProducts}
          onNavigate={onNavigateSection}
        />
      )}

      {activeSection === 'browse_master_products' && (
        <BrowseMasterProductsSection
          facets={facets}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onSelectAdd={(mp) => {
            setSelectedMasterForAdd(mp);
            onNavigateSection('add_new_product');
          }}
        />
      )}

      {activeSection === 'my_store_products' && (
        <MyStoreProductsSection
          filterState={filterState}
          onFilterChange={setFilterState}
          facets={facets}
          perms={perms}
          isHindi={isHindi}
          onOpenDetail={(id) => setDetailProductId(id)}
          onEditFullListing={(id) => {
            setEditingStoreProductId(id);
            onNavigateSection('add_new_product');
          }}
          onJumpToManage={(id, tab) => {
            setSelectedProductId(id);
            onNavigateSection(tab);
          }}
          onAddNew={() => onNavigateSection('add_new_product')}
          onNotifySuccess={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onNotifyError={onNotifyError}
        />
      )}

      {activeSection === 'add_new_product' && (
        <AddNewProductSection
          preselectedMaster={selectedMasterForAdd}
          editingProductId={editingStoreProductId}
          policy={policy}
          facets={facets}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onBrowseMaster={() => onNavigateSection('browse_master_products')}
          onSaved={async (msg) => {
            setSelectedMasterForAdd(null);
            setEditingStoreProductId(null);
            setFilterState(DEFAULT_FILTER);
            await invalidateCatalogue();
            onNotifySuccess(msg);
            onNavigateSection('my_store_products');
          }}
          onCancelEdit={() => {
            setEditingStoreProductId(null);
            setSelectedMasterForAdd(null);
            onNavigateSection('my_store_products');
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'product_variants' && (
        <ProductVariantsSection
          products={allStoreProducts}
          selectedProductId={selectedProductId}
          onSelectProduct={setSelectedProductId}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'selling_price_mgmt' && (
        <SellingPriceManagementSection
          products={allStoreProducts}
          policy={policy}
          canManagePricing={perms.canManagePricing}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'product_discounts' && (
        <ProductDiscountsSection
          products={allStoreProducts}
          selectedProductId={selectedProductId}
          onSelectProduct={setSelectedProductId}
          canManagePromos={perms.canManagePromos}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'product_availability' && (
        <ProductAvailabilitySection
          products={allStoreProducts}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'product_images' && (
        <ProductImagesSection
          products={allStoreProducts}
          selectedProductId={selectedProductId}
          onSelectProduct={setSelectedProductId}
          policy={policy}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'pending_product_approvals' && (
        <PendingApprovalsSection
          policy={policy}
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onBrowseMaster={() => onNavigateSection('browse_master_products')}
          onAddNew={() => onNavigateSection('add_new_product')}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'inactive_products' && (
        <InactiveProductsSection
          canManage={perms.canManageCatalogue}
          isHindi={isHindi}
          onSaved={async (msg) => {
            await invalidateCatalogue();
            onNotifySuccess(msg);
          }}
          onError={onNotifyError}
        />
      )}

      {activeSection === 'product_activity_history' && (
        <ProductActivityHistorySection isHindi={isHindi} />
      )}

      {detailProductId && (
        <ProductDetailDrawer
          productId={detailProductId}
          isHindi={isHindi}
          onClose={() => setDetailProductId(null)}
          onJump={(tab) => {
            setSelectedProductId(detailProductId);
            setDetailProductId(null);
            onNavigateSection(tab);
          }}
        />
      )}
    </div>
  );
}

/* 1. Catalogue Overview (10 Clickable Stats + Filters Shortcut + Policy Summary) */
function CatalogueOverviewSection({
  stats,
  policy,
  isLoading,
  isHindi,
  onCardClick,
  onNavigate,
}: {
  stats: Record<string, number>;
  policy: Record<string, any>;
  isLoading: boolean;
  isHindi: boolean;
  onCardClick: (patch: Partial<ProductFilterState>, tab?: CatalogueSubTab) => void;
  onNavigate: (tab: CatalogueSubTab) => void;
}) {
  const cards: Array<{
    key: string;
    en: string;
    hi: string;
    tone: string;
    onClick: () => void;
  }> = [
    { key: 'totalProducts', en: 'Total Products', hi: 'कुल उत्पाद', tone: 'border-blue-200 bg-blue-50/40', onClick: () => onCardClick({}) },
    { key: 'activeProducts', en: 'Active Products', hi: 'सक्रिय उत्पाद', tone: 'border-emerald-200 bg-emerald-50/40', onClick: () => onCardClick({ status: 'active' }) },
    { key: 'inactiveProducts', en: 'Inactive Products', hi: 'निष्क्रिय उत्पाद', tone: 'border-slate-200 bg-slate-50', onClick: () => onNavigate('inactive_products') },
    { key: 'pendingApprovalProducts', en: 'Pending Approval', hi: 'लंबित स्वीकृति', tone: 'border-amber-200 bg-amber-50/40', onClick: () => onNavigate('pending_product_approvals') },
    { key: 'rejectedProducts', en: 'Rejected Products', hi: 'अस्वीकृत उत्पाद', tone: 'border-rose-200 bg-rose-50/40', onClick: () => onCardClick({ approvalStatus: 'rejected' }) },
    { key: 'outOfStockProducts', en: 'Out-of-Stock', hi: 'स्टॉक समाप्त', tone: 'border-rose-200 bg-rose-50/40', onClick: () => onCardClick({ stockStatus: 'out_of_stock' }) },
    { key: 'lowStockProducts', en: 'Low-Stock Alerts', hi: 'कम स्टॉक उत्पाद', tone: 'border-amber-200 bg-amber-50/40', onClick: () => onCardClick({ stockStatus: 'low_stock' }) },
    { key: 'productsWithDiscounts', en: 'With Discounts', hi: 'छूट वाले उत्पाद', tone: 'border-violet-200 bg-violet-50/40', onClick: () => onCardClick({ hasDiscount: true }) },
    { key: 'productsWithVariants', en: 'With Variants', hi: 'वेरिएंट वाले उत्पाद', tone: 'border-sky-200 bg-sky-50/40', onClick: () => onCardClick({ hasVariants: true }) },
    { key: 'recentlyAddedProducts', en: 'Added Last 7D', hi: 'हालिया जोड़े गए', tone: 'border-teal-200 bg-teal-50/40', onClick: () => onCardClick({ recentOnly: true }) },
  ];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {cards.map((c) => (
          <Card
            key={c.key}
            onClick={c.onClick}
            className={`p-4 cursor-pointer hover:shadow-md transition-all border ${c.tone}`}
          >
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
              <span>{isHindi ? c.hi : c.en}</span>
              <span className="text-blue-600">→</span>
            </div>
            <div className="text-2xl font-black text-slate-900 mt-1.5">
              {isLoading ? '—' : stats[c.key] ?? 0}
            </div>
          </Card>
        ))}
      </div>

      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'त्वरित कैटलॉग कार्य' : 'Quick Catalogue Workflows'}
          </h3>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <Button variant="outline" onClick={() => onNavigate('browse_master_products')}>
              <Search className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
              {isHindi ? 'मास्टर कैटलॉग ब्राउज़ करें' : 'Browse Admin Master Products'}
            </Button>
            <Button variant="outline" onClick={() => onNavigate('selling_price_mgmt')}>
              <Tag className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
              {isHindi ? 'बिक्री मूल्य व इतिहास' : 'Update Selling Prices'}
            </Button>
            <Button variant="outline" onClick={() => onNavigate('product_discounts')}>
              <Percent className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
              {isHindi ? 'स्टोर ऑफर और छूट' : 'Configure Store Discounts'}
            </Button>
            <Button variant="outline" onClick={() => onNavigate('product_availability')}>
              <Power className="w-3.5 h-3.5 mr-1.5 text-blue-600" />
              {isHindi ? 'ऑर्डर उपलब्धता बदलें' : 'Toggle Product Availability'}
            </Button>
          </div>
        </Card>

        <Card className="p-5 space-y-2.5 bg-slate-50/70">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Lock className="w-4 h-4 text-slate-600" />
            {isHindi ? 'सक्रिय एडमिन कैटलॉग नीतियाँ' : 'Active Admin Catalogue Governance Rules'}
          </h3>
          <div className="grid sm:grid-cols-3 gap-2.5">
            <div className="p-3 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">{isHindi ? 'कस्टम स्टोर छवियाँ' : 'Retailer Custom Images'}</div>
              <div className="font-black text-slate-900 mt-0.5">
                {policy.allowSellerCustomImages !== false ? (isHindi ? 'अनुमत ✓' : 'Permitted ✓') : isHindi ? 'मास्टर लॉक' : 'Locked to Master'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">{isHindi ? 'MRP संपादन' : 'Retailer MRP Override'}</div>
              <div className="font-black text-slate-900 mt-0.5">
                {policy.allowRetailerMrpOverride !== false ? (isHindi ? 'अनुमत ✓' : 'Permitted ✓') : isHindi ? 'मास्टर MRP लॉक' : 'Locked to Master'}
              </div>
            </div>
            <div className="p-3 rounded-xl bg-white border border-slate-200">
              <div className="text-slate-500">{isHindi ? 'लिस्टिंग स्वीकृति' : 'New Listing Approval'}</div>
              <div className="font-black text-slate-900 mt-0.5">
                {policy.requireApprovalForNewRetailerListing ? (isHindi ? 'एडमिन समीक्षा' : 'Admin Review') : isHindi ? 'तुरंत सक्रिय' : 'Auto-Live (Master)'}
              </div>
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}

/* 2. Browse Admin Master Catalogue */
function BrowseMasterProductsSection({
  facets,
  canManage,
  isHindi,
  onSelectAdd,
}: {
  facets: { categories: Array<{ _id: string; name: string; parentCategoryId?: string }>; brands: string[] };
  canManage: boolean;
  isHindi: boolean;
  onSelectAdd: (mp: Record<string, any>) => void;
}) {
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [subcategoryId, setSubcategoryId] = useState('');
  const [brand, setBrand] = useState('');
  const [hasVariants, setHasVariants] = useState('');
  const [sort, setSort] = useState('newest');
  const [page, setPage] = useState(1);
  const [previewMp, setPreviewMp] = useState<Record<string, any> | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading } = useQuery({
    queryKey: ['retailer-catalogue-master', search, categoryId, subcategoryId, brand, hasVariants, sort, page],
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '18', sort });
      if (search) sp.set('search', search);
      if (categoryId) sp.set('categoryId', categoryId);
      if (subcategoryId) sp.set('subcategoryId', subcategoryId);
      if (brand) sp.set('brand', brand);
      if (hasVariants) sp.set('hasVariants', hasVariants);
      return (await api.get(`/retailer/catalogue/master-products?${sp.toString()}`)).data.data;
    },
  });

  const items: Array<Record<string, any>> = data?.items || [];
  const masterBrands: string[] = data?.facets?.brands || facets.brands || [];
  const masterCats: Array<{ _id: string; name: string; parentCategoryId?: string }> =
    data?.facets?.categories || facets.categories || [];
  const rootCats = masterCats.filter((c) => !c.parentCategoryId);
  const subCats = masterCats.filter((c) => c.parentCategoryId && (!categoryId || c.parentCategoryId === categoryId));
  const pagination = data?.pagination || { page: 1, pages: 1, total: 0 };

  return (
    <div className="space-y-4 text-xs">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'एडमिन नियंत्रित मास्टर उत्पाद कैटलॉग' : 'Admin Master Product Catalogue'} ({pagination.total})
          </h3>
        </div>
        <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isHindi ? 'नाम, SKU, बारकोड, ब्रांड खोजें...' : 'Search name, SKU, barcode, brand...'}
              className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
          <select value={categoryId} onChange={(e) => { setCategoryId(e.target.value); setSubcategoryId(''); setPage(1); }} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
            {rootCats.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select value={subcategoryId} onChange={(e) => { setSubcategoryId(e.target.value); setPage(1); }} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'सभी उप-श्रेणियाँ' : 'All Subcategories'}</option>
            {subCats.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select value={brand} onChange={(e) => { setBrand(e.target.value); setPage(1); }} className="px-3 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
            {masterBrands.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
          <div className="flex gap-2">
            <select value={hasVariants} onChange={(e) => { setHasVariants(e.target.value); setPage(1); }} className="flex-1 px-2 py-2 border border-slate-300 rounded-xl bg-white">
              <option value="">{isHindi ? 'वेरिएंट: सभी' : 'Variants: All'}</option>
              <option value="true">{isHindi ? 'वेरिएंट सहित' : 'Has Variants'}</option>
              <option value="false">{isHindi ? 'एकल पैक' : 'Single Unit'}</option>
            </select>
            <select value={sort} onChange={(e) => setSort(e.target.value)} className="px-2 py-2 border border-slate-300 rounded-xl bg-white">
              <option value="newest">{isHindi ? 'नवीनतम' : 'Newest'}</option>
              <option value="name">{isHindi ? 'नाम' : 'Name'}</option>
              <option value="price_asc">{isHindi ? 'MRP कम-ज्यादा' : 'MRP Low-High'}</option>
              <option value="price_desc">{isHindi ? 'MRP ज्यादा-कम' : 'MRP High-Low'}</option>
            </select>
          </div>
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-slate-400">{isHindi ? 'मास्टर कैटलॉग लोड हो रहा है...' : 'Loading Master Catalogue...'}</Card>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-slate-400">{isHindi ? 'कोई स्वीकृत मास्टर उत्पाद नहीं मिला।' : 'No approved Master Products match your filters.'}</Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {items.map((mp) => (
            <Card key={mp._id} className="p-4 flex flex-col justify-between gap-3 hover:border-blue-300 transition-all">
              <div className="space-y-2">
                <div className="flex items-start gap-3">
                  {mp.images?.[0] ? (
                    <img src={mp.images[0]} alt={mp.name} className="w-16 h-16 rounded-xl object-cover border border-slate-200 shrink-0" />
                  ) : (
                    <div className="w-16 h-16 rounded-xl bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                      <Package className="w-6 h-6" />
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1">
                      <Badge tone={mp.alreadyListed ? 'green' : 'blue'}>
                        {mp.alreadyListed ? (isHindi ? 'स्टोर में जोड़ा गया' : 'Listed in Store') : mp.approvalStatus || 'approved'}
                      </Badge>
                      <span className="text-[10px] font-mono text-slate-400">{mp.sku}</span>
                    </div>
                    <h4 className="font-black text-slate-900 mt-1 line-clamp-2">{mp.name}</h4>
                    <p className="text-[11px] text-slate-500">
                      {mp.brand} • {mp.categoryId?.name || 'Grocery'} {mp.subcategoryId?.name ? `› ${mp.subcategoryId.name}` : ''}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-1.5 p-2 rounded-xl bg-slate-50 text-[11px]">
                  <div>
                    <div className="text-slate-400">MRP</div>
                    <div className="font-black text-slate-900">{formatINR(mp.suggestedMrpPaise)}</div>
                  </div>
                  <div>
                    <div className="text-slate-400">{isHindi ? 'इकाई' : 'Unit'}</div>
                    <div className="font-bold text-slate-800">{mp.packSize} ({mp.unit})</div>
                  </div>
                  <div>
                    <div className="text-slate-400">{isHindi ? 'वेरिएंट्स' : 'Variants'}</div>
                    <div className="font-bold text-slate-800">{(mp.variants || []).length}</div>
                  </div>
                </div>
                {mp.barcode && <div className="text-[10px] text-slate-400 font-mono">Barcode: {mp.barcode}</div>}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <Button size="sm" variant="outline" onClick={() => setPreviewMp(mp)}>
                  <Eye className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'विवरण' : 'Preview'}
                </Button>
                {canManage && (
                  <Button
                    size="sm"
                    disabled={Boolean(mp.alreadyListed)}
                    onClick={() => onSelectAdd(mp)}
                  >
                    {mp.alreadyListed ? (
                      <>
                        <PackageCheck className="w-3.5 h-3.5 mr-1" />
                        {isHindi ? 'सूचीबद्ध' : 'Already Added'}
                      </>
                    ) : (
                      <>
                        <Plus className="w-3.5 h-3.5 mr-1" />
                        {isHindi ? 'मेरे स्टोर में जोड़ें' : 'Add to My Store'}
                      </>
                    )}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {pagination.pages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-slate-500">
            Page {pagination.page} / {pagination.pages} ({pagination.total} items)
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
            <Button size="sm" variant="outline" disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}

      {previewMp && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex items-center justify-center p-4">
          <Card className="p-5 max-w-xl w-full max-h-[85vh] overflow-y-auto space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h4 className="text-base font-black text-slate-900">{previewMp.name}</h4>
                <p className="text-xs text-slate-500">{previewMp.brand} • SKU {previewMp.sku} {previewMp.barcode ? `• ${previewMp.barcode}` : ''}</p>
              </div>
              <button type="button" onClick={() => setPreviewMp(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            {previewMp.description && <p className="text-xs text-slate-700">{previewMp.description}</p>}
            {Array.isArray(previewMp.variants) && previewMp.variants.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-bold text-slate-800">{isHindi ? 'मास्टर वेरिएंट्स:' : 'Master Variants:'}</div>
                {previewMp.variants.map((v: Record<string, any>, idx: number) => (
                  <div key={idx} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                    <span>{v.label} ({v.packSize} • {v.unit})</span>
                    <strong>{formatINR(v.suggestedMrpPaise || previewMp.suggestedMrpPaise)}</strong>
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="outline" onClick={() => setPreviewMp(null)}>{isHindi ? 'बंद करें' : 'Close'}</Button>
              {canManage && !previewMp.alreadyListed && (
                <Button size="sm" onClick={() => { const mp = previewMp; setPreviewMp(null); onSelectAdd(mp); }}>
                  {isHindi ? 'मेरे स्टोर में जोड़ें' : 'Add to My Store'}
                </Button>
              )}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/* 3. My Store Products (Grid/Table + Bulk Operations + CSV Export & Import) */
function MyStoreProductsSection({
  filterState,
  onFilterChange,
  facets,
  perms,
  isHindi,
  onOpenDetail,
  onEditFullListing,
  onJumpToManage,
  onAddNew,
  onNotifySuccess,
  onNotifyError,
}: {
  filterState: ProductFilterState;
  onFilterChange: React.Dispatch<React.SetStateAction<ProductFilterState>>;
  facets: { categories: Array<{ _id: string; name: string }>; brands: string[] };
  perms: { canManageCatalogue: boolean; canManagePricing: boolean; canManagePromos: boolean };
  isHindi: boolean;
  onOpenDetail: (id: string) => void;
  onEditFullListing: (id: string) => void;
  onJumpToManage: (id: string, tab: CatalogueSubTab) => void;
  onAddNew: () => void;
  onNotifySuccess: (msg: string) => Promise<void>;
  onNotifyError: (msg: string) => void;
}) {
  const [searchInput, setSearchInput] = useState(filterState.search);
  const [viewMode, setViewMode] = useState<'table' | 'grid'>('table');
  const [page, setPage] = useState(1);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkOp, setBulkOp] = useState('activate');
  const [bulkValue, setBulkValue] = useState('5');
  const [bulkOpen, setBulkOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importCsvText, setImportCsvText] = useState('sku,sellingPriceRupees,isActive,isAvailableForOrder');
  const [importResult, setImportResult] = useState<{ updatedCount: number; errors: Array<{ row: number; sku: string; reason: string }> } | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      onFilterChange((p) => ({ ...p, search: searchInput.trim() }));
      setPage(1);
    }, 280);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading } = useQuery({
    queryKey: ['retailer-catalogue-my-products', filterState, page],
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const sp = new URLSearchParams({ page: String(page), limit: '20', sort: filterState.sort });
      if (filterState.search) sp.set('search', filterState.search);
      if (filterState.categoryId) sp.set('categoryId', filterState.categoryId);
      if (filterState.brand) sp.set('brand', filterState.brand);
      if (filterState.status) sp.set('status', filterState.status);
      if (filterState.stockStatus) sp.set('stockStatus', filterState.stockStatus);
      if (filterState.approvalStatus) sp.set('approvalStatus', filterState.approvalStatus);
      if (filterState.hasDiscount) sp.set('hasDiscount', 'true');
      if (filterState.hasVariants) sp.set('hasVariants', 'true');
      if (filterState.recentOnly) sp.set('recentOnly', 'true');
      return (await api.get(`/retailer/catalogue/my-products?${sp.toString()}`)).data.data;
    },
  });

  const items: Array<Record<string, any>> = data?.items || [];
  const pagination = data?.pagination || { page: 1, pages: 1, total: 0 };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleExportCsv = async () => {
    try {
      const res = await api.get('/retailer/catalogue/my-products?format=csv', { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `store-catalogue-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleBulkRun = async () => {
    if (!selectedIds.length) return;
    try {
      const res = await api.post('/retailer/catalogue/my-products/bulk-update', {
        productIds: selectedIds,
        operation: bulkOp,
        value: ['adjust_price_pct', 'set_discount_pct'].includes(bulkOp) ? Number(bulkValue) : undefined,
      });
      setSelectedIds([]);
      setBulkOpen(false);
      await onNotifySuccess(res.data?.message || 'Bulk update applied');
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  return (
    <div className="space-y-4 text-xs">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'मेरे स्टोर के उत्पाद' : 'My Store Products'} ({pagination.total})
            </h3>
            <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
              <button type="button" onClick={() => setViewMode('table')} className={`p-1.5 ${viewMode === 'table' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600'}`}><List className="w-3.5 h-3.5" /></button>
              <button type="button" onClick={() => setViewMode('grid')} className={`p-1.5 ${viewMode === 'grid' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600'}`}><LayoutGrid className="w-3.5 h-3.5" /></button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => void handleExportCsv()}>
              <Download className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'CSV निर्यात' : 'Export CSV'}
            </Button>
            {perms.canManagePricing && (
              <Button size="sm" variant="outline" onClick={() => { setImportResult(null); setImportOpen(true); }}>
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'CSV मूल्य आयात' : 'Bulk CSV Import'}
              </Button>
            )}
            {perms.canManageCatalogue && (
              <Button size="sm" onClick={onAddNew}>
                <Plus className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'उत्पाद जोड़ें' : 'Add Product'}
              </Button>
            )}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-2">
          <div className="relative lg:col-span-2">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={isHindi ? 'नाम, SKU, बारकोड, ब्रांड...' : 'Search name, SKU, barcode, brand...'}
              className="w-full pl-8 pr-3 py-2 border border-slate-300 rounded-xl bg-white"
            />
          </div>
          <select value={filterState.categoryId} onChange={(e) => onFilterChange((p) => ({ ...p, categoryId: e.target.value }))} className="px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
            {facets.categories.map((c) => <option key={c._id} value={c._id}>{c.name}</option>)}
          </select>
          <select value={filterState.status} onChange={(e) => onFilterChange((p) => ({ ...p, status: e.target.value }))} className="px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'स्थिति: सभी' : 'Status: All'}</option>
            <option value="active">{isHindi ? 'सक्रिय' : 'Active'}</option>
            <option value="inactive">{isHindi ? 'निष्क्रिय' : 'Inactive'}</option>
            <option value="unavailable">{isHindi ? 'अनुपलब्ध' : 'Paused/Unavailable'}</option>
          </select>
          <select value={filterState.stockStatus} onChange={(e) => onFilterChange((p) => ({ ...p, stockStatus: e.target.value }))} className="px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
            <option value="">{isHindi ? 'स्टॉक: सभी' : 'Stock: All'}</option>
            <option value="in_stock">{isHindi ? 'स्टॉक में' : 'In Stock'}</option>
            <option value="low_stock">{isHindi ? 'कम स्टॉक' : 'Low Stock'}</option>
            <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
          </select>
          <div className="flex gap-1.5">
            <select value={filterState.sort} onChange={(e) => onFilterChange((p) => ({ ...p, sort: e.target.value }))} className="flex-1 px-2.5 py-2 border border-slate-300 rounded-xl bg-white">
              <option value="newest">{isHindi ? 'नवीनतम' : 'Sort: Newest'}</option>
              <option value="name">{isHindi ? 'नाम A-Z' : 'Sort: Name'}</option>
              <option value="price_asc">{isHindi ? 'मूल्य ↑' : 'Price: Low-High'}</option>
              <option value="price_desc">{isHindi ? 'मूल्य ↓' : 'Price: High-Low'}</option>
              <option value="stock_desc">{isHindi ? 'स्टॉक ↓' : 'Stock: High-Low'}</option>
            </select>
            <Button size="sm" variant="outline" onClick={() => { setSearchInput(''); onFilterChange(DEFAULT_FILTER); }}>
              <Filter className="w-3.5 h-3.5" />
            </Button>
          </div>
        </div>

        {selectedIds.length > 0 && (perms.canManageCatalogue || perms.canManagePricing) && (
          <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-center justify-between gap-2">
            <span className="font-bold text-blue-950">
              {selectedIds.length} {isHindi ? 'उत्पाद चयनित' : 'products selected'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select value={bulkOp} onChange={(e) => setBulkOp(e.target.value)} className="px-2.5 py-1.5 border border-blue-300 rounded-lg bg-white">
                <option value="activate">{isHindi ? 'सक्रिय करें' : 'Activate'}</option>
                <option value="deactivate">{isHindi ? 'निष्क्रिय करें' : 'Deactivate'}</option>
                <option value="mark_available">{isHindi ? 'ऑर्डर उपलब्ध' : 'Mark Available'}</option>
                <option value="mark_unavailable">{isHindi ? 'ऑर्डर रोकें' : 'Mark Unavailable'}</option>
                <option value="adjust_price_pct">{isHindi ? 'मूल्य समायोजन (%)' : 'Adjust Selling Price (%)'}</option>
                <option value="set_discount_pct">{isHindi ? 'स्टोर छूट (%)' : 'Apply Discount (%)'}</option>
                <option value="clear_discount">{isHindi ? 'छूट हटाएँ' : 'Clear Discount'}</option>
              </select>
              {['adjust_price_pct', 'set_discount_pct'].includes(bulkOp) && (
                <input type="number" value={bulkValue} onChange={(e) => setBulkValue(e.target.value)} className="w-20 px-2 py-1.5 border rounded-lg bg-white" />
              )}
              <Button size="sm" onClick={() => setBulkOpen(true)}>{isHindi ? 'पूर्वावलोकन एवं लागू करें' : 'Preview & Apply'}</Button>
            </div>
          </div>
        )}
      </Card>

      {isLoading ? (
        <Card className="p-8 text-center text-slate-400">{isHindi ? 'उत्पाद लोड हो रहे हैं...' : 'Loading store catalogue...'}</Card>
      ) : items.length === 0 ? (
        <Card className="p-8 text-center text-slate-400">{isHindi ? 'कोई उत्पाद नहीं मिला।' : 'No store products match your filters.'}</Card>
      ) : viewMode === 'table' ? (
        <Card className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] font-bold text-slate-600">
                <th className="p-3 w-8">
                  <input
                    type="checkbox"
                    checked={items.length > 0 && items.every((i) => selectedIds.includes(i._id))}
                    onChange={(e) => setSelectedIds(e.target.checked ? items.map((i) => i._id) : [])}
                  />
                </th>
                <th className="p-3">{isHindi ? 'उत्पाद' : 'Product'}</th>
                <th className="p-3">MRP / {isHindi ? 'बिक्री' : 'Selling'}</th>
                <th className="p-3">{isHindi ? 'प्रभावी मूल्य' : 'Effective'}</th>
                <th className="p-3">{isHindi ? 'स्टॉक' : 'Stock'}</th>
                <th className="p-3">{isHindi ? 'स्थिति' : 'State'}</th>
                <th className="p-3 text-right">{isHindi ? 'कार्रवाई' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <tr key={p._id} className="border-b border-slate-100 hover:bg-sky-50/40">
                  <td className="p-3">
                    <input type="checkbox" checked={selectedIds.includes(p._id)} onChange={() => toggleSelect(p._id)} />
                  </td>
                  <td className="p-3">
                    <div className="flex items-center gap-2.5">
                      {p.images?.[0] ? (
                        <img src={p.images[0]} alt={p.name} className="w-10 h-10 rounded-lg object-cover border shrink-0" />
                      ) : (
                        <div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><Package className="w-4 h-4 text-slate-400" /></div>
                      )}
                      <div>
                        <button type="button" onClick={() => onOpenDetail(p._id)} className="font-bold text-slate-900 hover:text-blue-700 text-left">
                          {p.name}
                        </button>
                        <div className="text-[10px] text-slate-500">
                          {p.sku} • {p.brand} • {p.packSize} ({p.unit}) • {(p.variants || []).length} vars
                        </div>
                      </div>
                    </div>
                  </td>
                  <td className="p-3">
                    <div className="text-slate-400 line-through">{formatINR(p.mrpPaise)}</div>
                    <div className="font-bold text-slate-900">{formatINR(p.sellingPricePaise)}</div>
                  </td>
                  <td className="p-3">
                    <div className="font-black text-blue-700">{formatINR(p.effectivePricing?.effectivePricePaise || p.sellingPricePaise)}</div>
                    {p.effectivePricing?.discountActive && (
                      <Badge tone="green">{p.effectivePricing.appliedDiscountName}</Badge>
                    )}
                  </td>
                  <td className="p-3 font-bold">
                    {p.inventory?.availableStock ?? 0}
                  </td>
                  <td className="p-3">
                    <Badge tone={statusTone(p.displayState)}>{String(p.displayState).replace(/_/g, ' ')}</Badge>
                  </td>
                  <td className="p-3 text-right">
                    <div className="inline-flex gap-1">
                      <Button size="sm" variant="outline" onClick={() => onOpenDetail(p._id)} title="View Detail"><Eye className="w-3.5 h-3.5" /></Button>
                      {perms.canManageCatalogue && (
                        <Button size="sm" variant="outline" onClick={() => onEditFullListing(p._id)} title={isHindi ? 'पूर्ण विवरण संपादित करें' : 'Edit Full Listing'}>
                          <Edit3 className="w-3.5 h-3.5" />
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => onJumpToManage(p._id, 'selling_price_mgmt')} title="Price"><Tag className="w-3.5 h-3.5" /></Button>
                      <Button size="sm" variant="outline" onClick={() => onJumpToManage(p._id, 'product_variants')} title="Variants"><Layers className="w-3.5 h-3.5" /></Button>
                      <Button size="sm" variant="outline" onClick={() => onJumpToManage(p._id, 'product_discounts')} title="Discount"><Percent className="w-3.5 h-3.5" /></Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {items.map((p) => (
            <Card key={p._id} className="p-4 space-y-2.5 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <input type="checkbox" checked={selectedIds.includes(p._id)} onChange={() => toggleSelect(p._id)} />
                  <Badge tone={statusTone(p.displayState)}>{String(p.displayState).replace(/_/g, ' ')}</Badge>
                </div>
                {p.images?.[0] && <img src={p.images[0]} alt={p.name} className="w-full h-28 object-cover rounded-xl" />}
                <h4 className="font-black text-slate-900 line-clamp-2">{p.name}</h4>
                <div className="text-[11px] text-slate-500">{p.sku} • {p.packSize} • Stock {p.inventory?.availableStock ?? 0}</div>
                <div className="flex items-baseline gap-2">
                  <strong className="text-base text-blue-700">{formatINR(p.effectivePricing?.effectivePricePaise || p.sellingPricePaise)}</strong>
                  <span className="text-slate-400 line-through">{formatINR(p.mrpPaise)}</span>
                </div>
              </div>
              <div className="flex gap-1.5 pt-2 border-t border-slate-100">
                <Button size="sm" variant="outline" className="flex-1" onClick={() => onOpenDetail(p._id)}>{isHindi ? 'विवरण' : 'Detail'}</Button>
                {perms.canManageCatalogue && (
                  <Button size="sm" variant="outline" className="flex-1" onClick={() => onEditFullListing(p._id)}>
                    {isHindi ? 'संपादित' : 'Edit'}
                  </Button>
                )}
                <Button size="sm" className="flex-1" onClick={() => onJumpToManage(p._id, 'selling_price_mgmt')}>{isHindi ? 'मूल्य' : 'Price'}</Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {pagination.pages > 1 && (
        <div className="flex items-center justify-between">
          <span className="text-slate-500">Page {pagination.page} / {pagination.pages}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
            <Button size="sm" variant="outline" disabled={page >= pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
          </div>
        </div>
      )}

      {bulkOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="p-5 max-w-md w-full space-y-3">
            <h4 className="text-sm font-black text-slate-900">{isHindi ? 'बल्क अपडेट पुष्टि' : 'Confirm Bulk Update'}</h4>
            <p className="text-slate-600">
              {selectedIds.length} products selected for <strong>{bulkOp.replace(/_/g, ' ')}</strong>
              {['adjust_price_pct', 'set_discount_pct'].includes(bulkOp) ? ` (${bulkValue}%)` : ''}.
            </p>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setBulkOpen(false)}>{isHindi ? 'रद्द करें' : 'Cancel'}</Button>
              <Button size="sm" onClick={() => void handleBulkRun()}>{isHindi ? 'पुष्टि करें' : 'Apply Changes'}</Button>
            </div>
          </Card>
        </div>
      )}

      {importOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="p-5 max-w-lg w-full space-y-3">
            <div className="flex justify-between items-center">
              <h4 className="text-sm font-black text-slate-900">{isHindi ? 'बल्क CSV मूल्य आयात' : 'Bulk Catalogue Price Import'}</h4>
              <button type="button" onClick={() => setImportOpen(false)}><X className="w-4 h-4" /></button>
            </div>
            <p className="text-slate-500">Format: <code>sku,sellingPriceRupees,isActive,isAvailableForOrder</code></p>
            <textarea rows={6} value={importCsvText} onChange={(e) => setImportCsvText(e.target.value)} className="w-full p-2.5 border rounded-xl font-mono text-[11px]" />
            {importResult && (
              <div className="p-2.5 rounded-xl bg-slate-50 border text-[11px]">
                <strong>Updated: {importResult.updatedCount}</strong> • Errors: {importResult.errors.length}
                {importResult.errors.slice(0, 5).map((e, i) => (
                  <div key={i} className="text-rose-600">Row {e.row} ({e.sku}): {e.reason}</div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setImportOpen(false)}>{isHindi ? 'बंद करें' : 'Close'}</Button>
              <Button
                size="sm"
                onClick={async () => {
                  const lines = importCsvText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
                  const dataLines = lines[0]?.toLowerCase().startsWith('sku,') ? lines.slice(1) : lines;
                  const rows = dataLines.map((ln) => {
                    const [sku, priceR, act, avail] = ln.split(',').map((x) => x?.trim());
                    return {
                      sku,
                      sellingPricePaise: toPaiseInput(Number(priceR || 0)),
                      ...(act !== undefined ? { isActive: act !== 'false' } : {}),
                      ...(avail !== undefined ? { isAvailableForOrder: avail !== 'false' } : {}),
                    };
                  });
                  try {
                    const res = await api.post('/retailer/catalogue/my-products/bulk-import', { rows });
                    setImportResult(res.data.data);
                    await onNotifySuccess(res.data.message);
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                {isHindi ? 'आयात चलाएँ' : 'Run Validated Import'}
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}

/* 4. Add / Edit Product (Amazon-Style 13-Step Studio for Master Adoption, Edit, or Missing Product Request) */
function AddNewProductSection({
  preselectedMaster,
  editingProductId,
  policy,
  facets,
  canManage,
  isHindi,
  onBrowseMaster,
  onSaved,
  onCancelEdit,
  onError,
}: {
  preselectedMaster: Record<string, any> | null;
  editingProductId?: string | null;
  policy: Record<string, any>;
  facets: { categories: Array<{ _id: string; name: string }> };
  canManage: boolean;
  isHindi: boolean;
  onBrowseMaster: () => void;
  onSaved: (msg: string) => Promise<void>;
  onCancelEdit?: () => void;
  onError: (msg: string) => void;
}) {
  const [mode, setMode] = useState<'adopt' | 'request'>(preselectedMaster ? 'adopt' : 'request');
  const [masterSearch, setMasterSearch] = useState('');
  const [chosenMaster, setChosenMaster] = useState<Record<string, any> | null>(preselectedMaster);

  useEffect(() => {
    if (preselectedMaster) {
      setMode('adopt');
      setChosenMaster(preselectedMaster);
    } else {
      setChosenMaster(null);
    }
  }, [preselectedMaster]);

  const { data: metadataRes } = useQuery({
    queryKey: ['retailer-catalogue-form-metadata'],
    queryFn: async () => (await api.get('/retailer/catalogue/form-metadata')).data.data as ProductFormMetadata,
  });

  const metadata: ProductFormMetadata = useMemo(
    () =>
      metadataRes || {
        categories: facets.categories || [],
        subcategories: [],
        brands: [],
        units: [],
        packagingTypes: [],
        attributes: [],
        gstCategories: [{ code: 'GST_5', label: 'GST 5%', ratePct: 5, gstBps: 500 }],
        catalogueSettings: policy,
      },
    [metadataRes, facets.categories, policy]
  );

  const { data: editingDetailRes, isLoading: loadingEditDetail } = useQuery({
    queryKey: ['retailer-catalogue-edit-detail', editingProductId],
    queryFn: async () => (await api.get(`/retailer/catalogue/my-products/${editingProductId}`)).data.data,
    enabled: Boolean(editingProductId),
  });

  const { data: masterSearchRes, isLoading: masterQuickLoading } = useQuery({
    queryKey: ['retailer-catalogue-master-quick', masterSearch],
    queryFn: async () =>
      (await api.get(`/retailer/catalogue/master-products?limit=24&search=${encodeURIComponent(masterSearch)}`)).data.data,
    enabled: !editingProductId && mode === 'adopt' && !chosenMaster,
  });

  const initialFormState = useMemo(() => {
    if (editingProductId && editingDetailRes?.product) {
      return mapProductRecordToFormState({
        ...editingDetailRes.product,
        inventory: editingDetailRes.inventory,
      });
    }
    if (mode === 'adopt' && chosenMaster) {
      const mMrp = Number(chosenMaster.suggestedMrpPaise || 0);
      const base = mapProductRecordToFormState({
        ...chosenMaster,
        masterProductId: chosenMaster._id,
        mrpPaise: mMrp,
        sellingPricePaise: Math.max(100, Math.round(mMrp * 0.95)),
      });
      return {
        ...base,
        masterProductId: String(chosenMaster._id),
        sku: chosenMaster.sku ? `${chosenMaster.sku}-ST` : base.sku,
      };
    }
    return {
      ...EMPTY_AMAZON_PRODUCT_FORM,
      categoryId: metadata.categories[0]?._id || '',
    };
  }, [editingProductId, editingDetailRes, mode, chosenMaster, metadata.categories]);

  const checkIdentity = async ({ title, sku, barcode }: { title: string; sku: string; barcode: string }) => {
    const qs = new URLSearchParams({
      ...(title ? { title } : {}),
      ...(sku ? { sku } : {}),
      ...(barcode ? { barcode } : {}),
      ...(editingProductId ? { excludeProductId: editingProductId } : {}),
    }).toString();
    const res = await api.get(`/retailer/catalogue/validate-identity?${qs}`);
    return res.data.data;
  };

  if (editingProductId && loadingEditDetail) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'उत्पाद विवरण लोड हो रहा है...' : 'Loading product listing details...'}
      </Card>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      {!editingProductId && (
        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={mode === 'request' ? 'primary' : 'outline'}
              onClick={() => {
                setMode('request');
                setChosenMaster(null);
              }}
            >
              <PackagePlus className="w-3.5 h-3.5 mr-1" />
              {isHindi ? '1. नया उत्पाद जोड़ें (13-चरणीय फॉर्म)' : '1. Add New Product (13-Step Form)'}
            </Button>
            <Button
              size="sm"
              variant={mode === 'adopt' ? 'primary' : 'outline'}
              onClick={() => setMode('adopt')}
            >
              {isHindi ? '2. एडमिन मास्टर उत्पाद से जोड़ें' : '2. Add from Approved Master Catalogue'}
            </Button>
          </div>
          <Button size="sm" variant="outline" onClick={onBrowseMaster}>
            {isHindi ? 'मास्टर कैटलॉग ब्राउज़ करें' : 'Browse Full Master Catalogue'}
          </Button>
        </Card>
      )}

      {!canManage && (
        <Card className="p-4 border-amber-300 bg-amber-50 text-amber-900 font-semibold">
          {isHindi
            ? 'आपके पास उत्पाद जोड़ने या संपादित करने की अनुमति नहीं है।'
            : 'Your role does not have products.manage permission to add or edit store products.'}
        </Card>
      )}

      {!editingProductId && mode === 'adopt' && !chosenMaster ? (
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap justify-between gap-2 items-center">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'मास्टर उत्पाद चुनें' : 'Select Approved Master Product'}
            </h3>
            <input
              value={masterSearch}
              onChange={(e) => setMasterSearch(e.target.value)}
              placeholder={isHindi ? 'नाम, SKU, ब्रांड खोजें...' : 'Search Master SKU, name, brand...'}
              className="px-3 py-1.5 border border-slate-300 rounded-xl w-64"
            />
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto">
            {masterQuickLoading ? (
              <div className="col-span-full py-6 text-center text-slate-500">
                {isHindi ? 'मास्टर उत्पाद लोड हो रहे हैं...' : 'Loading Admin Master Catalogue products...'}
              </div>
            ) : (masterSearchRes?.items || []).length === 0 ? (
              <div className="col-span-full p-5 rounded-xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2">
                <p className="font-bold text-slate-700">
                  {isHindi
                    ? 'कोई उपलब्ध मास्टर उत्पाद नहीं मिला — नया उत्पाद सीधे जोड़ें!'
                    : 'No matching Master Catalogue products found — you can create a new product directly!'}
                </p>
                <Button size="sm" onClick={() => setMode('request')}>
                  <PackagePlus className="w-3.5 h-3.5 mr-1" />
                  {isHindi ? 'नया उत्पाद जोड़ें (13-चरणीय फॉर्म खोलें)' : 'Open 13-Step Add Product Form'}
                </Button>
              </div>
            ) : (
              (masterSearchRes?.items || []).map((mp: Record<string, any>) => (
                <div key={mp._id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{mp.name}</div>
                    <div className="text-[11px] text-slate-500">
                      {mp.brand} • {mp.sku} • MRP {formatINR(mp.suggestedMrpPaise)}
                    </div>
                  </div>
                  <Button size="sm" disabled={Boolean(mp.alreadyListed)} onClick={() => setChosenMaster(mp)}>
                    {mp.alreadyListed ? (isHindi ? 'सूचीबद्ध' : 'Added') : isHindi ? 'चुनें' : 'Select'}
                  </Button>
                </div>
              ))
            )}
          </div>
        </Card>
      ) : (
        <div className="space-y-3">
          {!editingProductId && mode === 'adopt' && chosenMaster && (
            <Card className="p-3.5 bg-blue-50/60 border-blue-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <span className="text-[11px] font-bold text-blue-700">
                  {chosenMaster.brand} • Master SKU {chosenMaster.sku}
                </span>
                <div className="text-sm font-black text-slate-900">{chosenMaster.name}</div>
              </div>
              <Button type="button" size="sm" variant="outline" onClick={() => setChosenMaster(null)}>
                {isHindi ? 'दूसरा उत्पाद चुनें' : 'Change Master Product'}
              </Button>
            </Card>
          )}

          <AmazonStyleProductWizard
            key={editingProductId || (mode === 'adopt' ? chosenMaster?._id || 'adopt' : 'request')}
            role="shopkeeper"
            sellerName={isHindi ? 'आपका किराना स्टोर' : 'My Retail Store'}
            metadata={metadata}
            initialState={initialFormState}
            editingProductId={editingProductId || null}
            lockMasterIdentity={Boolean(!editingProductId && mode === 'adopt' && policy.allowRetailerMrpOverride === false)}
            onCheckIdentity={checkIdentity}
            onNotifyError={onError}
            onCancel={() => {
              if (editingProductId && onCancelEdit) {
                onCancelEdit();
              } else {
                setChosenMaster(null);
              }
            }}
            onSubmitForm={async (form, submitForApproval) => {
              if (!canManage) {
                onError(isHindi ? 'अनुमति अस्वीकृत' : 'Permission denied');
                return;
              }
              const payload = buildExpandedProductPayload(form, submitForApproval, 'shopkeeper');
              if (editingProductId) {
                const res = await api.put(`/retailer/catalogue/my-products/${editingProductId}`, payload);
                await onSaved(res.data?.message || (isHindi ? 'उत्पाद सफलतापूर्वक अपडेट किया गया' : 'Store product updated'));
                return;
              }
              if (mode === 'adopt' && chosenMaster) {
                const res = await api.post('/retailer/catalogue/my-products', {
                  ...payload,
                  masterProductId: chosenMaster._id,
                });
                await onSaved(res.data?.message || (isHindi ? 'उत्पाद स्टोर में जोड़ा गया' : 'Product added to store'));
                return;
              }
              if (!policy?.requireApprovalForNewRetailerListing) {
                const res = await api.post('/retailer/catalogue/direct-products', {
                  ...payload,
                  sku: payload.sku || `PRD-${Date.now().toString(36).toUpperCase()}`,
                  categoryId: payload.categoryId || metadata.categories[0]?._id,
                  submitForApproval,
                });
                await onSaved(
                  res.data?.message ||
                    (submitForApproval
                      ? isHindi
                        ? 'उत्पाद आपके स्टोरफ्रंट पर सफलतापूर्वक प्रकाशित हो गया!'
                        : 'Product published live to your storefront!'
                      : isHindi
                        ? 'उत्पाद ड्राफ्ट के रूप में सहेजा गया!'
                        : 'Product saved as draft!')
                );
                return;
              }
              const res = await api.post('/shopkeeper/product-requests', {
                name: payload.name,
                nameHi: payload.nameHi,
                brand: payload.brand,
                sku: payload.sku || `REQ-${Date.now().toString(36).toUpperCase()}`,
                barcode: payload.barcode,
                categoryId: payload.categoryId || metadata.categories[0]?._id,
                subcategoryId: payload.subcategoryId,
                unit: payload.unit,
                packSize: payload.packSize,
                suggestedMrpPaise: payload.mrpPaise,
                sellerPricePaise: payload.sellingPricePaise,
                wholesalePricePaise: payload.wholesalePricePaise,
                initialStock: payload.initialStock,
                lowStockThreshold: payload.lowStockThreshold,
                moq: payload.moq,
                maxOrderQty: payload.maxOrderQty,
                submitForApproval,
                description: payload.description,
                images: payload.images,
                variants: payload.variants,
                listingMetadata: payload,
              });
              await onSaved(
                res.data?.message ||
                  (submitForApproval
                    ? isHindi
                      ? 'उत्पाद जोड़ा गया और एडमिन स्वीकृति हेतु भेजा गया!'
                      : 'Product added & submitted for Admin approval!'
                    : isHindi
                    ? 'उत्पाद ड्राफ्ट के रूप में आपके स्टोर में सहेजा गया!'
                    : 'Product saved as draft in your store!')
              );
            }}
          />
        </div>
      )}
    </div>
  );
}

/* 5. Product Variants Management */
function ProductVariantsSection({
  products,
  selectedProductId,
  onSelectProduct,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  products: Array<Record<string, any>>;
  selectedProductId: string;
  onSelectProduct: (id: string) => void;
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const { data: detailData } = useQuery({
    queryKey: ['retailer-catalogue-detail', selectedProductId],
    queryFn: async () => (await api.get(`/retailer/catalogue/my-products/${selectedProductId}`)).data.data,
    enabled: Boolean(selectedProductId),
  });

  const prod = detailData?.product;
  const permittedUnits: string[] = detailData?.permittedUnits || ['pack', 'kg', 'g', 'l', 'ml', 'piece', 'box'];
  const [variants, setVariants] = useState<Array<Record<string, any>>>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (prod) {
      setVariants(
        (prod.variants || []).map((v: Record<string, any>) => ({
          variantId: v.variantId,
          masterVariantId: v.masterVariantId,
          label: v.label,
          sku: v.sku,
          unit: v.unit || prod.unit,
          packSize: v.packSize || prod.packSize,
          mrpRupees: String(Math.round((v.mrpPaise || prod.mrpPaise) / 100)),
          sellingRupees: String(Math.round((v.sellingPricePaise || prod.sellingPricePaise) / 100)),
          moq: String(v.moq || 1),
          status: v.status || 'active',
          isAvailableForOrder: v.isAvailableForOrder !== false,
        }))
      );
    }
  }, [prod?._id, prod?.updatedAt]);

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Layers className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उत्पाद वेरिएंट प्रबंधन' : 'Product Variants & Unit Packs'}
          </h3>
          <p className="text-slate-500">
            {isHindi ? 'केवल एडमिन द्वारा अनुमत इकाइयाँ चुनी जा सकती हैं।' : 'Configure pack sizes, permitted units, variant pricing & availability.'}
          </p>
        </div>
        <select value={selectedProductId} onChange={(e) => onSelectProduct(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-xl bg-white min-w-[240px]">
          {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>)}
        </select>
      </div>

      {!prod ? (
        <p className="text-slate-400 py-8 text-center">{isHindi ? 'कोई उत्पाद चुनें।' : 'Select a store product to manage variants.'}</p>
      ) : (
        <div className="space-y-3">
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  setVariants((prev) => [
                    ...prev,
                    {
                      label: `${prod.name.split(' ')[0]} Pack ${prev.length + 1}`,
                      sku: `${prod.sku}-V${prev.length + 1}`,
                      unit: permittedUnits[0] || prod.unit,
                      packSize: '1 Pack',
                      mrpRupees: String(Math.round(prod.mrpPaise / 100)),
                      sellingRupees: String(Math.round(prod.sellingPricePaise / 100)),
                      moq: '1',
                      status: 'active',
                      isAvailableForOrder: true,
                    },
                  ])
                }
              >
                <Plus className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'वेरिएंट जोड़ें' : 'Add Variant'}
              </Button>
              <Button
                size="sm"
                disabled={saving}
                onClick={async () => {
                  setSaving(true);
                  try {
                    await api.put(`/retailer/catalogue/my-products/${prod._id}/variants`, {
                      variants: variants.map((v) => ({
                        variantId: v.variantId,
                        masterVariantId: v.masterVariantId,
                        label: v.label,
                        sku: v.sku,
                        unit: v.unit,
                        packSize: v.packSize,
                        mrpPaise: toPaiseInput(Number(v.mrpRupees)),
                        sellingPricePaise: toPaiseInput(Number(v.sellingRupees)),
                        moq: Number(v.moq) || 1,
                        status: v.status,
                        isAvailableForOrder: v.isAvailableForOrder,
                      })),
                    });
                    await onSaved(isHindi ? 'वेरिएंट सहेजे गए!' : 'Variants saved!');
                  } catch (err) {
                    onError(getApiError(err));
                  } finally {
                    setSaving(false);
                  }
                }}
              >
                <Save className="w-3.5 h-3.5 mr-1" />
                {saving ? '...' : isHindi ? 'वेरिएंट सहेजें' : 'Save Variants'}
              </Button>
            </div>
          )}

          {!variants.length ? (
            <p className="text-slate-400 py-6 text-center">{isHindi ? 'इस उत्पाद के लिए कोई वेरिएंट नहीं है।' : 'No variants added yet. Add pack sizes like 500 g, 1 kg, 5 kg.'}</p>
          ) : (
            <div className="space-y-2">
              {variants.map((v, idx) => (
                <div key={idx} className="p-3 rounded-xl border border-slate-200 bg-white grid sm:grid-cols-8 gap-2 items-end">
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">Label</label>
                    <input value={v.label} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, label: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg" />
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">SKU</label>
                    <input value={v.sku} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, sku: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg font-mono" />
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">Unit</label>
                    <select value={v.unit} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, unit: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg bg-white">
                      {permittedUnits.map((u) => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">Pack Size</label>
                    <input value={v.packSize} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, packSize: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg" />
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">MRP (₹)</label>
                    <input type="number" value={v.mrpRupees} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, mrpRupees: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg" />
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">Selling (₹)</label>
                    <input type="number" value={v.sellingRupees} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, sellingRupees: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg font-bold" />
                  </div>
                  <div>
                    <label className="font-bold text-[10px] block mb-0.5">Status</label>
                    <select value={v.status} onChange={(e) => setVariants((p) => p.map((x, i) => i === idx ? { ...x, status: e.target.value } : x))} className="w-full px-2 py-1.5 border rounded-lg bg-white">
                      <option value="active">Active</option>
                      <option value="inactive">Inactive</option>
                    </select>
                  </div>
                  <div className="flex justify-end">
                    <Button size="sm" variant="outline" onClick={() => setVariants((p) => p.filter((_, i) => i !== idx))}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

/* 6. Selling Price Management */
function SellingPriceManagementSection({
  products,
  policy,
  canManagePricing,
  isHindi,
  onSaved,
  onError,
}: {
  products: Array<Record<string, any>>;
  policy: Record<string, any>;
  canManagePricing: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const [edits, setEdits] = useState<Record<string, { sell: string; mrp: string; reason: string }>>({});
  const [historyPid, setHistoryPid] = useState<string | null>(null);
  const { data: historyRows = [] } = useQuery<Array<Record<string, any>>>({
    queryKey: ['retailer-price-history', historyPid],
    queryFn: async () => (await api.get(`/retailer/catalogue/my-products/${historyPid}/price-history`)).data.data,
    enabled: Boolean(historyPid),
  });

  const getRow = (p: Record<string, any>) =>
    edits[p._id] || {
      sell: String((p.sellingPricePaise / 100).toFixed(2)),
      mrp: String((p.mrpPaise / 100).toFixed(2)),
      reason: '',
    };

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div>
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
          <Tag className="w-4 h-4 text-blue-600" />
          {isHindi ? 'स्वतंत्र खुदरा बिक्री मूल्य प्रबंधन' : 'Independent Store Selling Price Management'}
        </h3>
        <p className="text-slate-500">
          {isHindi
            ? 'हर मूल्य परिवर्तन MRP नीति के अनुसार सत्यापित होता है और मूल्य इतिहास में दर्ज होता है।'
            : 'Changes affect only your store listings without altering Master Catalogue MRP or wholesale purchase prices.'}
        </p>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="bg-slate-50 border-b text-[11px] font-bold text-slate-600">
              <th className="p-2.5">{isHindi ? 'उत्पाद / SKU' : 'Product / SKU'}</th>
              <th className="p-2.5">MRP (₹)</th>
              <th className="p-2.5">{isHindi ? 'बिक्री मूल्य (₹)' : 'Selling Price (₹)'}</th>
              <th className="p-2.5">{isHindi ? 'छूट / प्रभावी' : 'Discount / Effective'}</th>
              <th className="p-2.5">{isHindi ? 'कारण' : 'Reason'}</th>
              <th className="p-2.5 text-right">{isHindi ? 'सहेजें / इतिहास' : 'Save / History'}</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => {
              const row = getRow(p);
              return (
                <tr key={p._id} className="border-b border-slate-100">
                  <td className="p-2.5">
                    <div className="font-bold text-slate-900">{p.name}</div>
                    <div className="text-[10px] text-slate-500">{p.sku} • {p.packSize} ({p.unit})</div>
                  </td>
                  <td className="p-2.5">
                    <input
                      type="number"
                      step="0.01"
                      disabled={!canManagePricing || policy.allowRetailerMrpOverride === false}
                      value={row.mrp}
                      onChange={(e) => setEdits((prev) => ({ ...prev, [p._id]: { ...row, mrp: e.target.value } }))}
                      className="w-24 px-2 py-1.5 border rounded-lg bg-white"
                    />
                  </td>
                  <td className="p-2.5">
                    <input
                      type="number"
                      step="0.01"
                      disabled={!canManagePricing}
                      value={row.sell}
                      onChange={(e) => setEdits((prev) => ({ ...prev, [p._id]: { ...row, sell: e.target.value } }))}
                      className="w-24 px-2 py-1.5 border rounded-lg bg-white font-bold"
                    />
                  </td>
                  <td className="p-2.5">
                    <div className="font-black text-blue-700">{formatINR(p.effectivePricing?.effectivePricePaise || p.sellingPricePaise)}</div>
                    <div className="text-[10px] text-slate-500">
                      {p.effectivePricing?.discountActive ? p.effectivePricing.appliedDiscountName : `${p.effectivePricing?.discountPct || 0}% below MRP`}
                    </div>
                  </td>
                  <td className="p-2.5">
                    <input
                      disabled={!canManagePricing}
                      value={row.reason}
                      placeholder={isHindi ? 'कारण...' : 'Change reason...'}
                      onChange={(e) => setEdits((prev) => ({ ...prev, [p._id]: { ...row, reason: e.target.value } }))}
                      className="w-36 px-2 py-1.5 border rounded-lg bg-white"
                    />
                  </td>
                  <td className="p-2.5 text-right">
                    <div className="inline-flex gap-1.5">
                      {canManagePricing && (
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.put(`/retailer/catalogue/my-products/${p._id}/pricing`, {
                                sellingPricePaise: toPaiseInput(Number(row.sell)),
                                ...(policy.allowRetailerMrpOverride !== false ? { mrpPaise: toPaiseInput(Number(row.mrp)) } : {}),
                                reason: row.reason || undefined,
                              });
                              await onSaved(isHindi ? `${p.name} का मूल्य अपडेट हुआ` : `Updated price for ${p.name}`);
                            } catch (err) {
                              onError(getApiError(err));
                            }
                          }}
                        >
                          {isHindi ? 'सहेजें' : 'Save'}
                        </Button>
                      )}
                      <Button size="sm" variant="outline" onClick={() => setHistoryPid(p._id)}>
                        <History className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {historyPid && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="p-5 max-w-lg w-full space-y-3 max-h-[80vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h4 className="text-sm font-black text-slate-900">{isHindi ? 'मूल्य परिवर्तन इतिहास' : 'Selling Price Audit History'}</h4>
              <button type="button" onClick={() => setHistoryPid(null)}><X className="w-4 h-4" /></button>
            </div>
            {!historyRows.length ? (
              <p className="text-slate-400 py-6 text-center">{isHindi ? 'कोई इतिहास नहीं।' : 'No price changes recorded yet.'}</p>
            ) : (
              <div className="space-y-2">
                {historyRows.map((h, i) => (
                  <div key={i} className="p-2.5 rounded-xl bg-slate-50 border flex justify-between gap-2">
                    <div>
                      <div className="font-bold">
                        {formatINR(h.previousPricePaise)} → <span className="text-blue-700">{formatINR(h.newPricePaise)}</span>
                        {h.variantLabel ? ` (${h.variantLabel})` : ''}
                      </div>
                      <div className="text-[11px] text-slate-500">{h.changedByName || 'Retailer'} • {h.reason || 'Price update'}</div>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{formatDateIST(h.effectiveAt || h.createdAt)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}
    </Card>
  );
}

/* 7. Product Discounts Management */
function ProductDiscountsSection({
  products,
  selectedProductId,
  onSelectProduct,
  canManagePromos,
  isHindi,
  onSaved,
  onError,
}: {
  products: Array<Record<string, any>>;
  selectedProductId: string;
  onSelectProduct: (id: string) => void;
  canManagePromos: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const prod = products.find((p) => p._id === selectedProductId) || products[0];
  const sd = prod?.storeDiscount || {};
  const [variantId, setVariantId] = useState('');
  const [isActive, setIsActive] = useState(Boolean(sd.isActive));
  const [name, setName] = useState(sd.name || 'Store Special Offer');
  const [discountType, setDiscountType] = useState<'percentage' | 'fixed'>(sd.discountType || 'percentage');
  const [value, setValue] = useState(
    sd.discountType === 'fixed' ? String(Math.round((sd.value || 0) / 100)) : String(sd.value || 10)
  );
  const [minQty, setMinQty] = useState(String(sd.minPurchaseQty || 1));
  const [startsAt, setStartsAt] = useState(sd.startsAt ? String(sd.startsAt).slice(0, 10) : '');
  const [endsAt, setEndsAt] = useState(sd.endsAt ? String(sd.endsAt).slice(0, 10) : '');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!prod) return;
    const d = prod.storeDiscount || {};
    setVariantId('');
    setIsActive(Boolean(d.isActive));
    setName(d.name || 'Store Special Offer');
    setDiscountType(d.discountType || 'percentage');
    setValue(d.discountType === 'fixed' ? String(Math.round((d.value || 0) / 100)) : String(d.value || 10));
    setMinQty(String(d.minPurchaseQty || 1));
    setStartsAt(d.startsAt ? String(d.startsAt).slice(0, 10) : '');
    setEndsAt(d.endsAt ? String(d.endsAt).slice(0, 10) : '');
  }, [prod?._id, prod?.updatedAt]);

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Percent className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उत्पाद एवं वेरिएंट छूट प्रबंधन' : 'Store Product & Variant Discounts'}
          </h3>
          <p className="text-slate-500">
            {isHindi ? 'ग्राहक कार्ट और चेकआउट में बैकएंड द्वारा प्रभावी मूल्य सत्यापित होता है।' : 'Percentage, fixed, scheduled & variant-level discounts validated server-side at checkout.'}
          </p>
        </div>
        <select value={prod?._id || ''} onChange={(e) => onSelectProduct(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-xl bg-white min-w-[240px]">
          {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({formatINR(p.sellingPricePaise)})</option>)}
        </select>
      </div>

      {!prod ? (
        <p className="text-slate-400 py-8 text-center">{isHindi ? 'कोई उत्पाद उपलब्ध नहीं।' : 'No store products found.'}</p>
      ) : (
        <form
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setSaving(true);
            try {
              await api.put(`/retailer/catalogue/my-products/${prod._id}/discounts`, {
                isActive,
                name: name.trim(),
                discountType,
                value: discountType === 'fixed' ? toPaiseInput(Number(value)) : Number(value),
                variantId: variantId || undefined,
                minPurchaseQty: Number(minQty) || 1,
                startsAt: startsAt || undefined,
                endsAt: endsAt || undefined,
              });
              await onSaved(isHindi ? 'छूट नियम सहेजे गए!' : 'Store discount updated!');
            } catch (err) {
              onError(getApiError(err));
            } finally {
              setSaving(false);
            }
          }}
        >
          <div className="p-3 rounded-xl bg-slate-50 border flex flex-wrap gap-6">
            <div><span className="text-slate-500">MRP:</span> <strong>{formatINR(prod.mrpPaise)}</strong></div>
            <div><span className="text-slate-500">{isHindi ? 'बिक्री मूल्य' : 'Selling Price'}:</span> <strong>{formatINR(prod.sellingPricePaise)}</strong></div>
            <div><span className="text-slate-500">{isHindi ? 'वर्तमान प्रभावी मूल्य' : 'Live Effective Price'}:</span> <strong className="text-blue-700">{formatINR(prod.effectivePricing?.effectivePricePaise || prod.sellingPricePaise)}</strong></div>
          </div>

          <label className="flex items-center gap-2 font-bold cursor-pointer">
            <input type="checkbox" disabled={!canManagePromos} checked={isActive} onChange={(e) => setIsActive(e.target.checked)} />
            <span>{isHindi ? 'इस उत्पाद पर छूट सक्रिय करें' : 'Enable Store Discount on Product'}</span>
          </label>

          <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="sm:col-span-2">
              <label className="font-bold block mb-1">{isHindi ? 'छूट का नाम' : 'Offer Title'}</label>
              <input disabled={!canManagePromos} value={name} onChange={(e) => setName(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold block mb-1">{isHindi ? 'छूट प्रकार' : 'Discount Type'}</label>
              <select disabled={!canManagePromos} value={discountType} onChange={(e) => setDiscountType(e.target.value as 'percentage' | 'fixed')} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">{discountType === 'percentage' ? '% Value (1-90)' : '₹ Off'}</label>
              <input type="number" min="0" disabled={!canManagePromos} value={value} onChange={(e) => setValue(e.target.value)} className="w-full px-3 py-2 border rounded-xl font-bold" />
            </div>
            <div>
              <label className="font-bold block mb-1">{isHindi ? 'न्यूनतम मात्रा' : 'Min Qty'}</label>
              <input type="number" min="1" disabled={!canManagePromos} value={minQty} onChange={(e) => setMinQty(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            {Array.isArray(prod.variants) && prod.variants.length > 0 && (
              <div>
                <label className="font-bold block mb-1">{isHindi ? 'लक्ष्य वेरिएंट' : 'Scope'}</label>
                <select value={variantId} onChange={(e) => setVariantId(e.target.value)} className="w-full px-3 py-2 border rounded-xl bg-white">
                  <option value="">All / Product Level</option>
                  {prod.variants.map((v: Record<string, any>) => (
                    <option key={v.variantId} value={v.variantId}>{v.label}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="font-bold block mb-1">{isHindi ? 'प्रारंभ तिथि' : 'Start Date'}</label>
              <input type="date" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold block mb-1">{isHindi ? 'अंतिम तिथि' : 'End Date'}</label>
              <input type="date" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className="w-full px-3 py-2 border rounded-xl" />
            </div>
          </div>

          {canManagePromos && (
            <Button type="submit" disabled={saving}>
              <Save className="w-3.5 h-3.5 mr-1" />
              {saving ? '...' : isHindi ? 'छूट सहेजें' : 'Save Discount'}
            </Button>
          )}
        </form>
      )}
    </Card>
  );
}

/* 8. Product Availability Management (Separate from Inventory Stock) */
function ProductAvailabilitySection({
  products,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  products: Array<Record<string, any>>;
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  return (
    <Card className="p-5 space-y-4 text-xs">
      <div>
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
          <CheckCircle2 className="w-4 h-4 text-blue-600" />
          {isHindi ? 'उत्पाद सक्रियण एवं ऑर्डर उपलब्धता' : 'Product Activation vs. Online Order Availability'}
        </h3>
        <p className="text-slate-500">
          {isHindi
            ? 'स्टॉक मात्रा को बदले बिना उत्पाद को अस्थायी रूप से अनुपलब्ध या निष्क्रिय करें।'
            : 'Activation (isActive), Order Availability (Available/Paused), and Inventory Stock are managed separately.'}
        </p>
      </div>

      <div className="space-y-2">
        {products.map((p) => (
          <div key={p._id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-bold text-slate-900">
                <span>{p.name}</span>
                <Badge tone={statusTone(p.displayState)}>{String(p.displayState).replace(/_/g, ' ')}</Badge>
                {p.masterDeactivated && <Badge tone="red">Master Deactivated</Badge>}
              </div>
              <div className="text-[11px] text-slate-500 mt-0.5">
                {p.sku} • Inventory Stock: <strong>{p.inventory?.availableStock ?? 0}</strong> • Status: {p.isActive ? 'Active' : 'Inactive'} • Order Intake: {p.isAvailableForOrder !== false ? 'Available' : 'Paused'}
              </div>
            </div>
            {canManage && (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  disabled={Boolean(p.masterDeactivated && !p.isActive)}
                  onClick={async () => {
                    try {
                      await api.patch(`/retailer/catalogue/my-products/${p._id}/status`, { isActive: !p.isActive });
                      await onSaved(p.isActive ? `${p.name} deactivated` : `${p.name} activated`);
                    } catch (err) {
                      onError(getApiError(err));
                    }
                  }}
                >
                  {p.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : isHindi ? 'सक्रिय करें' : 'Activate'}
                </Button>
                <Button
                  size="sm"
                  variant={p.isAvailableForOrder === false ? 'primary' : 'outline'}
                  onClick={async () => {
                    try {
                      await api.patch(`/retailer/catalogue/my-products/${p._id}/availability`, {
                        isAvailableForOrder: p.isAvailableForOrder === false,
                        availabilityReason: p.isAvailableForOrder === false ? '' : 'Paused by retailer',
                      });
                      await onSaved(p.isAvailableForOrder === false ? `${p.name} available` : `${p.name} paused`);
                    } catch (err) {
                      onError(getApiError(err));
                    }
                  }}
                >
                  {p.isAvailableForOrder === false ? (isHindi ? 'ऑर्डर चालू करें' : 'Mark Available') : isHindi ? 'अस्थायी रोकें' : 'Mark Unavailable'}
                </Button>
              </div>
            )}
          </div>
        ))}
      </div>
    </Card>
  );
}

/* 9. Product Images Management */
function ProductImagesSection({
  products,
  selectedProductId,
  onSelectProduct,
  policy,
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  products: Array<Record<string, any>>;
  selectedProductId: string;
  onSelectProduct: (id: string) => void;
  policy: Record<string, any>;
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const prod = products.find((p) => p._id === selectedProductId) || products[0];
  const [uploading, setUploading] = useState(false);
  const retailerImages: Array<Record<string, any>> = prod?.retailerImages || [];
  const masterImages: string[] = prod?.masterImages || [];
  const allowed = policy.allowSellerCustomImages !== false;

  const moveImage = async (idx: number, dir: -1 | 1) => {
    const nextIdx = idx + dir;
    if (nextIdx < 0 || nextIdx >= retailerImages.length) return;
    const copy = [...retailerImages];
    const [m] = copy.splice(idx, 1);
    copy.splice(nextIdx, 0, m);
    try {
      await api.put(`/retailer/catalogue/my-products/${prod._id}/images/order`, {
        orderedIds: copy.map((c) => c.id),
      });
      await onSaved(isHindi ? 'छवि क्रम अपडेट हुआ' : 'Image order updated');
    } catch (err) {
      onError(getApiError(err));
    }
  };

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <ImageIcon className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उत्पाद छवि प्रबंधन (मास्टर बनाम स्टोर)' : 'Product Images (Admin Master vs Store Override)'}
          </h3>
          <p className="text-slate-500">
            {isHindi ? 'स्टोर की छवियाँ वैश्विक मास्टर छवियों को प्रभावित नहीं करतीं।' : 'JPG/JPEG/PNG/WEBP up to 5MB. Admin master images remain read-only.'}
          </p>
        </div>
        <select value={prod?._id || ''} onChange={(e) => onSelectProduct(e.target.value)} className="px-3 py-2 border border-slate-300 rounded-xl bg-white min-w-[240px]">
          {products.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>)}
        </select>
      </div>

      {!allowed && (
        <div className="p-3 rounded-xl border border-amber-300 bg-amber-50 text-amber-900 flex items-center gap-2 font-semibold">
          <Lock className="w-4 h-4" />
          <span>{isHindi ? 'एडमिन नीति द्वारा कस्टम उत्पाद छवियाँ प्रतिबंधित हैं।' : 'Admin catalogue policy restricts custom retailer images; Master Catalogue images are displayed.'}</span>
        </div>
      )}

      {prod && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
            <div className="font-black text-slate-900">{isHindi ? 'एडमिन मास्टर छवियाँ (केवल पठनीय)' : 'Admin Master Images (Read-Only Default)'}</div>
            {!masterImages.length ? (
              <p className="text-slate-400 py-4">{isHindi ? 'कोई मास्टर छवि नहीं।' : 'No master images attached.'}</p>
            ) : (
              <div className="grid grid-cols-3 gap-2">
                {masterImages.map((u, idx) => (
                  <img key={idx} src={u} alt="Master" className="w-full h-24 rounded-xl object-cover border" />
                ))}
              </div>
            )}
          </div>

          <div className="p-4 rounded-2xl border border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="font-black text-slate-900">{isHindi ? 'मेरी स्टोर छवियाँ' : 'My Storefront Images'} ({retailerImages.length}/10)</span>
              {canManage && allowed && (
                <label className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold cursor-pointer hover:bg-blue-700">
                  <Upload className="w-3.5 h-3.5" />
                  <span>{uploading ? '...' : isHindi ? 'छवि अपलोड करें' : 'Upload Image'}</span>
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type) || f.size > 5 * 1024 * 1024) {
                        onError('Only JPG/PNG/WEBP under 5MB allowed');
                        return;
                      }
                      setUploading(true);
                      try {
                        const fd = new FormData();
                        fd.append('file', f);
                        await api.post(`/retailer/catalogue/my-products/${prod._id}/images`, fd, {
                          headers: { 'Content-Type': 'multipart/form-data' },
                        });
                        await onSaved(isHindi ? 'उत्पाद छवि अपलोड हो गई!' : 'Product image uploaded!');
                      } catch (err) {
                        onError(getApiError(err));
                      } finally {
                        setUploading(false);
                      }
                    }}
                  />
                </label>
              )}
            </div>

            {!retailerImages.length ? (
              <p className="text-slate-400 py-4">{isHindi ? 'अभी कोई कस्टम स्टोर छवि नहीं।' : 'No store-specific images uploaded yet.'}</p>
            ) : (
              <div className="grid grid-cols-2 gap-2.5">
                {retailerImages.map((img, idx) => (
                  <div key={img.id} className="p-2 rounded-xl border bg-white space-y-1.5">
                    <img src={img.url} alt="Store" className="w-full h-24 rounded-lg object-cover" />
                    <div className="flex items-center justify-between gap-1">
                      <div className="flex gap-1">
                        <button type="button" disabled={idx === 0} onClick={() => void moveImage(idx, -1)} className="p-1 border rounded"><ArrowUp className="w-3 h-3" /></button>
                        <button type="button" disabled={idx === retailerImages.length - 1} onClick={() => void moveImage(idx, 1)} className="p-1 border rounded"><ArrowDown className="w-3 h-3" /></button>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await api.put(`/retailer/catalogue/my-products/${prod._id}/images/order`, {
                                orderedIds: retailerImages.map((r) => r.id),
                                primaryImageId: img.id,
                              });
                              await onSaved('Primary image updated');
                            } catch (err) {
                              onError(getApiError(err));
                            }
                          }}
                          className={`px-1.5 py-0.5 rounded text-[10px] font-bold border ${img.isPrimary ? 'bg-amber-50 border-amber-300 text-amber-800' : 'border-slate-200'}`}
                        >
                          {img.isPrimary ? 'Primary' : 'Set Primary'}
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.delete(`/retailer/catalogue/my-products/${prod._id}/images/${img.id}`);
                            await onSaved('Retailer image deleted');
                          } catch (err) {
                            onError(getApiError(err));
                          }
                        }}
                        className="p-1 text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </Card>
  );
}

/* 10. Pending Product Approvals & Requests */
function PendingApprovalsSection({
  policy,
  canManage,
  isHindi,
  onBrowseMaster,
  onAddNew,
  onSaved,
  onError,
}: {
  policy?: Record<string, any>;
  canManage?: boolean;
  isHindi: boolean;
  onBrowseMaster: () => void;
  onAddNew: () => void;
  onSaved?: (msg: string) => Promise<void> | void;
  onError?: (msg: string) => void;
}) {
  const { data: pendingListingsData } = useQuery({
    queryKey: ['retailer-catalogue-my-products', 'pending_approvals_tab'],
    queryFn: async () => (await api.get('/retailer/catalogue/my-products?approvalStatus=pending&limit=50')).data.data,
  });
  const { data: requests = [] } = useQuery<Array<Record<string, any>>>({
    queryKey: ['shopkeeper-product-requests'],
    queryFn: async () => (await api.get('/shopkeeper/product-requests')).data.data,
  });

  const pendingListings: Array<Record<string, any>> = pendingListingsData?.items || [];

  return (
    <div className="space-y-4 text-xs">
      <Card className="p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-amber-600" />
            {isHindi ? 'लंबित उत्पाद लिस्टिंग एवं मास्टर अनुरोध' : 'Pending Product Approvals & Submissions'}
          </h3>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={onBrowseMaster}>{isHindi ? 'मास्टर कैटलॉग' : 'Browse Master'}</Button>
            <Button size="sm" onClick={onAddNew}>{isHindi ? 'नया अनुरोध' : 'New Request'}</Button>
          </div>
        </div>
        {!pendingListings.length ? (
          <p className="text-slate-400 py-4">{isHindi ? 'कोई लंबित स्टोर लिस्टिंग नहीं है।' : 'No store listings currently awaiting Admin approval.'}</p>
        ) : (
          <div className="space-y-2">
            {pendingListings.map((p) => (
              <div key={p._id} className="p-3 rounded-xl border border-amber-200 bg-amber-50/50 flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{p.name} ({p.sku})</div>
                  <div className="text-slate-500">Selling {formatINR(p.sellingPricePaise)} • MRP {formatINR(p.mrpPaise)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone="amber">{p.approvalStatus || 'pending'}</Badge>
                  {canManage && !policy?.requireApprovalForNewRetailerListing && p.approvalStatus !== 'rejected' && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await api.patch(`/retailer/catalogue/my-products/${p._id}/status`, { isActive: true });
                          if (onSaved) {
                            await onSaved(isHindi ? `${p.name} स्टोर पर प्रकाशित हो गया!` : `${p.name} published live to your storefront!`);
                          }
                        } catch (err) {
                          if (onError) onError(getApiError(err));
                        }
                      }}
                    >
                      {isHindi ? 'स्टोर पर प्रकाशित करें' : 'Publish to Store'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-5 space-y-3">
        <h4 className="text-sm font-black text-slate-900">
          {isHindi ? 'नए मास्टर उत्पाद अनुरोध स्थिति' : 'Submitted Missing Product Requests'} ({requests.length})
        </h4>
        {!requests.length ? (
          <p className="text-slate-400 py-6 text-center">{isHindi ? 'कोई अनुरोध नहीं।' : 'No missing product requests submitted yet.'}</p>
        ) : (
          <div className="space-y-2">
            {requests.map((r) => (
              <div key={r._id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{r.name} • {r.brand} ({r.requestNumber})</div>
                  <div className="text-slate-500">SKU {r.sku} • MRP {formatINR(r.suggestedMrpPaise)} • Selling {formatINR(r.sellerPricePaise)}</div>
                  {r.rejectionReason && <div className="text-rose-600 font-semibold mt-0.5">{r.rejectionReason}</div>}
                </div>
                <Badge tone={statusTone(r.status)}>{r.status}</Badge>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/* 11. Inactive & Globally Deactivated Products */
function InactiveProductsSection({
  canManage,
  isHindi,
  onSaved,
  onError,
}: {
  canManage: boolean;
  isHindi: boolean;
  onSaved: (msg: string) => Promise<void>;
  onError: (msg: string) => void;
}) {
  const { data, isLoading } = useQuery({
    queryKey: ['retailer-catalogue-my-products', 'inactive_tab'],
    queryFn: async () => (await api.get('/retailer/catalogue/my-products?status=inactive&limit=100')).data.data,
  });
  const items: Array<Record<string, any>> = data?.items || [];

  return (
    <Card className="p-5 space-y-4 text-xs">
      <div>
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
          <PackageX className="w-4 h-4 text-rose-600" />
          {isHindi ? 'निष्क्रिय एवं एडमिन द्वारा बंद उत्पाद' : 'Inactive & Globally Deactivated Products'} ({items.length})
        </h3>
        <p className="text-slate-500">
          {isHindi ? 'एडमिन द्वारा बंद किए गए मास्टर उत्पादों को पुनः सक्रिय नहीं किया जा सकता।' : 'Historical orders & invoices remain preserved for deactivated products.'}
        </p>
      </div>

      {isLoading ? (
        <p className="text-slate-400 py-6 text-center">Loading...</p>
      ) : !items.length ? (
        <p className="text-slate-400 py-6 text-center">{isHindi ? 'कोई निष्क्रिय उत्पाद नहीं है।' : 'All store products are currently active.'}</p>
      ) : (
        <div className="space-y-2">
          {items.map((p) => (
            <div key={p._id} className="p-3 rounded-xl border border-slate-200 bg-white flex flex-wrap justify-between items-center gap-2">
              <div>
                <div className="flex items-center gap-2 font-bold text-slate-900">
                  <span>{p.name}</span>
                  <Badge tone={statusTone(p.displayState)}>{String(p.displayState).replace(/_/g, ' ')}</Badge>
                </div>
                <div className="text-slate-500">{p.sku} • {p.brand} • {p.packSize}</div>
                {p.masterDeactivated && (
                  <div className="text-rose-700 font-semibold flex items-center gap-1 mt-0.5">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    {isHindi ? 'एडमिन मास्टर कैटलॉग में निष्क्रिय' : 'Globally deactivated in Admin Master Catalogue'}
                  </div>
                )}
              </div>
              {canManage && !p.masterDeactivated && p.approvalStatus === 'approved' && (
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.patch(`/retailer/catalogue/my-products/${p._id}/status`, { isActive: true });
                      await onSaved(isHindi ? `${p.name} सक्रिय हो गया` : `${p.name} reactivated`);
                    } catch (err) {
                      onError(getApiError(err));
                    }
                  }}
                >
                  {isHindi ? 'पुनः सक्रिय करें' : 'Reactivate'}
                </Button>
              )}
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

/* 12. Product Activity History */
function ProductActivityHistorySection({ isHindi }: { isHindi: boolean }) {
  const { data, isLoading } = useQuery({
    queryKey: ['retailer-catalogue-activity'],
    queryFn: async () => (await api.get('/retailer/catalogue/activity-history')).data.data,
  });

  const audits: Array<Record<string, any>> = data?.auditLogs || [];
  const priceChanges: Array<Record<string, any>> = data?.priceChanges || [];
  const statusChanges: Array<Record<string, any>> = data?.statusChanges || [];

  return (
    <div className="grid lg:grid-cols-3 gap-4 text-xs">
      <Card className="p-4 space-y-2.5">
        <h4 className="text-sm font-black text-slate-900">{isHindi ? 'कैटलॉग कार्रवाई लॉग' : 'Catalogue Operations Audit'}</h4>
        {isLoading ? <p className="text-slate-400">Loading...</p> : !audits.length ? <p className="text-slate-400">No logs yet.</p> : (
          <div className="space-y-1.5 max-h-96 overflow-y-auto">
            {audits.map((a, i) => (
              <div key={i} className="p-2 rounded-lg bg-slate-50 border">
                <div className="font-bold text-slate-900">{String(a.action).replace(/_/g, ' ')}</div>
                <div className="text-[10px] text-slate-500">{a.actorName} • {formatDateIST(a.createdAt)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-4 space-y-2.5">
        <h4 className="text-sm font-black text-slate-900">{isHindi ? 'बिक्री मूल्य परिवर्तन लॉग' : 'Price Change Audit Trail'}</h4>
        {!priceChanges.length ? <p className="text-slate-400">No price updates yet.</p> : (
          <div className="space-y-1.5 max-h-96 overflow-y-auto">
            {priceChanges.map((p, i) => (
              <div key={i} className="p-2 rounded-lg bg-slate-50 border">
                <div className="font-bold text-slate-900">{p.productId?.name || 'Product'}</div>
                <div className="text-[11px]">{formatINR(p.previousPricePaise)} → <strong className="text-blue-700">{formatINR(p.newPricePaise)}</strong></div>
                <div className="text-[10px] text-slate-500">{p.changedByName} • {formatDateIST(p.effectiveAt || p.createdAt)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <Card className="p-4 space-y-2.5">
        <h4 className="text-sm font-black text-slate-900">{isHindi ? 'स्थिति एवं स्वीकृति इतिहास' : 'Status & Approval History'}</h4>
        {!statusChanges.length ? <p className="text-slate-400">No status changes yet.</p> : (
          <div className="space-y-1.5 max-h-96 overflow-y-auto">
            {statusChanges.map((s, i) => (
              <div key={i} className="p-2 rounded-lg bg-slate-50 border">
                <div className="font-bold text-slate-900">{s.productId?.name || 'Product'}: {s.previousStatus || 'init'} → {s.newStatus}</div>
                <div className="text-[10px] text-slate-500">{s.reason} • {formatDateIST(s.createdAt)}</div>
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

/* Detail Drawer */
function ProductDetailDrawer({
  productId,
  isHindi,
  onClose,
  onJump,
}: {
  productId: string;
  isHindi: boolean;
  onClose: () => void;
  onJump: (tab: CatalogueSubTab) => void;
}) {
  const { data } = useQuery({
    queryKey: ['retailer-catalogue-detail', productId],
    queryFn: async () => (await api.get(`/retailer/catalogue/my-products/${productId}`)).data.data,
  });
  const p = data?.product;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/50 backdrop-blur-xs flex justify-end">
      <div className="bg-white w-full max-w-lg h-full overflow-y-auto p-5 space-y-4 text-xs shadow-2xl">
        <div className="flex items-start justify-between gap-2 pb-3 border-b">
          <div>
            <h3 className="text-base font-black text-slate-900">{p?.name || 'Loading...'}</h3>
            <p className="text-slate-500">{p?.brand} • {p?.sku}</p>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
        </div>

        {p && (
          <>
            <div className="grid grid-cols-2 gap-2.5 p-3 rounded-xl bg-slate-50 border">
              <div><div className="text-slate-500">MRP</div><div className="font-bold">{formatINR(p.mrpPaise)}</div></div>
              <div><div className="text-slate-500">{isHindi ? 'प्रभावी मूल्य' : 'Effective Price'}</div><div className="font-black text-blue-700">{formatINR(p.effectivePricing?.effectivePricePaise || p.sellingPricePaise)}</div></div>
              <div><div className="text-slate-500">{isHindi ? 'इन्वेंटरी स्टॉक' : 'Available Stock'}</div><div className="font-bold">{p.inventory?.availableStock ?? 0}</div></div>
              <div><div className="text-slate-500">{isHindi ? 'ग्राहक दृश्यता' : 'Customer Visible'}</div><div className="font-bold">{p.customerEligible ? 'Yes ✓' : p.customerEligibilityReason || 'No'}</div></div>
            </div>

            {p.masterProduct && (
              <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/40">
                <div className="font-bold text-blue-950">{isHindi ? 'लिंक्ड मास्टर उत्पाद:' : 'Linked Admin Master Identity:'}</div>
                <div>{p.masterProduct.name} • SKU {p.masterProduct.sku} • Status {p.masterProduct.status}</div>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => onJump('selling_price_mgmt')}>{isHindi ? 'मूल्य संपादित करें' : 'Edit Price'}</Button>
              <Button size="sm" variant="outline" onClick={() => onJump('product_variants')}>{isHindi ? 'वेरिएंट्स' : 'Variants'}</Button>
              <Button size="sm" variant="outline" onClick={() => onJump('product_discounts')}>{isHindi ? 'छूट' : 'Discounts'}</Button>
              <Button size="sm" variant="outline" onClick={() => onJump('product_images')}>{isHindi ? 'छवियाँ' : 'Images'}</Button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
