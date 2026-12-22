import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Archive,
  BarChart3,
  Boxes,
  Building2,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileEdit,
  Image as ImageIcon,
  Layers,
  Package,
  PauseCircle,
  Percent,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Sliders,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Upload,
  XCircle,
  Zap,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const B2B_PROMO_SIDEBAR_TABS = new Set([
  'b2b-promo-dashboard',
  'b2b-promo-coupons',
  'b2b-promo-bulk-discounts',
  'b2b-promo-retailer-offers',
  'b2b-promo-product-offers',
  'b2b-promo-category-offers',
  'b2b-promo-flash-sales',
  'b2b-promo-banners',
  'b2b-promo-active',
  'b2b-promo-scheduled',
  'b2b-promo-expired',
  'b2b-promo-draft',
  'b2b-promo-analytics',
  'b2b-promo-settings',
]);

function statusTone(s?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (s === 'active') return 'green';
  if (s === 'scheduled') return 'blue';
  if (s === 'paused' || s === 'draft') return 'amber';
  if (s === 'expired' || s === 'cancelled') return 'red';
  return 'slate';
}

function defaultStartEnd() {
  const now = new Date();
  const end = new Date(now.getTime() + 30 * 86400000);
  return {
    start: now.toISOString().slice(0, 16),
    end: end.toISOString().slice(0, 16),
  };
}

function kindToEndpointPrefix(kind: string): string {
  if (kind === 'coupon') return 'coupons';
  if (kind === 'bulk_discount') return 'bulk-discounts';
  if (kind === 'retailer_offer') return 'retailer-offers';
  if (kind === 'product_promotion') return 'product-promotions';
  if (kind === 'category_offer') return 'category-offers';
  if (kind === 'flash_sale') return 'flash-sales';
  return 'banners';
}

export function AdminB2bPromotions({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab?: (tabId: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const p = (k: string) => t(`admin:b2bPromos.${k}`);
  const statusLabel = (s?: string) => (s ? t(`admin:customerPromos.statuses.${s}`, { defaultValue: s }) : '—');

  // Shared filter state
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [campaignTypeFilter, setCampaignTypeFilter] = useState('all');
  const [wholesalerFilter, setWholesalerFilter] = useState('');
  const [pincodeFilter, setPincodeFilter] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');

  // Modal & preview state
  const [showModal, setShowModal] = useState<
    null | 'coupon' | 'bulk_discount' | 'retailer_offer' | 'product_promotion' | 'category_offer' | 'flash_sale' | 'banner'
  >(null);
  const [bannerPreview, setBannerPreview] = useState<{
    title: string;
    subtitle?: string;
    desktopImageUrl: string;
    mobileImageUrl?: string;
    ctaText?: string;
    ctaDestination: string;
    targetPortal?: string;
  } | null>(null);
  const [previewMode, setPreviewMode] = useState<'desktop' | 'mobile'>('desktop');

  const dates = useMemo(() => defaultStartEnd(), []);

  // Form states
  const [couponForm, setCouponForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    couponType: 'wholesale_order' as 'wholesale_order' | 'bulk_tier' | 'supplier_specific' | 'category_specific',
    discountType: 'percentage' as 'percentage' | 'flat',
    discountValue: '10',
    maxDiscountRupees: '2500',
    minPurchaseRupees: '5000',
    minProductQty: '0',
    minOrderQty: '1',
    usageLimit: '500',
    perRetailerLimit: '5',
    perWholesalerLimit: '250',
    retailerScope: 'all' as 'all' | 'selected',
    targetRetailerIds: [] as string[],
    wholesalerScope: 'all' as 'all' | 'selected',
    targetWholesalerIds: [] as string[],
    pincodesCsv: '',
    stackable: true,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [bulkForm, setBulkForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    scope: 'product' as 'product' | 'category' | 'all_wholesale',
    productId: '',
    categoryId: '',
    eligibleWholesalerIds: [] as string[],
    eligibleRetailerIds: [] as string[],
    pincodesCsv: '',
    applicableUnit: 'bag',
    packagingType: 'Bag',
    unitConversionFactor: '1',
    slabs: [
      { minQty: '5', maxQty: '19', discountType: 'percentage' as 'percentage' | 'flat', discountValue: '5' },
      { minQty: '20', maxQty: '', discountType: 'percentage' as 'percentage' | 'flat', discountValue: '10' },
    ],
    stackable: true,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [retailerOfferForm, setRetailerOfferForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    retailerIds: [] as string[],
    wholesalerIds: [] as string[],
    productIds: [] as string[],
    categoryIds: [] as string[],
    pincodesCsv: '',
    discountType: 'percentage' as 'percentage' | 'flat' | 'negotiated_price',
    discountValue: '8',
    negotiatedPriceRupees: '0',
    minPurchaseRupees: '2500',
    minQuantity: '1',
    maxDiscountRupees: '2000',
    usageLimit: '250',
    stackable: false,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [prodPromoForm, setProdPromoForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    wholesalerId: '',
    productId: '',
    pincodesCsv: '',
    discountType: 'fixed_price' as 'fixed_price' | 'flat' | 'percentage',
    promotionalPriceRupees: '',
    discountValue: '10',
    minPurchaseQty: '2',
    maxPurchaseQty: '500',
    totalPromoStock: '100',
    stackable: true,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [catOfferForm, setCatOfferForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    categoryIds: [] as string[],
    wholesalerIds: [] as string[],
    pincodesCsv: '',
    discountType: 'percentage' as 'percentage' | 'flat',
    discountValue: '6',
    minPurchaseRupees: '3000',
    minQuantity: '1',
    maxDiscountRupees: '2000',
    stackable: true,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [flashForm, setFlashForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    wholesalerId: '',
    pincodesCsv: '',
    startsAt: dates.start,
    endsAt: new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 16),
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
    products: [{ productId: '', promotionalWholesalePriceRupees: '', totalPromoQty: '50', perRetailerLimit: '25' }],
  });

  const [bannerForm, setBannerForm] = useState({
    code: '',
    title: '',
    titleHi: '',
    subtitle: '',
    desktopImageUrl: '',
    mobileImageUrl: '',
    ctaText: 'Explore Wholesale Offers',
    ctaTextHi: 'थोक ऑफ़र देखें',
    ctaDestination: '/b2b',
    targetPortal: 'both' as 'retailer' | 'wholesaler' | 'both',
    displayPosition: 'hero' as 'hero' | 'top_strip' | 'mid_banner' | 'flash_section' | 'checkout_banner',
    displayPriority: '10',
    pincodesCsv: '',
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  // Queries
  const lookupsQ = useQuery({
    queryKey: ['admin-b2b-promo-lookups'],
    queryFn: async () => (await api.get('/admin/b2b-promotions/lookups')).data.data,
    staleTime: 60_000,
  });

  const dashboardQ = useQuery({
    queryKey: ['admin-b2b-promo-dashboard', range, fromDate, toDate, campaignTypeFilter, wholesalerFilter, pincodeFilter],
    enabled: tab === 'b2b-promo-dashboard',
    queryFn: async () =>
      (
        await api.get('/admin/b2b-promotions/dashboard', {
          params: {
            range,
            from: fromDate || undefined,
            to: toDate || undefined,
            campaignType: campaignTypeFilter,
            wholesalerId: wholesalerFilter || undefined,
            pincode: pincodeFilter || undefined,
          },
        })
      ).data.data,
  });

  const couponsQ = useQuery({
    queryKey: ['admin-b2b-promo-coupons', search, statusFilter],
    enabled: tab === 'b2b-promo-coupons',
    queryFn: async () =>
      (await api.get('/admin/b2b-promotions/coupons', { params: { search: search || undefined, status: statusFilter } })).data.data,
  });

  const bulkQ = useQuery({
    queryKey: ['admin-b2b-promo-bulk'],
    enabled: tab === 'b2b-promo-bulk-discounts',
    queryFn: async () => (await api.get('/admin/b2b-promotions/bulk-discounts')).data.data,
  });

  const retailerOffersQ = useQuery({
    queryKey: ['admin-b2b-promo-retailer-offers'],
    enabled: tab === 'b2b-promo-retailer-offers',
    queryFn: async () => (await api.get('/admin/b2b-promotions/retailer-offers')).data.data,
  });

  const prodPromosQ = useQuery({
    queryKey: ['admin-b2b-promo-product-offers'],
    enabled: tab === 'b2b-promo-product-offers',
    queryFn: async () => (await api.get('/admin/b2b-promotions/product-promotions')).data.data,
  });

  const catOffersQ = useQuery({
    queryKey: ['admin-b2b-promo-category-offers'],
    enabled: tab === 'b2b-promo-category-offers',
    queryFn: async () => (await api.get('/admin/b2b-promotions/category-offers')).data.data,
  });

  const flashQ = useQuery({
    queryKey: ['admin-b2b-promo-flash-sales'],
    enabled: tab === 'b2b-promo-flash-sales',
    queryFn: async () => (await api.get('/admin/b2b-promotions/flash-sales')).data.data,
  });

  const bannersQ = useQuery({
    queryKey: ['admin-b2b-promo-banners'],
    enabled: tab === 'b2b-promo-banners',
    queryFn: async () => (await api.get('/admin/b2b-promotions/banners')).data.data,
  });

  const lifecycleTarget =
    tab === 'b2b-promo-active'
      ? 'active'
      : tab === 'b2b-promo-scheduled'
        ? 'scheduled'
        : tab === 'b2b-promo-expired'
          ? 'expired'
          : tab === 'b2b-promo-draft'
            ? 'draft'
            : '';

  const campaignsQ = useQuery({
    queryKey: ['admin-b2b-promo-campaigns', lifecycleTarget, search],
    enabled: Boolean(lifecycleTarget),
    queryFn: async () =>
      (await api.get('/admin/b2b-promotions/campaigns', { params: { status: lifecycleTarget, search: search || undefined } })).data.data,
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-b2b-promo-analytics', range, fromDate, toDate, campaignTypeFilter, pincodeFilter],
    enabled: tab === 'b2b-promo-analytics',
    queryFn: async () =>
      (
        await api.get('/admin/b2b-promotions/analytics', {
          params: {
            range,
            from: fromDate || undefined,
            to: toDate || undefined,
            type: campaignTypeFilter,
            pincode: pincodeFilter || undefined,
          },
        })
      ).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-b2b-promo-settings'],
    enabled: tab === 'b2b-promo-settings',
    queryFn: async () => (await api.get('/admin/b2b-promotions/settings')).data.data,
  });

  const [settingsForm, setSettingsForm] = useState<Record<string, unknown> | null>(null);
  const effectiveSettings = settingsForm || settingsQ.data || {};

  const invalidateAll = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('admin-b2b-promo') });
  };

  const handleImageUpload = async (file: File, onUrl: (url: string) => void) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', 'kiranasetu/products');
      const r = await api.post('/uploads/image', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const url = r.data.data?.url || r.data.data?.secure_url;
      if (url) onUrl(url);
      onNotify(p('messages.imageUploaded'));
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const changeStatus = async (prefix: string, id: string, action: 'activate' | 'pause' | 'cancel' | 'archive') => {
    try {
      await api.post(`/admin/b2b-promotions/${prefix}/${id}/status`, { action });
      invalidateAll();
      onNotify(p('messages.statusUpdated'));
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const downloadExport = async (format: 'csv' | 'excel') => {
    try {
      const res = await api.get('/admin/b2b-promotions/analytics/export', {
        params: {
          format,
          range,
          from: fromDate || undefined,
          to: toDate || undefined,
          type: campaignTypeFilter,
          pincode: pincodeFilter || undefined,
        },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `b2b-promotion-analytics.${format === 'excel' ? 'xls' : 'csv'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const lookups = lookupsQ.data || { categories: [], wholesalers: [], retailers: [], products: [], pincodes: [] };
  const toggleInArray = (arr: string[], id: string) => (arr.includes(id) ? arr.filter((x) => x !== id) : [...arr, id]);

  const k = dashboardQ.data?.kpis || {};
  const kpiCards = [
    { label: p('kpis.total'), value: k.totalB2BPromotions ?? 0, nav: 'b2b-promo-active' },
    { label: p('kpis.active'), value: k.activePromotions ?? 0, nav: 'b2b-promo-active' },
    { label: p('kpis.scheduled'), value: k.scheduledPromotions ?? 0, nav: 'b2b-promo-scheduled' },
    { label: p('kpis.expired'), value: k.expiredPromotions ?? 0, nav: 'b2b-promo-expired' },
    { label: p('kpis.draft'), value: k.draftPromotions ?? 0, nav: 'b2b-promo-draft' },
    { label: p('kpis.totalCoupons'), value: k.totalWholesaleCoupons ?? 0, nav: 'b2b-promo-coupons' },
    { label: p('kpis.redeemedCoupons'), value: k.redeemedWholesaleCoupons ?? 0, nav: 'b2b-promo-coupons' },
    { label: p('kpis.activeBulk'), value: k.activeBulkDiscounts ?? 0, nav: 'b2b-promo-bulk-discounts' },
    { label: p('kpis.retailerOffers'), value: k.retailerSpecificOffers ?? 0, nav: 'b2b-promo-retailer-offers' },
    { label: p('kpis.productPromos'), value: k.productPromotions ?? 0, nav: 'b2b-promo-product-offers' },
    { label: p('kpis.categoryOffers'), value: k.categoryOffers ?? 0, nav: 'b2b-promo-category-offers' },
    { label: p('kpis.activeFlash'), value: k.activeFlashSales ?? 0, nav: 'b2b-promo-flash-sales' },
    { label: p('kpis.activeBanners'), value: k.activeB2BBanners ?? 0, nav: 'b2b-promo-banners' },
    { label: p('kpis.retailersTargeted'), value: k.totalRetailersTargeted ?? 0, nav: 'b2b-promo-analytics' },
    { label: p('kpis.wholesalersTargeted'), value: k.totalWholesalersTargeted ?? 0, nav: 'b2b-promo-analytics' },
    { label: p('kpis.ordersGenerated'), value: k.totalB2BOrdersGenerated ?? 0, nav: 'b2b-promo-analytics' },
    { label: p('kpis.wholesaleSales'), value: formatINR(k.totalWholesaleSalesThroughPromotionsPaise ?? 0), nav: 'b2b-promo-analytics' },
    { label: p('kpis.discountGiven'), value: formatINR(k.totalDiscountGivenPaise ?? 0), nav: 'b2b-promo-analytics' },
    { label: p('kpis.commissionImpact'), value: formatINR(k.totalCommissionImpactPaise ?? 0), nav: 'b2b-promo-analytics' },
  ];

  const renderPrimaryCta = () => {
    if (tab === 'b2b-promo-coupons') {
      return (
        <Button size="sm" onClick={() => setShowModal('coupon')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createCoupon')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-bulk-discounts') {
      return (
        <Button size="sm" onClick={() => setShowModal('bulk_discount')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createBulk')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-retailer-offers') {
      return (
        <Button size="sm" onClick={() => setShowModal('retailer_offer')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createRetailerOffer')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-product-offers') {
      return (
        <Button size="sm" onClick={() => setShowModal('product_promotion')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createProductPromo')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-category-offers') {
      return (
        <Button size="sm" onClick={() => setShowModal('category_offer')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createCategoryOffer')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-flash-sales') {
      return (
        <Button size="sm" onClick={() => setShowModal('flash_sale')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createFlashSale')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-banners') {
      return (
        <Button size="sm" onClick={() => setShowModal('banner')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createBanner')}
        </Button>
      );
    }
    if (tab === 'b2b-promo-analytics') {
      return (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => void downloadExport('csv')}>
            <Download className="w-3.5 h-3.5 mr-1" /> {p('actions.exportCsv')}
          </Button>
          <Button size="sm" onClick={() => void downloadExport('excel')}>
            <Download className="w-3.5 h-3.5 mr-1" /> {p('actions.exportExcel')}
          </Button>
        </div>
      );
    }
    return (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setShowModal('coupon')}>
          <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createCoupon')}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setShowModal('bulk_discount')}>
          <Layers className="w-3.5 h-3.5 mr-1" /> {p('actions.createBulk')}
        </Button>
      </div>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header Control Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-extrabold text-slate-900">{p('title')}</h2>
            <Badge tone="blue">{isHindi ? 'अलग B2B इंजन' : 'Isolated B2B Engine'}</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{p('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {renderPrimaryCta()}
          <Button size="sm" variant="ghost" onClick={invalidateAll} title={t('common:actions.refresh', { defaultValue: 'Refresh' })}>
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </Card>

      {/* 1. B2B PROMOTION DASHBOARD (ALL 19 KPIs) */}
      {tab === 'b2b-promo-dashboard' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap items-center gap-2">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1 rounded-xl text-xs font-bold border ${
                  range === r ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {r === 'all' ? (isHindi ? 'सभी समय' : 'All Time') : r.toUpperCase()}
              </button>
            ))}
            <select
              value={campaignTypeFilter}
              onChange={(e) => setCampaignTypeFilter(e.target.value)}
              className="px-3 py-1 text-xs border rounded-xl bg-white"
            >
              <option value="all">{p('filters.allTypes')}</option>
              <option value="coupon">{p('types.coupon')}</option>
              <option value="bulk_discount">{p('types.bulk_discount')}</option>
              <option value="retailer_offer">{p('types.retailer_offer')}</option>
              <option value="product_promotion">{p('types.product_promotion')}</option>
              <option value="category_offer">{p('types.category_offer')}</option>
              <option value="flash_sale">{p('types.flash_sale')}</option>
              <option value="banner">{p('types.banner')}</option>
            </select>
            <select
              value={wholesalerFilter}
              onChange={(e) => setWholesalerFilter(e.target.value)}
              className="px-3 py-1 text-xs border rounded-xl bg-white max-w-[200px]"
            >
              <option value="">{p('filters.allWholesalers')}</option>
              {lookups.wholesalers.map((w: { _id: string; companyName: string }) => (
                <option key={w._id} value={w._id}>{w.companyName}</option>
              ))}
            </select>
            <input
              value={pincodeFilter}
              onChange={(e) => setPincodeFilter(e.target.value)}
              placeholder={isHindi ? 'पिनकोड (6 अंक)' : 'Pincode (6 digits)'}
              className="px-2.5 py-1 text-xs border rounded-xl w-32"
            />
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1 text-xs border rounded-xl" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1 text-xs border rounded-xl" />
          </Card>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3">
            {kpiCards.map((c, idx) => (
              <button
                key={idx}
                onClick={() => onNavigateTab?.(c.nav)}
                className="text-left p-4 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 hover:shadow-md transition"
              >
                <p className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</p>
                <p className="text-xl font-black text-slate-900 mt-1">{c.value}</p>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">{p('sections.campaignMix')}</h3>
              {(dashboardQ.data?.typeBreakdown || []).map((row: { type: string; count: number; active: number }) => (
                <div key={row.type} className="flex items-center justify-between text-xs py-1.5 border-b last:border-b-0">
                  <span className="font-bold text-slate-700">{row.type}</span>
                  <div className="flex items-center gap-2">
                    <Badge tone="blue">{isHindi ? 'कुल' : 'Total'}: {row.count}</Badge>
                    <Badge tone="green">{isHindi ? 'सक्रिय' : 'Active'}: {row.active}</Badge>
                  </div>
                </div>
              ))}
            </Card>

            <Card className="p-4 space-y-2.5">
              <h3 className="text-sm font-extrabold text-slate-900">{p('sections.recentOrders')}</h3>
              {(dashboardQ.data?.recentOrders || []).length === 0 ? (
                <EmptyState title={p('empty.noOrders')} description={p('empty.noOrdersDesc')} />
              ) : (
                <div className="space-y-2">
                  {dashboardQ.data.recentOrders.map((o: {
                    _id: string; orderNumber: string; totalPaise: number; discountPaise: number; couponCode?: string;
                    buyerId?: { fullName?: string }; createdAt: string;
                  }) => (
                    <div key={o._id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 text-xs">
                      <div>
                        <p className="font-extrabold text-slate-900">#{o.orderNumber} {o.couponCode ? `• ${o.couponCode}` : ''}</p>
                        <p className="text-slate-500">{o.buyerId?.fullName || 'Retail Buyer'} • {formatDateIST(o.createdAt)}</p>
                      </div>
                      <div className="text-right">
                        <p className="font-black text-slate-900">{formatINR(o.totalPaise)}</p>
                        <p className="text-emerald-700 font-bold">-{formatINR(o.discountPaise)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 2. WHOLESALE COUPONS */}
      {tab === 'b2b-promo-coupons' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={p('filters.searchCode')}
                className="w-full pl-9 pr-3 py-1.5 text-xs border rounded-xl"
              />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-1.5 text-xs border rounded-xl bg-white">
              <option value="all">{p('filters.allStatus')}</option>
              <option value="active">{statusLabel('active')}</option>
              <option value="scheduled">{statusLabel('scheduled')}</option>
              <option value="paused">{statusLabel('paused')}</option>
              <option value="expired">{statusLabel('expired')}</option>
              <option value="draft">{statusLabel('draft')}</option>
            </select>
          </Card>

          <Card className="p-4 overflow-x-auto">
            {(couponsQ.data || []).length === 0 ? (
              <EmptyState title={p('empty.noCoupons')} description={p('empty.noCouponsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{p('cols.code')}</th>
                    <th className="pr-3">{p('cols.name')}</th>
                    <th className="pr-3">{p('cols.type')}</th>
                    <th className="pr-3">{p('cols.discount')}</th>
                    <th className="pr-3">{p('cols.minOrder')}</th>
                    <th className="pr-3">{p('cols.usage')}</th>
                    <th className="pr-3">{p('cols.validity')}</th>
                    <th className="pr-3">{p('cols.status')}</th>
                    <th>{p('cols.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {couponsQ.data.map((c: {
                    _id: string; code: string; name: string; couponType: string; discountType: string; discountValue: number;
                    minPurchasePaise: number; usedCount: number; usageLimit: number; startsAt: string; endsAt: string; lifecycleStatus: string;
                  }) => (
                    <tr key={c._id}>
                      <td className="py-2.5 pr-3 font-black text-blue-700">{c.code}</td>
                      <td className="pr-3 font-semibold">{c.name}</td>
                      <td className="pr-3 text-slate-600">{c.couponType}</td>
                      <td className="pr-3 font-bold">
                        {c.discountType === 'flat' ? formatINR(c.discountValue) : `${(c.discountValue / 100).toFixed(1)}%`}
                      </td>
                      <td className="pr-3">{formatINR(c.minPurchasePaise || 0)}</td>
                      <td className="pr-3 font-bold">{c.usedCount} / {c.usageLimit}</td>
                      <td className="pr-3 text-[11px] text-slate-500">{formatDateIST(c.startsAt)} → {formatDateIST(c.endsAt)}</td>
                      <td className="pr-3"><Badge tone={statusTone(c.lifecycleStatus)}>{statusLabel(c.lifecycleStatus)}</Badge></td>
                      <td>
                        <div className="flex items-center gap-1">
                          {c.lifecycleStatus === 'active' ? (
                            <Button size="sm" variant="outline" onClick={() => void changeStatus('coupons', c._id, 'pause')}>
                              <PauseCircle className="w-3.5 h-3.5" />
                            </Button>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => void changeStatus('coupons', c._id, 'activate')}>
                              <PlayCircle className="w-3.5 h-3.5 text-emerald-700" />
                            </Button>
                          )}
                          <Button size="sm" variant="ghost" onClick={() => void changeStatus('coupons', c._id, 'archive')}>
                            <Archive className="w-3.5 h-3.5 text-rose-600" />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 3. BULK PURCHASE DISCOUNTS */}
      {tab === 'b2b-promo-bulk-discounts' && (
        <div className="space-y-3">
          {(bulkQ.data || []).length === 0 ? (
            <Card className="p-6"><EmptyState title={p('empty.noBulk')} description={p('empty.noBulkDesc')} /></Card>
          ) : (
            bulkQ.data.map((r: {
              _id: string; code: string; name: string; scope: string; packagingType?: string; unitConversionFactor: number;
              slabs: { minQty: number; maxQty?: number; discountType: string; discountValue: number }[];
              usedCount: number; startsAt: string; endsAt: string; lifecycleStatus: string;
              productId?: { name?: string }; categoryId?: { name?: string };
            }) => (
              <Card key={r._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1.5 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-black text-blue-700">{r.code}</span>
                    <span className="font-extrabold text-sm text-slate-900">{r.name}</span>
                    <Badge tone="blue">{r.scope}</Badge>
                    <Badge tone={statusTone(r.lifecycleStatus)}>{statusLabel(r.lifecycleStatus)}</Badge>
                  </div>
                  <p className="text-slate-600">
                    {r.productId?.name || r.categoryId?.name || (isHindi ? 'सभी थोक उत्पाद' : 'All Wholesale SKUs')}
                    {' • '}{isHindi ? 'इकाई रूपांतरण' : 'Conversion'}: ×{r.unitConversionFactor} {r.packagingType ? `(${r.packagingType})` : ''}
                    {' • '}{isHindi ? 'उपयोग' : 'Used'}: {r.usedCount}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {r.slabs.map((s, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold">
                        {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} →{' '}
                        {s.discountType === 'flat' ? formatINR(s.discountValue) : `${(s.discountValue / 100).toFixed(1)}%`}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => void changeStatus('bulk-discounts', r._id, r.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                    {r.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void changeStatus('bulk-discounts', r._id, 'archive')}>
                    <Archive className="w-3.5 h-3.5 text-rose-600" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* 4. RETAILER-SPECIFIC OFFERS */}
      {tab === 'b2b-promo-retailer-offers' && (
        <Card className="p-4 overflow-x-auto">
          {(retailerOffersQ.data || []).length === 0 ? (
            <EmptyState title={p('empty.noRetailerOffers')} description={p('empty.noRetailerOffersDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{p('cols.code')}</th>
                  <th className="pr-3">{p('cols.name')}</th>
                  <th className="pr-3">{p('cols.discount')}</th>
                  <th className="pr-3">{p('cols.retailers')}</th>
                  <th className="pr-3">{p('cols.minOrder')}</th>
                  <th className="pr-3">{p('cols.usage')}</th>
                  <th className="pr-3">{p('cols.status')}</th>
                  <th>{p('cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {retailerOffersQ.data.map((o: {
                  _id: string; code: string; name: string; discountType: string; discountValue: number; negotiatedPricePaise?: number;
                  retailerIds?: { fullName?: string; mobile?: string }[]; minPurchasePaise: number; usedCount: number; usageLimit: number; lifecycleStatus: string;
                }) => (
                  <tr key={o._id}>
                    <td className="py-2.5 pr-3 font-black text-blue-700">{o.code}</td>
                    <td className="pr-3 font-semibold">{o.name}</td>
                    <td className="pr-3 font-bold">
                      {o.discountType === 'negotiated_price'
                        ? `${isHindi ? 'निश्चित मूल्य' : 'Fixed'} ${formatINR(o.negotiatedPricePaise || 0)}`
                        : o.discountType === 'flat'
                          ? formatINR(o.discountValue)
                          : `${(o.discountValue / 100).toFixed(1)}%`}
                    </td>
                    <td className="pr-3">{(o.retailerIds || []).map((r) => r.fullName || r.mobile).join(', ') || 'Segment Targeted'}</td>
                    <td className="pr-3">{formatINR(o.minPurchasePaise || 0)}</td>
                    <td className="pr-3">{o.usedCount} / {o.usageLimit}</td>
                    <td className="pr-3"><Badge tone={statusTone(o.lifecycleStatus)}>{statusLabel(o.lifecycleStatus)}</Badge></td>
                    <td>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => void changeStatus('retailer-offers', o._id, o.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                          {o.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void changeStatus('retailer-offers', o._id, 'archive')}>
                          <Archive className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 5. PRODUCT PROMOTIONS */}
      {tab === 'b2b-promo-product-offers' && (
        <Card className="p-4 overflow-x-auto">
          {(prodPromosQ.data || []).length === 0 ? (
            <EmptyState title={p('empty.noProductPromos')} description={p('empty.noProductPromosDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{p('cols.code')}</th>
                  <th className="pr-3">{p('cols.name')}</th>
                  <th className="pr-3">{isHindi ? 'थोक उत्पाद' : 'Product'}</th>
                  <th className="pr-3">{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</th>
                  <th className="pr-3">{isHindi ? 'मूल → ऑफ़र मूल्य' : 'Orig → Promo'}</th>
                  <th className="pr-3">{isHindi ? 'प्रोमो स्टॉक (शेष / बिका)' : 'Promo Stock (Rem / Sold)'}</th>
                  <th className="pr-3">{p('cols.status')}</th>
                  <th>{p('cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {prodPromosQ.data.map((pp: {
                  _id: string; code: string; name: string; productId?: { name?: string; sku?: string }; wholesalerId?: { companyName?: string };
                  originalWholesalePricePaise: number; promotionalPricePaise: number; remainingPromoStock: number; soldPromoQty: number;
                  totalPromoStock: number; lifecycleStatus: string;
                }) => (
                  <tr key={pp._id}>
                    <td className="py-2.5 pr-3 font-black text-blue-700">{pp.code}</td>
                    <td className="pr-3 font-semibold">{pp.name}</td>
                    <td className="pr-3">{pp.productId?.name || '—'}</td>
                    <td className="pr-3">{pp.wholesalerId?.companyName || '—'}</td>
                    <td className="pr-3 font-bold">
                      <span className="line-through text-slate-400 mr-1">{formatINR(pp.originalWholesalePricePaise)}</span>
                      <span className="text-emerald-700">{formatINR(pp.promotionalPricePaise)}</span>
                    </td>
                    <td className="pr-3 font-bold">{pp.remainingPromoStock} / {pp.totalPromoStock} ({pp.soldPromoQty} sold)</td>
                    <td className="pr-3"><Badge tone={statusTone(pp.lifecycleStatus)}>{statusLabel(pp.lifecycleStatus)}</Badge></td>
                    <td>
                      <div className="flex gap-1">
                        <Button size="sm" variant="outline" onClick={() => void changeStatus('product-promotions', pp._id, pp.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                          {pp.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void changeStatus('product-promotions', pp._id, 'archive')}>
                          <Archive className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 6. CATEGORY OFFERS */}
      {tab === 'b2b-promo-category-offers' && (
        <div className="space-y-3">
          {(catOffersQ.data || []).length === 0 ? (
            <Card className="p-6"><EmptyState title={p('empty.noCategoryOffers')} description={p('empty.noCategoryOffersDesc')} /></Card>
          ) : (
            catOffersQ.data.map((co: {
              _id: string; code: string; name: string; discountType: string; discountValue: number;
              categoryIds?: { name?: string }[]; wholesalerIds?: { companyName?: string }[];
              minPurchasePaise: number; minQuantity: number; usedCount: number; startsAt: string; endsAt: string; lifecycleStatus: string;
            }) => (
              <Card key={co._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span className="font-black text-blue-700">{co.code}</span>
                    <span className="font-extrabold text-sm text-slate-900">{co.name}</span>
                    <Badge tone={statusTone(co.lifecycleStatus)}>{statusLabel(co.lifecycleStatus)}</Badge>
                  </div>
                  <p className="text-slate-600">
                    {isHindi ? 'श्रेणियां' : 'Categories'}: {(co.categoryIds || []).map((c) => c.name).join(', ') || 'All Categories'}
                    {' • '}{isHindi ? 'छूट' : 'Discount'}: {co.discountType === 'flat' ? formatINR(co.discountValue) : `${(co.discountValue / 100).toFixed(1)}%`}
                    {' • '}{isHindi ? 'न्यूनतम' : 'Min'}: {formatINR(co.minPurchasePaise)} / {co.minQuantity} qty
                  </p>
                </div>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" onClick={() => void changeStatus('category-offers', co._id, co.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                    {co.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => void changeStatus('category-offers', co._id, 'archive')}>
                    <Archive className="w-3.5 h-3.5 text-rose-600" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* 7. B2B FLASH SALES */}
      {tab === 'b2b-promo-flash-sales' && (
        <div className="space-y-4">
          {(flashQ.data || []).length === 0 ? (
            <Card className="p-6"><EmptyState title={p('empty.noFlashSales')} description={p('empty.noFlashSalesDesc')} /></Card>
          ) : (
            flashQ.data.map((fs: {
              _id: string; code: string; name: string; startsAt: string; endsAt: string; lifecycleStatus: string;
              wholesalerId?: { companyName?: string };
              products?: { _id: string; productId?: { name?: string }; originalWholesalePricePaise: number; promotionalWholesalePricePaise: number; remainingPromoQty: number; totalPromoQty: number; soldQty: number; perRetailerLimit: number }[];
            }) => (
              <Card key={fs._id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span className="font-black text-blue-700 text-xs">{fs.code}</span>
                    <span className="font-extrabold text-sm text-slate-900">{fs.name}</span>
                    <Badge tone={statusTone(fs.lifecycleStatus)}>{statusLabel(fs.lifecycleStatus)}</Badge>
                    {fs.wholesalerId?.companyName && <Badge tone="slate">{fs.wholesalerId.companyName}</Badge>}
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => void changeStatus('flash-sales', fs._id, fs.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                      {fs.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void changeStatus('flash-sales', fs._id, 'archive')}>
                      <Archive className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </div>
                </div>
                <p className="text-xs text-slate-500">{formatDateIST(fs.startsAt)} → {formatDateIST(fs.endsAt)}</p>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
                  {(fs.products || []).map((fp) => (
                    <div key={fp._id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1">
                      <p className="font-extrabold text-slate-900">{fp.productId?.name || 'SKU'}</p>
                      <p>
                        <span className="line-through text-slate-400 mr-1.5">{formatINR(fp.originalWholesalePricePaise)}</span>
                        <span className="font-black text-emerald-700">{formatINR(fp.promotionalWholesalePricePaise)}</span>
                      </p>
                      <p className="text-slate-600">{isHindi ? 'शेष' : 'Remaining'}: <b>{fp.remainingPromoQty}</b> / {fp.totalPromoQty} • Sold: {fp.soldQty} • Limit/Ret: {fp.perRetailerLimit}</p>
                    </div>
                  ))}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* 8. B2B BANNER MANAGEMENT */}
      {tab === 'b2b-promo-banners' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(bannersQ.data || []).length === 0 ? (
            <Card className="p-6 md:col-span-2 lg:col-span-3"><EmptyState title={p('empty.noBanners')} description={p('empty.noBannersDesc')} /></Card>
          ) : (
            bannersQ.data.map((b: {
              _id: string; code: string; title: string; subtitle?: string; desktopImageUrl: string; mobileImageUrl?: string;
              targetPortal: string; displayPosition: string; displayPriority: number; impressions: number; clicks: number;
              lifecycleStatus: string; ctaText?: string; ctaDestination: string;
            }) => {
              const ctr = b.impressions > 0 ? ((b.clicks / b.impressions) * 100).toFixed(2) : '0.00';
              return (
                <Card key={b._id} className="overflow-hidden flex flex-col justify-between">
                  <div>
                    <img src={b.desktopImageUrl} alt={b.title} className="w-full h-36 object-cover bg-slate-100" />
                    <div className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-blue-700">{b.code}</span>
                        <div className="flex gap-1">
                          <Badge tone="blue">{b.targetPortal}</Badge>
                          <Badge tone={statusTone(b.lifecycleStatus)}>{statusLabel(b.lifecycleStatus)}</Badge>
                        </div>
                      </div>
                      <h4 className="font-extrabold text-sm text-slate-900">{b.title}</h4>
                      {b.subtitle && <p className="text-slate-600 line-clamp-2">{b.subtitle}</p>}
                      <p className="text-[11px] text-slate-500">{b.displayPosition} • #{b.displayPriority}</p>
                      <p className="text-[11px] font-bold text-slate-700">{isHindi ? 'दृश्य' : 'Impr.'}: {b.impressions} • {isHindi ? 'क्लिक' : 'Clicks'}: {b.clicks} • CTR: {ctr}%</p>
                    </div>
                  </div>
                  <div className="p-3 border-t flex flex-wrap gap-1.5 bg-slate-50">
                    <Button size="sm" variant="outline" onClick={() => setBannerPreview(b)}>
                      <Eye className="w-3 h-3 mr-1" /> {p('actions.preview')}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void changeStatus('banners', b._id, b.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                      {b.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void changeStatus('banners', b._id, 'archive')}>
                      <Archive className="w-3 h-3 text-rose-600" />
                    </Button>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* 9-12. UNIFIED LIFECYCLE TABLES (ACTIVE / SCHEDULED / EXPIRED / DRAFT) */}
      {Boolean(lifecycleTarget) && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p('filters.searchCode')} className="w-full pl-9 pr-3 py-1.5 text-xs border rounded-xl" />
            </div>
            <Badge tone={statusTone(lifecycleTarget)}>{statusLabel(lifecycleTarget)}</Badge>
          </Card>

          <Card className="p-4 overflow-x-auto">
            {(campaignsQ.data || []).length === 0 ? (
              <EmptyState title={p('empty.noCampaigns')} description={p('empty.noCampaignsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{p('cols.code')}</th>
                    <th className="pr-3">{p('cols.name')}</th>
                    <th className="pr-3">{p('cols.type')}</th>
                    <th className="pr-3">{p('cols.usage')}</th>
                    <th className="pr-3">{p('cols.validity')}</th>
                    <th className="pr-3">{p('cols.status')}</th>
                    <th>{p('cols.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {campaignsQ.data.map((r: {
                    _id: string; kind: string; code: string; name: string; usedCount: number | null;
                    startsAt: string; endsAt: string; lifecycleStatus: string;
                  }) => {
                    const ep = kindToEndpointPrefix(r.kind);
                    return (
                      <tr key={`${r.kind}:${r._id}`}>
                        <td className="py-2.5 pr-3 font-black text-blue-700">{r.code}</td>
                        <td className="pr-3 font-semibold">{r.name}</td>
                        <td className="pr-3">{p(`types.${r.kind}`)}</td>
                        <td className="pr-3 font-bold">{r.usedCount === null ? <span className="text-slate-400">N/A</span> : r.usedCount}</td>
                        <td className="pr-3 text-[11px] text-slate-500">{formatDateIST(r.startsAt)} → {formatDateIST(r.endsAt)}</td>
                        <td className="pr-3"><Badge tone={statusTone(r.lifecycleStatus)}>{statusLabel(r.lifecycleStatus)}</Badge></td>
                        <td>
                          <div className="flex gap-1">
                            {r.lifecycleStatus !== 'active' && r.lifecycleStatus !== 'expired' && (
                              <Button size="sm" variant="outline" onClick={() => void changeStatus(ep, r._id, 'activate')}>
                                {p('actions.activate')}
                              </Button>
                            )}
                            {r.lifecycleStatus === 'active' && (
                              <Button size="sm" variant="outline" onClick={() => void changeStatus(ep, r._id, 'pause')}>
                                {p('actions.pause')}
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" onClick={() => void changeStatus(ep, r._id, 'archive')}>
                              <Archive className="w-3.5 h-3.5 text-rose-600" />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 13. PROMOTION ANALYTICS */}
      {tab === 'b2b-promo-analytics' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center">
            <select value={campaignTypeFilter} onChange={(e) => setCampaignTypeFilter(e.target.value)} className="px-3 py-1.5 text-xs border rounded-xl bg-white">
              <option value="all">{p('filters.allTypes')}</option>
              <option value="wholesale_coupon">{p('types.coupon')}</option>
              <option value="bulk_discount">{p('types.bulk_discount')}</option>
              <option value="retailer_offer">{p('types.retailer_offer')}</option>
              <option value="product_promotion">{p('types.product_promotion')}</option>
              <option value="category_offer">{p('types.category_offer')}</option>
              <option value="flash_sale">{p('types.flash_sale')}</option>
              <option value="banner">{p('types.banner')}</option>
            </select>
            <input value={pincodeFilter} onChange={(e) => setPincodeFilter(e.target.value)} placeholder="PIN (6 digits)" className="px-3 py-1.5 text-xs border rounded-xl w-32" />
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1.5 text-xs border rounded-xl" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1.5 text-xs border rounded-xl" />
          </Card>

          <Card className="p-4 overflow-x-auto">
            {(analyticsQ.data?.campaigns || []).length === 0 ? (
              <EmptyState title={p('empty.noAnalytics')} description={p('empty.noAnalyticsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{isHindi ? 'अभियान' : 'Campaign'}</th>
                    <th className="pr-3">{p('cols.type')}</th>
                    <th className="pr-3">{isHindi ? 'लक्षित खुदरा/थोक' : 'Ret / WS Targeted'}</th>
                    <th className="pr-3">{isHindi ? 'दृश्य / क्लिक' : 'Impr. / Clicks'}</th>
                    <th className="pr-3">{isHindi ? 'रिडेम्पशन' : 'Redemptions'}</th>
                    <th className="pr-3">{isHindi ? 'मात्रा बिका' : 'Qty Sold'}</th>
                    <th className="pr-3">{isHindi ? 'B2B ऑर्डर' : 'B2B Orders'}</th>
                    <th className="pr-3">{isHindi ? 'सकल मूल्य' : 'Gross Value'}</th>
                    <th className="pr-3">{isHindi ? 'दी गई छूट' : 'Discount'}</th>
                    <th className="pr-3">{isHindi ? 'शुद्ध मूल्य' : 'Net Value'}</th>
                    <th>{isHindi ? 'रूपांतरण' : 'Conv.'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {analyticsQ.data.campaigns.map((r: {
                    campaignId: string; code: string; campaignName: string; promotionType: string;
                    targetRetailersCount: number; targetWholesalersCount: number;
                    impressions: number | null; clicks: number | null; couponRedemptions: number | null;
                    quantitySoldThroughPromotion: number; b2bOrdersGenerated: number;
                    grossOrderValuePaise: number; totalDiscountGivenPaise: number; netOrderValuePaise: number; conversionRatePct: number | null;
                  }) => (
                    <tr key={`${r.promotionType}:${r.campaignId}`}>
                      <td className="py-2 pr-3 font-bold">{r.campaignName} <span className="text-blue-700 font-mono">({r.code})</span></td>
                      <td className="pr-3">{r.promotionType}</td>
                      <td className="pr-3">{r.targetRetailersCount} / {r.targetWholesalersCount}</td>
                      <td className="pr-3">{r.impressions ?? 'N/A'} / {r.clicks ?? 'N/A'}</td>
                      <td className="pr-3">{r.couponRedemptions === null ? <span className="text-slate-400">N/A</span> : r.couponRedemptions}</td>
                      <td className="pr-3 font-bold">{r.quantitySoldThroughPromotion}</td>
                      <td className="pr-3 font-bold">{r.b2bOrdersGenerated}</td>
                      <td className="pr-3">{formatINR(r.grossOrderValuePaise)}</td>
                      <td className="pr-3 text-rose-700">{formatINR(r.totalDiscountGivenPaise)}</td>
                      <td className="pr-3 font-black text-emerald-700">{formatINR(r.netOrderValuePaise)}</td>
                      <td>{r.conversionRatePct === null ? <span className="text-slate-400">N/A</span> : `${r.conversionRatePct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 14. B2B PROMOTION SETTINGS */}
      {tab === 'b2b-promo-settings' && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-extrabold text-slate-900">{p('sections.globalSettings')}</h3>
          <div className="space-y-3 text-xs">
            {[
              { key: 'allowCouponWithBulkDiscounts', label: p('settingsLabels.allowCouponWithBulkDiscounts') },
              { key: 'allowCouponWithCategoryOffers', label: p('settingsLabels.allowCouponWithCategoryOffers') },
              { key: 'allowFlashSaleWithCoupon', label: p('settingsLabels.allowFlashSaleWithCoupon') },
              { key: 'allowStackWithContractPricing', label: p('settingsLabels.allowStackWithContractPricing') },
              { key: 'autoLifecycleSyncEnabled', label: p('settingsLabels.autoLifecycleSyncEnabled') },
            ].map((item) => (
              <label key={item.key} className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border">
                <span className="font-bold text-slate-800">{item.label}</span>
                <input
                  type="checkbox"
                  checked={Boolean(effectiveSettings[item.key])}
                  onChange={(e) => setSettingsForm({ ...effectiveSettings, [item.key]: e.target.checked })}
                />
              </label>
            ))}
            <div>
              <label className="font-bold text-slate-600 block mb-1">{p('settingsLabels.maxCombinedB2BDiscountPct')}</label>
              <input
                type="number"
                value={Number(effectiveSettings.maxCombinedB2BDiscountPct ?? 50)}
                onChange={(e) => setSettingsForm({ ...effectiveSettings, maxCombinedB2BDiscountPct: Number(e.target.value) })}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <Button
              onClick={async () => {
                try {
                  await api.put('/admin/b2b-promotions/settings', {
                    allowCouponWithBulkDiscounts: Boolean(effectiveSettings.allowCouponWithBulkDiscounts),
                    allowCouponWithCategoryOffers: Boolean(effectiveSettings.allowCouponWithCategoryOffers),
                    allowFlashSaleWithCoupon: Boolean(effectiveSettings.allowFlashSaleWithCoupon),
                    allowStackWithContractPricing: Boolean(effectiveSettings.allowStackWithContractPricing),
                    autoLifecycleSyncEnabled: Boolean(effectiveSettings.autoLifecycleSyncEnabled),
                    maxCombinedB2BDiscountPct: Number(effectiveSettings.maxCombinedB2BDiscountPct ?? 50),
                  });
                  setSettingsForm(null);
                  invalidateAll();
                  onNotify(p('messages.settingsSaved'));
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {p('actions.saveSettings')}
            </Button>
          </div>
        </Card>
      )}

      {/* =================================================================== */}
      {/* MODALS */}
      {/* =================================================================== */}
      {bannerPreview && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold">{p('actions.preview')} ({previewMode})</h3>
              <div className="flex gap-1.5">
                <Button size="sm" variant={previewMode === 'desktop' ? 'primary' : 'outline'} onClick={() => setPreviewMode('desktop')}>Desktop</Button>
                <Button size="sm" variant={previewMode === 'mobile' ? 'primary' : 'outline'} onClick={() => setPreviewMode('mobile')}>Mobile</Button>
                <Button size="sm" variant="ghost" onClick={() => setBannerPreview(null)}>Close</Button>
              </div>
            </div>
            <div className={`mx-auto rounded-2xl overflow-hidden border bg-white shadow ${previewMode === 'mobile' ? 'max-w-[340px]' : 'w-full'}`}>
              <img
                src={previewMode === 'mobile' && bannerPreview.mobileImageUrl ? bannerPreview.mobileImageUrl : bannerPreview.desktopImageUrl}
                alt={bannerPreview.title}
                className="w-full h-48 object-cover"
              />
              <div className="p-4 flex items-center justify-between gap-3">
                <div>
                  <h4 className="font-black text-base text-slate-900">{bannerPreview.title}</h4>
                  {bannerPreview.subtitle && <p className="text-slate-600">{bannerPreview.subtitle}</p>}
                </div>
                <span className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">{bannerPreview.ctaText || 'Explore'}</span>
              </div>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'coupon' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createCoupon')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} placeholder="Code (e.g. B2BSAVE10)" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <select value={couponForm.couponType} onChange={(e) => setCouponForm({ ...couponForm, couponType: e.target.value as typeof couponForm.couponType })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="wholesale_order">Wholesale Order Coupon</option>
                <option value="bulk_tier">Bulk Tier Coupon</option>
                <option value="supplier_specific">Supplier Specific</option>
                <option value="category_specific">Category Specific</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={couponForm.name} onChange={(e) => setCouponForm({ ...couponForm, name: e.target.value })} placeholder="Coupon Name (EN)" className="px-3 py-2 border rounded-xl" />
              <input value={couponForm.nameHi} onChange={(e) => setCouponForm({ ...couponForm, nameHi: e.target.value })} placeholder="Coupon Name (HI)" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <select value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'percentage' | 'flat' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">% Off</option>
                <option value="flat">Flat ₹ Off</option>
              </select>
              <input type="number" value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} placeholder={couponForm.discountType === 'percentage' ? '% (e.g. 10)' : 'Flat ₹'} className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.maxDiscountRupees} onChange={(e) => setCouponForm({ ...couponForm, maxDiscountRupees: e.target.value })} placeholder="Max Discount ₹" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.minPurchaseRupees} onChange={(e) => setCouponForm({ ...couponForm, minPurchaseRupees: e.target.value })} placeholder="Min Purchase ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <input type="number" value={couponForm.minOrderQty} onChange={(e) => setCouponForm({ ...couponForm, minOrderQty: e.target.value })} placeholder="Min Order Qty" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.usageLimit} onChange={(e) => setCouponForm({ ...couponForm, usageLimit: e.target.value })} placeholder="Total Limit" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.perRetailerLimit} onChange={(e) => setCouponForm({ ...couponForm, perRetailerLimit: e.target.value })} placeholder="Per Retailer" className="px-2 py-2 border rounded-xl" />
              <input value={couponForm.pincodesCsv} onChange={(e) => setCouponForm({ ...couponForm, pincodesCsv: e.target.value })} placeholder="Pincodes CSV" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={couponForm.wholesalerScope} onChange={(e) => setCouponForm({ ...couponForm, wholesalerScope: e.target.value as 'all' | 'selected' })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="all">All Approved Wholesalers</option>
                <option value="selected">Selected Wholesalers Only</option>
              </select>
              <select value={couponForm.retailerScope} onChange={(e) => setCouponForm({ ...couponForm, retailerScope: e.target.value as 'all' | 'selected' })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="all">All Approved Retailers & B2B Buyers</option>
                <option value="selected">Selected Retailers Only</option>
              </select>
            </div>
            {couponForm.wholesalerScope === 'selected' && (
              <div className="max-h-24 overflow-y-auto border rounded-xl p-2 grid grid-cols-2 gap-1">
                {lookups.wholesalers.map((w: { _id: string; companyName: string }) => (
                  <label key={w._id} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={couponForm.targetWholesalerIds.includes(w._id)} onChange={() => setCouponForm({ ...couponForm, targetWholesalerIds: toggleInArray(couponForm.targetWholesalerIds, w._id) })} />
                    <span>{w.companyName}</span>
                  </label>
                ))}
              </div>
            )}
            {couponForm.retailerScope === 'selected' && (
              <div className="max-h-24 overflow-y-auto border rounded-xl p-2 grid grid-cols-2 gap-1">
                {lookups.retailers.map((r: { userId: string; label: string }) => (
                  <label key={r.userId} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={couponForm.targetRetailerIds.includes(r.userId)} onChange={() => setCouponForm({ ...couponForm, targetRetailerIds: toggleInArray(couponForm.targetRetailerIds, r.userId) })} />
                    <span>{r.label}</span>
                  </label>
                ))}
              </div>
            )}
            <div className="grid grid-cols-3 gap-2">
              <input type="datetime-local" value={couponForm.startsAt} onChange={(e) => setCouponForm({ ...couponForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={couponForm.endsAt} onChange={(e) => setCouponForm({ ...couponForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <select value={couponForm.lifecycleStatus} onChange={(e) => setCouponForm({ ...couponForm, lifecycleStatus: e.target.value as typeof couponForm.lifecycleStatus })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="active">Active</option>
                <option value="scheduled">Scheduled</option>
                <option value="draft">Draft</option>
              </select>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const isPct = couponForm.discountType === 'percentage';
                    await api.post('/admin/b2b-promotions/coupons', {
                      ...couponForm,
                      discountValue: Math.round(Number(couponForm.discountValue) * 100),
                      maxDiscountPaise: couponForm.maxDiscountRupees ? Math.round(Number(couponForm.maxDiscountRupees) * 100) : undefined,
                      minPurchasePaise: Math.round(Number(couponForm.minPurchaseRupees || 0) * 100),
                      minProductQty: Number(couponForm.minProductQty) || 0,
                      minOrderQty: Number(couponForm.minOrderQty) || 0,
                      usageLimit: Number(couponForm.usageLimit) || 500,
                      perRetailerLimit: Number(couponForm.perRetailerLimit) || 5,
                      perWholesalerLimit: Number(couponForm.perWholesalerLimit) || 250,
                      targetPincodes: couponForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(couponForm.startsAt).toISOString(),
                      endsAt: new Date(couponForm.endsAt).toISOString(),
                      description: isPct ? `${couponForm.discountValue}% off wholesale order` : `₹${couponForm.discountValue} flat off wholesale`,
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Wholesale Coupon
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'bulk_discount' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createBulk')}</h3>
            <div className="grid grid-cols-3 gap-2">
              <input value={bulkForm.code} onChange={(e) => setBulkForm({ ...bulkForm, code: e.target.value.toUpperCase() })} placeholder="Rule Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={bulkForm.name} onChange={(e) => setBulkForm({ ...bulkForm, name: e.target.value })} placeholder="Rule Name (EN)" className="px-3 py-2 border rounded-xl" />
              <select value={bulkForm.scope} onChange={(e) => setBulkForm({ ...bulkForm, scope: e.target.value as typeof bulkForm.scope })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="product">Single Wholesale SKU</option>
                <option value="category">Category Wide</option>
                <option value="all_wholesale">All Wholesale SKUs</option>
              </select>
            </div>
            {bulkForm.scope === 'product' && (
              <select value={bulkForm.productId} onChange={(e) => setBulkForm({ ...bulkForm, productId: e.target.value })} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="">Select Wholesale Product</option>
                {lookups.products.map((pr: { _id: string; name: string; sku: string; wholesalePricePaise?: number }) => (
                  <option key={pr._id} value={pr._id}>{pr.name} ({pr.sku})</option>
                ))}
              </select>
            )}
            {bulkForm.scope === 'category' && (
              <select value={bulkForm.categoryId} onChange={(e) => setBulkForm({ ...bulkForm, categoryId: e.target.value })} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="">Select Category</option>
                {lookups.categories.map((c: { _id: string; name: string }) => (
                  <option key={c._id} value={c._id}>{c.name}</option>
                ))}
              </select>
            )}
            <div className="grid grid-cols-3 gap-2">
              <input value={bulkForm.applicableUnit} onChange={(e) => setBulkForm({ ...bulkForm, applicableUnit: e.target.value })} placeholder="Unit (bag/box/kg)" className="px-2 py-2 border rounded-xl" />
              <input value={bulkForm.packagingType} onChange={(e) => setBulkForm({ ...bulkForm, packagingType: e.target.value })} placeholder="Packaging Type" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={bulkForm.unitConversionFactor} onChange={(e) => setBulkForm({ ...bulkForm, unitConversionFactor: e.target.value })} placeholder="Conversion Factor (1)" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="space-y-2 border rounded-xl p-3 bg-slate-50">
              <div className="flex items-center justify-between">
                <span className="font-bold">Quantity Slabs (Non-Overlapping)</span>
                <Button size="sm" variant="outline" onClick={() => setBulkForm({ ...bulkForm, slabs: [...bulkForm.slabs, { minQty: '50', maxQty: '', discountType: 'percentage', discountValue: '15' }] })}>
                  <Plus className="w-3 h-3 mr-1" /> Add Slab
                </Button>
              </div>
              {bulkForm.slabs.map((sl, idx) => (
                <div key={idx} className="grid grid-cols-5 gap-2 items-center">
                  <input type="number" value={sl.minQty} onChange={(e) => { const n = [...bulkForm.slabs]; n[idx].minQty = e.target.value; setBulkForm({ ...bulkForm, slabs: n }); }} placeholder="Min Qty" className="px-2 py-1.5 border rounded-lg bg-white" />
                  <input type="number" value={sl.maxQty} onChange={(e) => { const n = [...bulkForm.slabs]; n[idx].maxQty = e.target.value; setBulkForm({ ...bulkForm, slabs: n }); }} placeholder="Max Qty (empty=∞)" className="px-2 py-1.5 border rounded-lg bg-white" />
                  <select value={sl.discountType} onChange={(e) => { const n = [...bulkForm.slabs]; n[idx].discountType = e.target.value as 'percentage' | 'flat'; setBulkForm({ ...bulkForm, slabs: n }); }} className="px-2 py-1.5 border rounded-lg bg-white">
                    <option value="percentage">% Off</option>
                    <option value="flat">Flat ₹ Off</option>
                  </select>
                  <input type="number" value={sl.discountValue} onChange={(e) => { const n = [...bulkForm.slabs]; n[idx].discountValue = e.target.value; setBulkForm({ ...bulkForm, slabs: n }); }} placeholder="Value" className="px-2 py-1.5 border rounded-lg bg-white" />
                  {bulkForm.slabs.length > 1 && (
                    <Button size="sm" variant="ghost" onClick={() => setBulkForm({ ...bulkForm, slabs: bulkForm.slabs.filter((_, i) => i !== idx) })}>
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={bulkForm.startsAt} onChange={(e) => setBulkForm({ ...bulkForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={bulkForm.endsAt} onChange={(e) => setBulkForm({ ...bulkForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/bulk-discounts', {
                      ...bulkForm,
                      productId: bulkForm.scope === 'product' ? bulkForm.productId || undefined : undefined,
                      categoryId: bulkForm.scope === 'category' ? bulkForm.categoryId || undefined : undefined,
                      unitConversionFactor: Number(bulkForm.unitConversionFactor) || 1,
                      targetPincodes: bulkForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      slabs: bulkForm.slabs.map((s) => ({
                        minQty: Number(s.minQty),
                        maxQty: s.maxQty ? Number(s.maxQty) : undefined,
                        discountType: s.discountType,
                        discountValue: Math.round(Number(s.discountValue) * 100),
                      })),
                      startsAt: new Date(bulkForm.startsAt).toISOString(),
                      endsAt: new Date(bulkForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Bulk Discount Rule
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'retailer_offer' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createRetailerOffer')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={retailerOfferForm.code} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, code: e.target.value.toUpperCase() })} placeholder="Offer Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={retailerOfferForm.name} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, name: e.target.value })} placeholder="Offer Name" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={retailerOfferForm.discountType} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, discountType: e.target.value as typeof retailerOfferForm.discountType })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">% Off</option>
                <option value="flat">Flat ₹ Off</option>
                <option value="negotiated_price">Negotiated Price ₹</option>
              </select>
              {retailerOfferForm.discountType === 'negotiated_price' ? (
                <input type="number" value={retailerOfferForm.negotiatedPriceRupees} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, negotiatedPriceRupees: e.target.value })} placeholder="Negotiated Unit Price ₹" className="px-2 py-2 border rounded-xl" />
              ) : (
                <input type="number" value={retailerOfferForm.discountValue} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, discountValue: e.target.value })} placeholder="Value" className="px-2 py-2 border rounded-xl" />
              )}
              <input type="number" value={retailerOfferForm.minPurchaseRupees} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, minPurchaseRupees: e.target.value })} placeholder="Min Order ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <div>
              <p className="font-bold mb-1">Target Retailers / Business Buyers</p>
              <div className="max-h-28 overflow-y-auto border rounded-xl p-2 grid grid-cols-2 gap-1">
                {lookups.retailers.map((r: { userId: string; label: string }) => (
                  <label key={r.userId} className="flex items-center gap-1.5">
                    <input type="checkbox" checked={retailerOfferForm.retailerIds.includes(r.userId)} onChange={() => setRetailerOfferForm({ ...retailerOfferForm, retailerIds: toggleInArray(retailerOfferForm.retailerIds, r.userId) })} />
                    <span>{r.label}</span>
                  </label>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={retailerOfferForm.startsAt} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={retailerOfferForm.endsAt} onChange={(e) => setRetailerOfferForm({ ...retailerOfferForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/retailer-offers', {
                      ...retailerOfferForm,
                      discountValue: Math.round(Number(retailerOfferForm.discountValue || 0) * 100),
                      negotiatedPricePaise: retailerOfferForm.discountType === 'negotiated_price' ? Math.round(Number(retailerOfferForm.negotiatedPriceRupees) * 100) : undefined,
                      minPurchasePaise: Math.round(Number(retailerOfferForm.minPurchaseRupees || 0) * 100),
                      minQuantity: Number(retailerOfferForm.minQuantity) || 1,
                      maxDiscountPaise: retailerOfferForm.maxDiscountRupees ? Math.round(Number(retailerOfferForm.maxDiscountRupees) * 100) : undefined,
                      usageLimit: Number(retailerOfferForm.usageLimit) || 250,
                      targetPincodes: retailerOfferForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(retailerOfferForm.startsAt).toISOString(),
                      endsAt: new Date(retailerOfferForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Retailer Offer
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'product_promotion' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createProductPromo')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={prodPromoForm.code} onChange={(e) => setProdPromoForm({ ...prodPromoForm, code: e.target.value.toUpperCase() })} placeholder="Promo Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={prodPromoForm.name} onChange={(e) => setProdPromoForm({ ...prodPromoForm, name: e.target.value })} placeholder="Promotion Title" className="px-3 py-2 border rounded-xl" />
            </div>
            <select
              value={prodPromoForm.productId}
              onChange={(e) => {
                const pr = lookups.products.find((x: { _id: string; sellerId: string }) => x._id === e.target.value);
                setProdPromoForm({ ...prodPromoForm, productId: e.target.value, wholesalerId: pr ? String(pr.sellerId) : '' });
              }}
              className="w-full px-3 py-2 border rounded-xl bg-white"
            >
              <option value="">Select Wholesale Product</option>
              {lookups.products.map((pr: { _id: string; name: string; sku: string; wholesalePricePaise?: number }) => (
                <option key={pr._id} value={pr._id}>
                  {pr.name} ({pr.sku}) — ₹{((pr.wholesalePricePaise || 0) / 100).toFixed(0)}
                </option>
              ))}
            </select>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={prodPromoForm.promotionalPriceRupees} onChange={(e) => setProdPromoForm({ ...prodPromoForm, promotionalPriceRupees: e.target.value })} placeholder="Promo Price ₹" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={prodPromoForm.totalPromoStock} onChange={(e) => setProdPromoForm({ ...prodPromoForm, totalPromoStock: e.target.value })} placeholder="Total Promo Stock" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={prodPromoForm.minPurchaseQty} onChange={(e) => setProdPromoForm({ ...prodPromoForm, minPurchaseQty: e.target.value })} placeholder="Min Qty" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={prodPromoForm.startsAt} onChange={(e) => setProdPromoForm({ ...prodPromoForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={prodPromoForm.endsAt} onChange={(e) => setProdPromoForm({ ...prodPromoForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/product-promotions', {
                      ...prodPromoForm,
                      promotionalPricePaise: Math.round(Number(prodPromoForm.promotionalPriceRupees) * 100),
                      minPurchaseQty: Number(prodPromoForm.minPurchaseQty) || 1,
                      maxPurchaseQty: Number(prodPromoForm.maxPurchaseQty) || 1000,
                      totalPromoStock: Number(prodPromoForm.totalPromoStock) || 50,
                      targetPincodes: prodPromoForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(prodPromoForm.startsAt).toISOString(),
                      endsAt: new Date(prodPromoForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Product Promotion
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'category_offer' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createCategoryOffer')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={catOfferForm.code} onChange={(e) => setCatOfferForm({ ...catOfferForm, code: e.target.value.toUpperCase() })} placeholder="Offer Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={catOfferForm.name} onChange={(e) => setCatOfferForm({ ...catOfferForm, name: e.target.value })} placeholder="Offer Title" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="max-h-28 overflow-y-auto border rounded-xl p-2 grid grid-cols-2 gap-1">
              {lookups.categories.map((c: { _id: string; name: string }) => (
                <label key={c._id} className="flex items-center gap-1.5">
                  <input type="checkbox" checked={catOfferForm.categoryIds.includes(c._id)} onChange={() => setCatOfferForm({ ...catOfferForm, categoryIds: toggleInArray(catOfferForm.categoryIds, c._id) })} />
                  <span>{c.name}</span>
                </label>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={catOfferForm.discountType} onChange={(e) => setCatOfferForm({ ...catOfferForm, discountType: e.target.value as 'percentage' | 'flat' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">% Off</option>
                <option value="flat">Flat ₹ Off</option>
              </select>
              <input type="number" value={catOfferForm.discountValue} onChange={(e) => setCatOfferForm({ ...catOfferForm, discountValue: e.target.value })} placeholder="Discount" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={catOfferForm.minPurchaseRupees} onChange={(e) => setCatOfferForm({ ...catOfferForm, minPurchaseRupees: e.target.value })} placeholder="Min Order ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={catOfferForm.startsAt} onChange={(e) => setCatOfferForm({ ...catOfferForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={catOfferForm.endsAt} onChange={(e) => setCatOfferForm({ ...catOfferForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/category-offers', {
                      ...catOfferForm,
                      discountValue: Math.round(Number(catOfferForm.discountValue) * 100),
                      minPurchasePaise: Math.round(Number(catOfferForm.minPurchaseRupees || 0) * 100),
                      minQuantity: Number(catOfferForm.minQuantity) || 1,
                      maxDiscountPaise: catOfferForm.maxDiscountRupees ? Math.round(Number(catOfferForm.maxDiscountRupees) * 100) : undefined,
                      targetPincodes: catOfferForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(catOfferForm.startsAt).toISOString(),
                      endsAt: new Date(catOfferForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Category Offer
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'flash_sale' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createFlashSale')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={flashForm.code} onChange={(e) => setFlashForm({ ...flashForm, code: e.target.value.toUpperCase() })} placeholder="Flash Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={flashForm.name} onChange={(e) => setFlashForm({ ...flashForm, name: e.target.value })} placeholder="Flash Sale Title" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={flashForm.startsAt} onChange={(e) => setFlashForm({ ...flashForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={flashForm.endsAt} onChange={(e) => setFlashForm({ ...flashForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="space-y-2 border rounded-xl p-3 bg-slate-50">
              <div className="flex justify-between items-center">
                <span className="font-bold">Wholesale Flash SKUs</span>
                <Button size="sm" variant="outline" onClick={() => setFlashForm({ ...flashForm, products: [...flashForm.products, { productId: '', promotionalWholesalePriceRupees: '', totalPromoQty: '50', perRetailerLimit: '25' }] })}>
                  <Plus className="w-3 h-3 mr-1" /> Add SKU
                </Button>
              </div>
              {flashForm.products.map((row, idx) => (
                <div key={idx} className="grid grid-cols-4 gap-2">
                  <select value={row.productId} onChange={(e) => { const n = [...flashForm.products]; n[idx].productId = e.target.value; setFlashForm({ ...flashForm, products: n }); }} className="px-2 py-1.5 border rounded-lg bg-white col-span-2">
                    <option value="">Select Wholesale Product</option>
                    {lookups.products.map((pr: { _id: string; name: string; wholesalePricePaise?: number }) => (
                      <option key={pr._id} value={pr._id}>{pr.name} (₹{((pr.wholesalePricePaise || 0) / 100).toFixed(0)})</option>
                    ))}
                  </select>
                  <input type="number" value={row.promotionalWholesalePriceRupees} onChange={(e) => { const n = [...flashForm.products]; n[idx].promotionalWholesalePriceRupees = e.target.value; setFlashForm({ ...flashForm, products: n }); }} placeholder="Flash ₹" className="px-2 py-1.5 border rounded-lg bg-white" />
                  <input type="number" value={row.totalPromoQty} onChange={(e) => { const n = [...flashForm.products]; n[idx].totalPromoQty = e.target.value; setFlashForm({ ...flashForm, products: n }); }} placeholder="Stock Qty" className="px-2 py-1.5 border rounded-lg bg-white" />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/flash-sales', {
                      code: flashForm.code,
                      name: flashForm.name,
                      nameHi: flashForm.nameHi || undefined,
                      wholesalerId: flashForm.wholesalerId || undefined,
                      targetPincodes: flashForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(flashForm.startsAt).toISOString(),
                      endsAt: new Date(flashForm.endsAt).toISOString(),
                      lifecycleStatus: flashForm.lifecycleStatus,
                      products: flashForm.products
                        .filter((r) => r.productId && Number(r.promotionalWholesalePriceRupees) > 0)
                        .map((r) => ({
                          productId: r.productId,
                          promotionalWholesalePricePaise: Math.round(Number(r.promotionalWholesalePriceRupees) * 100),
                          totalPromoQty: Number(r.totalPromoQty) || 50,
                          perRetailerLimit: Number(r.perRetailerLimit) || 25,
                        })),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Launch B2B Flash Sale
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'banner' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createBanner')}</h3>
            <div className="grid grid-cols-3 gap-2">
              <input value={bannerForm.code} onChange={(e) => setBannerForm({ ...bannerForm, code: e.target.value.toUpperCase() })} placeholder="Banner Code" className="px-2 py-2 border rounded-xl font-bold uppercase" />
              <select value={bannerForm.targetPortal} onChange={(e) => setBannerForm({ ...bannerForm, targetPortal: e.target.value as 'retailer' | 'wholesaler' | 'both' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="both">Both Retailer & Wholesaler</option>
                <option value="retailer">Retailer / B2B Buyer Only</option>
                <option value="wholesaler">Wholesaler Portal Only</option>
              </select>
              <select value={bannerForm.displayPosition} onChange={(e) => setBannerForm({ ...bannerForm, displayPosition: e.target.value as typeof bannerForm.displayPosition })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="hero">Hero Banner</option>
                <option value="top_strip">Top Strip</option>
                <option value="mid_banner">Mid Banner</option>
                <option value="flash_section">Flash Section</option>
                <option value="checkout_banner">Checkout Banner</option>
              </select>
            </div>
            <input value={bannerForm.title} onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })} placeholder="Banner Title" className="w-full px-3 py-2 border rounded-xl" />
            <input value={bannerForm.subtitle} onChange={(e) => setBannerForm({ ...bannerForm, subtitle: e.target.value })} placeholder="Subtitle" className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex gap-2">
              <input value={bannerForm.desktopImageUrl} onChange={(e) => setBannerForm({ ...bannerForm, desktopImageUrl: e.target.value })} placeholder="Desktop Image URL" className="flex-1 px-3 py-2 border rounded-xl" />
              <label className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 cursor-pointer font-bold inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" /> Upload
                <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void handleImageUpload(e.target.files[0], (url) => setBannerForm({ ...bannerForm, desktopImageUrl: url }))} />
              </label>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={bannerForm.ctaText} onChange={(e) => setBannerForm({ ...bannerForm, ctaText: e.target.value })} placeholder="CTA Text" className="px-3 py-2 border rounded-xl" />
              <input value={bannerForm.ctaDestination} onChange={(e) => setBannerForm({ ...bannerForm, ctaDestination: e.target.value })} placeholder="/b2b" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={bannerForm.startsAt} onChange={(e) => setBannerForm({ ...bannerForm, startsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
              <input type="datetime-local" value={bannerForm.endsAt} onChange={(e) => setBannerForm({ ...bannerForm, endsAt: e.target.value })} className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/b2b-promotions/banners', {
                      ...bannerForm,
                      displayPriority: Number(bannerForm.displayPriority) || 10,
                      targetPincodes: bannerForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(bannerForm.startsAt).toISOString(),
                      endsAt: new Date(bannerForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Publish B2B Banner
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
