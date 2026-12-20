import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Archive,
  Award,
  BarChart3,
  Bell,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileEdit,
  Gift,
  Image as ImageIcon,
  Layers,
  PauseCircle,
  Percent,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Send,
  Settings,
  Sliders,
  Sparkles,
  Tag,
  TrendingUp,
  Upload,
  Users,
  Zap,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const CUSTOMER_PROMO_SIDEBAR_TABS = new Set([
  'cust-promo-dashboard',
  'cust-promo-coupons',
  'cust-promo-discount-rules',
  'cust-promo-flash-sales',
  'cust-promo-banners',
  'cust-promo-referrals',
  'cust-promo-loyalty',
  'cust-promo-notifications',
  'cust-promo-active',
  'cust-promo-scheduled',
  'cust-promo-expired',
  'cust-promo-draft',
  'cust-promo-analytics',
  'cust-promo-settings',
]);

function statusTone(s?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (s === 'active' || s === 'sent' || s === 'rewarded') return 'green';
  if (s === 'scheduled' || s === 'sending') return 'blue';
  if (s === 'paused' || s === 'draft' || s === 'partially_failed') return 'amber';
  if (s === 'expired' || s === 'cancelled' || s === 'failed' || s === 'reversed') return 'red';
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

export function AdminCustomerPromotions({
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
  const p = (k: string) => t(`admin:customerPromos.${k}`);
  const statusLabel = (s?: string) => (s ? t(`admin:customerPromos.statuses.${s}`, { defaultValue: s }) : '—');

  // Shared filter state
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [campaignTypeFilter, setCampaignTypeFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [pincodeFilter, setPincodeFilter] = useState('');

  // Modal states
  const [showModal, setShowModal] = useState<
    null | 'coupon' | 'rule' | 'flash' | 'banner' | 'referral' | 'loyalty' | 'notification' | 'loyalty_adjust'
  >(null);
  const [bannerPreviewItem, setBannerPreviewItem] = useState<{
    title: string;
    subtitle?: string;
    desktopImageUrl: string;
    mobileImageUrl?: string;
    ctaText?: string;
  } | null>(null);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [couponDetailId, setCouponDetailId] = useState<string | null>(null);

  const dates = useMemo(defaultStartEnd, []);

  // Form states
  const [couponForm, setCouponForm] = useState({
    code: '',
    title: '',
    titleHi: '',
    description: '',
    internalRef: '',
    imageUrl: '',
    discountType: 'percentage' as 'flat' | 'percentage',
    discountValue: '1000',
    minOrderRupees: '199',
    maxDiscountRupees: '150',
    usageLimit: '500',
    perCustomerLimit: '2',
    validFrom: dates.start,
    validUntil: dates.end,
    audience: 'all',
    pincodesCsv: '',
    citiesCsv: '',
    firstOrderOnly: false,
    singleUse: false,
    stackable: false,
    priority: '100',
    applicableProductIds: [] as string[],
    applicableCategoryIds: [] as string[],
    excludedProductIds: [] as string[],
    excludedCategoryIds: [] as string[],
    applicablePaymentModes: [] as string[],
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [ruleForm, setRuleForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    ruleType: 'cart_value',
    discountType: 'percentage' as 'flat' | 'percentage',
    discountValue: '500',
    maxDiscountRupees: '200',
    minCartRupees: '499',
    minQuantity: '1',
    customerSegment: 'all',
    pincodesCsv: '',
    citiesCsv: '',
    targetBrandsCsv: '',
    priority: '50',
    stackable: true,
    stackWithCoupon: true,
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [flashForm, setFlashForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    bannerImageUrl: '',
    pincodesCsv: '',
    customerSegment: 'all',
    startsAt: dates.start,
    endsAt: dates.end,
    priority: '10',
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
    products: [{ productId: '', promotionalPriceRupees: '', totalPromoQty: '25', perCustomerLimit: '2' }],
  });

  const [bannerForm, setBannerForm] = useState({
    code: '',
    title: '',
    titleHi: '',
    subtitle: '',
    description: '',
    desktopImageUrl: '',
    mobileImageUrl: '',
    thumbnailUrl: '',
    ctaText: 'Shop Now',
    ctaTextHi: 'अभी खरीदें',
    ctaDestination: '/marketplace',
    linkedProductId: '',
    linkedCategoryId: '',
    linkedCouponCode: '',
    displayPosition: 'hero',
    displayPriority: '10',
    customerSegment: 'all',
    pincodesCsv: '',
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [referralForm, setReferralForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    rewardType: 'wallet_credit' as 'wallet_credit' | 'loyalty_points' | 'coupon',
    rewardValueType: 'flat' as 'flat' | 'percentage',
    referrerRewardValue: '50',
    referredRewardValue: '30',
    maxRewardRupees: '150',
    minQualifyingOrderRupees: '299',
    qualifyingAction: 'first_delivered_order' as 'first_delivered_order' | 'first_paid_order',
    maxReferralsPerCustomer: '25',
    totalUsageLimit: '5000',
    targetCustomerGroup: 'all',
    pincodesCsv: '',
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [loyaltyForm, setLoyaltyForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    description: '',
    pointsPerPurchase: '2',
    spendUnitRupees: '100',
    minOrderRupees: '199',
    pointValuePaise: '100',
    bonusPoints: '5',
    firstOrderBonusPoints: '25',
    expiryDays: '365',
    minRedemptionPoints: '25',
    maxRedemptionPerOrderPoints: '300',
    customerSegment: 'all',
    pincodesCsv: '',
    startsAt: dates.start,
    endsAt: dates.end,
    lifecycleStatus: 'active' as 'active' | 'scheduled' | 'draft' | 'paused',
  });

  const [notifForm, setNotifForm] = useState({
    code: '',
    campaignName: '',
    title: '',
    titleHi: '',
    message: '',
    messageHi: '',
    imageUrl: '',
    ctaText: 'Claim Offer',
    ctaDestination: '/marketplace',
    linkedCouponCode: '',
    channels: ['in_app'] as string[],
    targetCustomerGroup: 'all',
    pincodesCsv: '',
    scheduledAt: '',
  });

  const [adjustForm, setAdjustForm] = useState({ customerId: '', pointsDelta: '50', reason: '' });

  // Queries
  const lookupsQ = useQuery({
    queryKey: ['admin-promo-lookups'],
    queryFn: async () => (await api.get('/admin/customer-promotions/lookups')).data.data,
    staleTime: 60_000,
  });

  const dashboardQ = useQuery({
    queryKey: ['admin-promo-dashboard', range, fromDate, toDate, campaignTypeFilter],
    enabled: tab === 'cust-promo-dashboard',
    queryFn: async () =>
      (
        await api.get('/admin/customer-promotions/dashboard', {
          params: { range, from: fromDate || undefined, to: toDate || undefined, campaignType: campaignTypeFilter },
        })
      ).data.data,
  });

  const couponsQ = useQuery({
    queryKey: ['admin-promo-coupons', search, statusFilter],
    enabled: tab === 'cust-promo-coupons',
    queryFn: async () =>
      (
        await api.get('/admin/customer-promotions/coupons', {
          params: { search: search || undefined, status: statusFilter, limit: 100 },
        })
      ).data.data,
  });

  const couponDetailQ = useQuery({
    queryKey: ['admin-promo-coupon-detail', couponDetailId],
    enabled: Boolean(couponDetailId),
    queryFn: async () => (await api.get(`/admin/customer-promotions/coupons/${couponDetailId}`)).data.data,
  });

  const rulesQ = useQuery({
    queryKey: ['admin-promo-rules', search, statusFilter],
    enabled: tab === 'cust-promo-discount-rules',
    queryFn: async () =>
      (await api.get('/admin/customer-promotions/discount-rules', { params: { search: search || undefined, status: statusFilter } })).data.data,
  });

  const flashQ = useQuery({
    queryKey: ['admin-promo-flash-sales', statusFilter],
    enabled: tab === 'cust-promo-flash-sales',
    queryFn: async () => (await api.get('/admin/customer-promotions/flash-sales', { params: { status: statusFilter } })).data.data,
  });

  const bannersQ = useQuery({
    queryKey: ['admin-promo-banners', statusFilter],
    enabled: tab === 'cust-promo-banners',
    queryFn: async () => (await api.get('/admin/customer-promotions/banners', { params: { status: statusFilter } })).data.data,
  });

  const referralsQ = useQuery({
    queryKey: ['admin-promo-referrals'],
    enabled: tab === 'cust-promo-referrals',
    queryFn: async () => {
      const [camps, txns] = await Promise.all([
        api.get('/admin/customer-promotions/referrals/campaigns'),
        api.get('/admin/customer-promotions/referrals/transactions'),
      ]);
      return { campaigns: camps.data.data || [], transactions: txns.data.data?.items || [] };
    },
  });

  const loyaltyQ = useQuery({
    queryKey: ['admin-promo-loyalty'],
    enabled: tab === 'cust-promo-loyalty',
    queryFn: async () => {
      const [camps, ledger] = await Promise.all([
        api.get('/admin/customer-promotions/loyalty/campaigns'),
        api.get('/admin/customer-promotions/loyalty/ledger'),
      ]);
      return { campaigns: camps.data.data || [], accounts: ledger.data.data?.accounts || [], transactions: ledger.data.data?.transactions || [] };
    },
  });

  const notifsQ = useQuery({
    queryKey: ['admin-promo-notifs'],
    enabled: tab === 'cust-promo-notifications',
    queryFn: async () => (await api.get('/admin/customer-promotions/notifications')).data.data,
  });

  const lifecycleTarget =
    tab === 'cust-promo-active'
      ? 'active'
      : tab === 'cust-promo-scheduled'
      ? 'scheduled'
      : tab === 'cust-promo-expired'
      ? 'expired'
      : tab === 'cust-promo-draft'
      ? 'draft'
      : null;

  const campaignsQ = useQuery({
    queryKey: ['admin-promo-lifecycle', lifecycleTarget, search],
    enabled: Boolean(lifecycleTarget),
    queryFn: async () =>
      (
        await api.get('/admin/customer-promotions/campaigns', {
          params: { status: lifecycleTarget, search: search || undefined },
        })
      ).data.data,
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-promo-analytics', range, fromDate, toDate, campaignTypeFilter, pincodeFilter],
    enabled: tab === 'cust-promo-analytics',
    queryFn: async () =>
      (
        await api.get('/admin/customer-promotions/analytics', {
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
    queryKey: ['admin-promo-settings'],
    enabled: tab === 'cust-promo-settings',
    queryFn: async () => (await api.get('/admin/customer-promotions/settings')).data.data,
  });

  const [settingsForm, setSettingsForm] = useState<Record<string, unknown> | null>(null);
  const effectiveSettings = settingsForm || settingsQ.data || {};

  const invalidatePromoAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-promo-'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-sidebar-counts'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-coupons'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-rules'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-flash-sales'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-banners'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-referrals'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-loyalty'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-notifs'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-lifecycle'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-analytics'] });
    void qc.invalidateQueries({ queryKey: ['admin-promo-settings'] });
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

  const changeEntityStatus = async (
    endpointPrefix: string,
    id: string,
    action: 'activate' | 'pause' | 'cancel' | 'archive'
  ) => {
    try {
      await api.post(`/admin/customer-promotions/${endpointPrefix}/${id}/status`, { action });
      invalidatePromoAll();
      onNotify(p('messages.statusUpdated'));
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const downloadAnalytics = (format: 'csv' | 'excel') => {
    const qs = new URLSearchParams({
      format,
      range,
      ...(fromDate ? { from: fromDate } : {}),
      ...(toDate ? { to: toDate } : {}),
      ...(campaignTypeFilter !== 'all' ? { type: campaignTypeFilter } : {}),
      ...(pincodeFilter ? { pincode: pincodeFilter } : {}),
    }).toString();
    const apiBase = import.meta.env.VITE_API_BASE_URL?.trim() || '/api';
    window.open(`${apiBase}/admin/customer-promotions/analytics/export?${qs}`, '_blank');
  };

  const lookups = lookupsQ.data || { categories: [], products: [], brands: [], pincodes: [], customers: [] };

  // =========================================================================
  // RENDER BY TAB
  // =========================================================================
  return (
    <div className="space-y-5">
      {/* Header Control Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900">{p('title')}</h2>
          <p className="text-xs text-slate-500">{p('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={invalidatePromoAll}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> {p('actions.refresh')}
          </Button>
          {tab === 'cust-promo-coupons' && (
            <Button size="sm" onClick={() => setShowModal('coupon')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createCoupon')}
            </Button>
          )}
          {tab === 'cust-promo-discount-rules' && (
            <Button size="sm" onClick={() => setShowModal('rule')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createRule')}
            </Button>
          )}
          {tab === 'cust-promo-flash-sales' && (
            <Button size="sm" onClick={() => setShowModal('flash')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createFlashSale')}
            </Button>
          )}
          {tab === 'cust-promo-banners' && (
            <Button size="sm" onClick={() => setShowModal('banner')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createBanner')}
            </Button>
          )}
          {tab === 'cust-promo-referrals' && (
            <Button size="sm" onClick={() => setShowModal('referral')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createReferral')}
            </Button>
          )}
          {tab === 'cust-promo-loyalty' && (
            <>
              <Button size="sm" variant="outline" onClick={() => setShowModal('loyalty_adjust')}>
                <Sliders className="w-3.5 h-3.5 mr-1" /> {p('actions.adjustPoints')}
              </Button>
              <Button size="sm" onClick={() => setShowModal('loyalty')}>
                <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createLoyalty')}
              </Button>
            </>
          )}
          {tab === 'cust-promo-notifications' && (
            <Button size="sm" onClick={() => setShowModal('notification')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {p('actions.createNotification')}
            </Button>
          )}
          {tab === 'cust-promo-analytics' && (
            <>
              <Button size="sm" variant="outline" onClick={() => downloadAnalytics('csv')}>
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => downloadAnalytics('excel')}>
                <Download className="w-3.5 h-3.5 mr-1" /> Excel
              </Button>
            </>
          )}
        </div>
      </Card>

      {/* 1. PROMOTION DASHBOARD */}
      {tab === 'cust-promo-dashboard' && (
        <div className="space-y-5">
          <Card className="p-3.5 flex flex-wrap items-center gap-2">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                  range === r ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {r === 'all' ? p('filters.allTime') : r.toUpperCase()}
              </button>
            ))}
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2.5 py-1.5 text-xs border rounded-xl" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2.5 py-1.5 text-xs border rounded-xl" />
            <select value={campaignTypeFilter} onChange={(e) => setCampaignTypeFilter(e.target.value)} className="px-2.5 py-1.5 text-xs border rounded-xl bg-white">
              <option value="all">{p('filters.allTypes')}</option>
              <option value="coupon">{p('types.coupon')}</option>
              <option value="discount_rule">{p('types.discount_rule')}</option>
              <option value="flash_sale">{p('types.flash_sale')}</option>
              <option value="banner">{p('types.banner')}</option>
              <option value="referral">{p('types.referral')}</option>
              <option value="loyalty">{p('types.loyalty')}</option>
              <option value="notification">{p('types.notification')}</option>
            </select>
          </Card>

          {dashboardQ.isLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">{p('messages.loading')}</Card>
          ) : dashboardQ.isError ? (
            <Card className="p-6 text-center space-y-2">
              <p className="text-xs font-bold text-rose-600">{getApiError(dashboardQ.error)}</p>
              <Button size="sm" onClick={() => void dashboardQ.refetch()}>{p('actions.retry')}</Button>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  { label: p('kpis.totalPromotions'), value: dashboardQ.data?.kpis?.totalPromotions ?? 0, nav: 'cust-promo-active' },
                  { label: p('kpis.activePromotions'), value: dashboardQ.data?.kpis?.activePromotions ?? 0, nav: 'cust-promo-active' },
                  { label: p('kpis.scheduledPromotions'), value: dashboardQ.data?.kpis?.scheduledPromotions ?? 0, nav: 'cust-promo-scheduled' },
                  { label: p('kpis.expiredPromotions'), value: dashboardQ.data?.kpis?.expiredPromotions ?? 0, nav: 'cust-promo-expired' },
                  { label: p('kpis.draftPromotions'), value: dashboardQ.data?.kpis?.draftPromotions ?? 0, nav: 'cust-promo-draft' },
                  { label: p('kpis.totalCouponsCreated'), value: dashboardQ.data?.kpis?.totalCouponsCreated ?? 0, nav: 'cust-promo-coupons' },
                  { label: p('kpis.couponsRedeemed'), value: dashboardQ.data?.kpis?.couponsRedeemed ?? 0, nav: 'cust-promo-coupons' },
                  { label: p('kpis.couponRedemptionRate'), value: `${dashboardQ.data?.kpis?.couponRedemptionRate ?? 0}%`, nav: 'cust-promo-analytics' },
                  { label: p('kpis.activeFlashSales'), value: dashboardQ.data?.kpis?.activeFlashSales ?? 0, nav: 'cust-promo-flash-sales' },
                  { label: p('kpis.activeReferralCampaigns'), value: dashboardQ.data?.kpis?.activeReferralCampaigns ?? 0, nav: 'cust-promo-referrals' },
                  { label: p('kpis.activeLoyaltyCampaigns'), value: dashboardQ.data?.kpis?.activeLoyaltyCampaigns ?? 0, nav: 'cust-promo-loyalty' },
                  { label: p('kpis.totalCustomersReached'), value: dashboardQ.data?.kpis?.totalCustomersReached ?? 0, nav: 'cust-promo-analytics' },
                  { label: p('kpis.totalDiscountsGiven'), value: formatINR(dashboardQ.data?.kpis?.totalPromotionalDiscountsGivenPaise ?? 0), nav: 'cust-promo-analytics' },
                  { label: p('kpis.ordersGenerated'), value: dashboardQ.data?.kpis?.totalOrdersGeneratedThroughPromotions ?? 0, nav: 'cust-promo-analytics' },
                  { label: p('kpis.revenueGenerated'), value: formatINR(dashboardQ.data?.kpis?.totalRevenueGeneratedThroughPromotionsPaise ?? 0), nav: 'cust-promo-analytics' },
                ].map((k) => (
                  <button
                    key={k.label}
                    onClick={() => onNavigateTab?.(k.nav)}
                    className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-blue-300 shadow-xs transition"
                  >
                    <p className="text-[11px] font-bold text-slate-500">{k.label}</p>
                    <p className="text-lg font-black text-slate-900 mt-1">{k.value}</p>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-900">{p('sections.campaignMix')}</h3>
                  <div className="space-y-2">
                    {(dashboardQ.data?.typeBreakdown || []).map((row: { type: string; count: number; active: number }) => (
                      <div key={row.type} className="flex items-center justify-between text-xs p-2 rounded-xl bg-slate-50">
                        <span className="font-bold text-slate-800">{row.type}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-emerald-700 font-bold">{row.active} {isHindi ? 'सक्रिय' : 'active'}</span>
                          <Badge tone="blue">{row.count} {isHindi ? 'कुल' : 'total'}</Badge>
                        </div>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card className="p-4 space-y-3">
                  <h3 className="text-sm font-extrabold text-slate-900">{p('sections.recentPromoOrders')}</h3>
                  {(dashboardQ.data?.recentOrders || []).length === 0 ? (
                    <EmptyState title={p('empty.noOrders')} description={p('empty.noOrdersDesc')} />
                  ) : (
                    <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
                      {dashboardQ.data.recentOrders.map((o: { _id: string; orderNumber: string; couponCode?: string; totalPaise: number; discountPaise: number; createdAt: string }) => (
                        <div key={o._id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                          <div>
                            <p className="font-bold text-slate-900">{o.orderNumber} {o.couponCode ? `• ${o.couponCode}` : ''}</p>
                            <p className="text-[11px] text-slate-500">{formatDateIST(o.createdAt)}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-black text-slate-900">{formatINR(o.totalPaise)}</p>
                            <p className="text-[11px] text-emerald-700">-{formatINR(o.discountPaise)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. COUPON MANAGEMENT */}
      {tab === 'cust-promo-coupons' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p('filters.searchCode')} className="w-full pl-8 pr-3 py-1.5 text-xs border rounded-xl" />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-1.5 text-xs border rounded-xl bg-white">
              <option value="all">{p('filters.allStatus')}</option>
              <option value="active">{statusLabel('active')}</option>
              <option value="scheduled">{statusLabel('scheduled')}</option>
              <option value="paused">{statusLabel('paused')}</option>
              <option value="draft">{statusLabel('draft')}</option>
              <option value="expired">{statusLabel('expired')}</option>
            </select>
          </Card>

          <Card className="p-4 overflow-x-auto">
            {couponsQ.isLoading ? (
              <p className="text-xs text-slate-500 p-4">{p('messages.loading')}</p>
            ) : (couponsQ.data?.items || []).length === 0 ? (
              <EmptyState title={p('empty.noCoupons')} description={p('empty.noCouponsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{p('cols.code')}</th>
                    <th className="pr-3">{p('cols.name')}</th>
                    <th className="pr-3">{p('cols.type')}</th>
                    <th className="pr-3">{p('cols.discount')}</th>
                    <th className="pr-3">{p('cols.minCart')}</th>
                    <th className="pr-3">{p('cols.maxDiscount')}</th>
                    <th className="pr-3">{p('cols.limits')}</th>
                    <th className="pr-3">{p('cols.redeemed')}</th>
                    <th className="pr-3">{p('cols.targeting')}</th>
                    <th className="pr-3">{p('cols.window')}</th>
                    <th className="pr-3">{p('cols.status')}</th>
                    <th>{p('cols.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {couponsQ.data.items.map((c: {
                    _id: string; code: string; title: string; promotionType?: string; discountType: string; discountValue: number;
                    minOrderPaise: number; maxDiscountPaise?: number; usageLimit: number; perCustomerLimit?: number; usedCount: number;
                    targetPincodes?: string[]; customerTargeting?: { audience?: string }; validFrom: string; validUntil: string;
                    lifecycleStatus?: string; isActive: boolean;
                  }) => (
                    <tr key={c._id} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-black text-blue-700">{c.code}</td>
                      <td className="pr-3 font-semibold text-slate-900">{c.title}</td>
                      <td className="pr-3">{c.promotionType || 'coupon'}</td>
                      <td className="pr-3 font-bold">{c.discountType === 'flat' ? formatINR(c.discountValue) : `${(c.discountValue / 100).toFixed(1)}%`}</td>
                      <td className="pr-3">{formatINR(c.minOrderPaise)}</td>
                      <td className="pr-3">{c.maxDiscountPaise ? formatINR(c.maxDiscountPaise) : '—'}</td>
                      <td className="pr-3">{c.usageLimit} / {c.perCustomerLimit || 1} per user</td>
                      <td className="pr-3 font-bold">{c.usedCount}</td>
                      <td className="pr-3">
                        <span className="block text-[11px]">{c.customerTargeting?.audience || 'all'}</span>
                        <span className="font-mono text-[10px] text-slate-500">{(c.targetPincodes || []).join(', ') || 'ALL PIN'}</span>
                      </td>
                      <td className="pr-3 text-[11px]">
                        <div>{formatDateIST(c.validFrom)}</div>
                        <div className="text-slate-500">→ {formatDateIST(c.validUntil)}</div>
                      </td>
                      <td className="pr-3">
                        <Badge tone={statusTone(c.lifecycleStatus || (c.isActive ? 'active' : 'paused'))}>
                          {statusLabel(c.lifecycleStatus || (c.isActive ? 'active' : 'paused'))}
                        </Badge>
                      </td>
                      <td className="flex flex-wrap gap-1 py-2">
                        <Button size="sm" variant="outline" onClick={() => setCouponDetailId(c._id)}><Eye className="w-3 h-3" /></Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void changeEntityStatus('coupons', c._id, c.lifecycleStatus === 'active' ? 'pause' : 'activate')}
                        >
                          {c.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => void changeEntityStatus('coupons', c._id, 'archive')}>
                          <Archive className="w-3 h-3 text-rose-600" />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 3. DISCOUNT RULES ENGINE */}
      {tab === 'cust-promo-discount-rules' && (
        <Card className="p-4 overflow-x-auto space-y-3">
          {(rulesQ.data || []).length === 0 ? (
            <EmptyState title={p('empty.noRules')} description={p('empty.noRulesDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{p('cols.code')}</th>
                  <th className="pr-3">{p('cols.name')}</th>
                  <th className="pr-3">{p('cols.type')}</th>
                  <th className="pr-3">{p('cols.discount')}</th>
                  <th className="pr-3">{isHindi ? 'प्राथमिकता / स्टैक' : 'Priority / Stack'}</th>
                  <th className="pr-3">{p('cols.targeting')}</th>
                  <th className="pr-3">{p('cols.status')}</th>
                  <th>{p('cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rulesQ.data.map((r: {
                  _id: string; code: string; name: string; nameHi?: string; ruleType: string; discountType: string; discountValue: number;
                  minCartPaise: number; priority: number; stackable: boolean; stackWithCoupon: boolean; customerSegment: string;
                  targetPincodes?: string[]; lifecycleStatus: string; usedCount: number;
                }) => (
                  <tr key={r._id}>
                    <td className="py-2.5 pr-3 font-black text-blue-700">{r.code}</td>
                    <td className="pr-3 font-bold">{isHindi && r.nameHi ? r.nameHi : r.name}</td>
                    <td className="pr-3"><Badge tone="blue">{r.ruleType}</Badge></td>
                    <td className="pr-3">{r.discountType === 'flat' ? formatINR(r.discountValue) : `${(r.discountValue / 100).toFixed(1)}%`} • Min {formatINR(r.minCartPaise)}</td>
                    <td className="pr-3">P{r.priority} • {r.stackable ? 'Stackable' : 'Exclusive'}</td>
                    <td className="pr-3 font-mono text-[11px]">{r.customerSegment} • {(r.targetPincodes || []).join(', ') || 'ALL'}</td>
                    <td className="pr-3"><Badge tone={statusTone(r.lifecycleStatus)}>{statusLabel(r.lifecycleStatus)}</Badge></td>
                    <td className="flex gap-1 py-2">
                      <Button size="sm" variant="outline" onClick={() => void changeEntityStatus('discount-rules', r._id, r.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                        {r.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void changeEntityStatus('discount-rules', r._id, 'archive')}>
                        <Archive className="w-3 h-3 text-rose-600" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 4. FLASH SALES */}
      {tab === 'cust-promo-flash-sales' && (
        <div className="space-y-4">
          {(flashQ.data || []).length === 0 ? (
            <Card className="p-6"><EmptyState title={p('empty.noFlashSales')} description={p('empty.noFlashSalesDesc')} /></Card>
          ) : (
            flashQ.data.map((fs: {
              _id: string; code: string; name: string; nameHi?: string; lifecycleStatus: string; startsAt: string; endsAt: string;
              targetPincodes?: string[]; customerSegment: string;
              products: Array<{ _id: string; originalPricePaise: number; promotionalPricePaise: number; totalPromoQty: number; remainingPromoQty: number; soldQty: number; perCustomerLimit: number; productId?: { name?: string; sku?: string } }>;
            }) => (
              <Card key={fs._id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-blue-700 text-xs">{fs.code}</span>
                      <h3 className="text-sm font-extrabold text-slate-900">{isHindi && fs.nameHi ? fs.nameHi : fs.name}</h3>
                      <Badge tone={statusTone(fs.lifecycleStatus)}>{statusLabel(fs.lifecycleStatus)}</Badge>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {formatDateIST(fs.startsAt)} → {formatDateIST(fs.endsAt)} • Segment: {fs.customerSegment} • PINs: {(fs.targetPincodes || []).join(', ') || 'ALL'}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    <Button size="sm" variant="outline" onClick={() => void changeEntityStatus('flash-sales', fs._id, fs.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                      {fs.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void changeEntityStatus('flash-sales', fs._id, 'archive')}>
                      <Archive className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </div>
                </div>
                {fs.products?.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead>
                        <tr className="text-left text-slate-500 border-b">
                          <th className="py-1.5">{isHindi ? 'उत्पाद' : 'Product'}</th>
                          <th>{isHindi ? 'मूल मूल्य' : 'Original'}</th>
                          <th>{isHindi ? 'फ़्लैश मूल्य' : 'Flash Price'}</th>
                          <th>{isHindi ? 'शेष / कुल स्टॉक' : 'Remaining / Total Stock'}</th>
                          <th>{isHindi ? 'बिक्री' : 'Sold'}</th>
                          <th>{isHindi ? 'सीमा/ग्राहक' : 'Limit/Customer'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {fs.products.map((fp) => (
                          <tr key={fp._id}>
                            <td className="py-1.5 font-bold">{fp.productId?.name || 'Product'}</td>
                            <td className="line-through text-slate-400">{formatINR(fp.originalPricePaise)}</td>
                            <td className="font-black text-emerald-700">{formatINR(fp.promotionalPricePaise)}</td>
                            <td className="font-bold">{fp.remainingPromoQty} / {fp.totalPromoQty}</td>
                            <td>{fp.soldQty}</td>
                            <td>{fp.perCustomerLimit}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* 5. BANNER MANAGEMENT */}
      {tab === 'cust-promo-banners' && (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(bannersQ.data || []).length === 0 ? (
            <Card className="p-6 md:col-span-2 lg:col-span-3"><EmptyState title={p('empty.noBanners')} description={p('empty.noBannersDesc')} /></Card>
          ) : (
            bannersQ.data.map((b: {
              _id: string; code: string; title: string; subtitle?: string; desktopImageUrl: string; mobileImageUrl?: string;
              displayPosition: string; displayPriority: number; impressions: number; clicks: number; lifecycleStatus: string;
              ctaText?: string; ctaDestination: string; startsAt: string; endsAt: string;
            }) => {
              const ctr = b.impressions > 0 ? ((b.clicks / b.impressions) * 100).toFixed(2) : '0.00';
              return (
                <Card key={b._id} className="overflow-hidden flex flex-col justify-between">
                  <div>
                    <img src={b.desktopImageUrl} alt={b.title} className="w-full h-36 object-cover bg-slate-100" />
                    <div className="p-4 space-y-1.5 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-black text-blue-700">{b.code}</span>
                        <Badge tone={statusTone(b.lifecycleStatus)}>{statusLabel(b.lifecycleStatus)}</Badge>
                      </div>
                      <h4 className="font-extrabold text-sm text-slate-900">{b.title}</h4>
                      {b.subtitle && <p className="text-slate-600 line-clamp-2">{b.subtitle}</p>}
                      <p className="text-[11px] text-slate-500">{isHindi ? 'स्थान' : 'Pos'}: {b.displayPosition} • #{b.displayPriority}</p>
                      <p className="text-[11px] font-bold text-slate-700">{isHindi ? 'दृश्य' : 'Impressions'}: {b.impressions} • {isHindi ? 'क्लिक' : 'Clicks'}: {b.clicks} • CTR: {ctr}%</p>
                    </div>
                  </div>
                  <div className="p-3 border-t flex flex-wrap gap-1.5 bg-slate-50">
                    <Button size="sm" variant="outline" onClick={() => setBannerPreviewItem(b)}>
                      <Eye className="w-3 h-3 mr-1" /> {isHindi ? 'पूर्वावलोकन' : 'Preview'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => void changeEntityStatus('banners', b._id, b.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                      {b.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => void changeEntityStatus('banners', b._id, 'archive')}>
                      <Archive className="w-3 h-3 text-rose-600" />
                    </Button>
                  </div>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* 6. REFERRAL CAMPAIGNS */}
      {tab === 'cust-promo-referrals' && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">{p('sections.referralCampaigns')}</h3>
            {(referralsQ.data?.campaigns || []).length === 0 ? (
              <EmptyState title={p('empty.noReferrals')} description={p('empty.noReferralsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{p('cols.code')}</th>
                    <th className="pr-3">{p('cols.name')}</th>
                    <th className="pr-3">{isHindi ? 'रेफ़रल / आमंत्रित इनाम' : 'Referrer / Referred Reward'}</th>
                    <th className="pr-3">{isHindi ? 'न्यूनतम योग्य ऑर्डर' : 'Min Qualifying Order'}</th>
                    <th className="pr-3">{isHindi ? 'उपयोग / सीमा' : 'Used / Limit'}</th>
                    <th className="pr-3">{p('cols.status')}</th>
                    <th>{p('cols.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(referralsQ.data?.campaigns || []).map((rf: {
                    _id: string; code: string; name: string; rewardType: string; rewardValueType: string; referrerRewardValue: number;
                    referredRewardValue: number; minQualifyingOrderPaise: number; usedCount: number; totalUsageLimit: number; lifecycleStatus: string;
                  }) => (
                    <tr key={rf._id}>
                      <td className="py-2 pr-3 font-black text-blue-700">{rf.code}</td>
                      <td className="pr-3 font-bold">{rf.name}</td>
                      <td className="pr-3">
                        {rf.rewardType === 'wallet_credit'
                          ? `${formatINR(rf.referrerRewardValue)} / ${formatINR(rf.referredRewardValue)}`
                          : `${rf.referrerRewardValue} pts / ${rf.referredRewardValue} pts`}
                      </td>
                      <td className="pr-3">{formatINR(rf.minQualifyingOrderPaise)}</td>
                      <td className="pr-3">{rf.usedCount} / {rf.totalUsageLimit}</td>
                      <td className="pr-3"><Badge tone={statusTone(rf.lifecycleStatus)}>{statusLabel(rf.lifecycleStatus)}</Badge></td>
                      <td className="flex gap-1 py-2">
                        <Button size="sm" variant="outline" onClick={() => void changeEntityStatus('referrals/campaigns', rf._id, rf.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                          {rf.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card className="p-4 overflow-x-auto space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">{p('sections.referralLedger')}</h3>
            {(referralsQ.data?.transactions || []).length === 0 ? (
              <p className="text-xs text-slate-500">{p('empty.noReferralTxns')}</p>
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'रेफ़रकर्ता' : 'Referrer'}</th>
                    <th>{isHindi ? 'आमंत्रित ग्राहक' : 'Referred Customer'}</th>
                    <th>{isHindi ? 'ऑर्डर' : 'Order'}</th>
                    <th>{isHindi ? 'इनाम' : 'Rewards'}</th>
                    <th>{p('cols.status')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(referralsQ.data?.transactions || []).map((rt: {
                    _id: string; referralCode: string; qualifyingOrderNumber?: string; referrerRewardPaise: number; referredRewardPaise: number;
                    status: string; referrerId?: { fullName?: string; mobile?: string }; referredCustomerId?: { fullName?: string; mobile?: string };
                  }) => (
                    <tr key={rt._id}>
                      <td className="py-2 font-bold">{rt.referrerId?.fullName} ({rt.referralCode})</td>
                      <td>{rt.referredCustomerId?.fullName}</td>
                      <td>{rt.qualifyingOrderNumber || '—'}</td>
                      <td>{formatINR(rt.referrerRewardPaise)} + {formatINR(rt.referredRewardPaise)}</td>
                      <td><Badge tone={statusTone(rt.status)}>{statusLabel(rt.status)}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 7. LOYALTY CAMPAIGNS & AUDITABLE LEDGER */}
      {tab === 'cust-promo-loyalty' && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">{p('sections.loyaltyCampaigns')}</h3>
            {(loyaltyQ.data?.campaigns || []).length === 0 ? (
              <EmptyState title={p('empty.noLoyalty')} description={p('empty.noLoyaltyDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">{p('cols.code')}</th>
                    <th className="pr-3">{p('cols.name')}</th>
                    <th className="pr-3">{isHindi ? 'अर्जन नियम' : 'Earn Rule'}</th>
                    <th className="pr-3">{isHindi ? 'पॉइंट मूल्य / रिडीम सीमा' : 'Point Value / Redeem Limits'}</th>
                    <th className="pr-3">{p('cols.status')}</th>
                    <th>{p('cols.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(loyaltyQ.data?.campaigns || []).map((lc: {
                    _id: string; code: string; name: string; pointsPerPurchase: number; spendUnitPaise: number;
                    pointValuePaise: number; minRedemptionPoints: number; maxRedemptionPerOrderPoints: number; lifecycleStatus: string;
                  }) => (
                    <tr key={lc._id}>
                      <td className="py-2 pr-3 font-black text-blue-700">{lc.code}</td>
                      <td className="pr-3 font-bold">{lc.name}</td>
                      <td className="pr-3">{lc.pointsPerPurchase} pts / {formatINR(lc.spendUnitPaise)}</td>
                      <td className="pr-3">{formatINR(lc.pointValuePaise)} per pt • Min {lc.minRedemptionPoints} / Max {lc.maxRedemptionPerOrderPoints}</td>
                      <td className="pr-3"><Badge tone={statusTone(lc.lifecycleStatus)}>{statusLabel(lc.lifecycleStatus)}</Badge></td>
                      <td className="flex gap-1 py-2">
                        <Button size="sm" variant="outline" onClick={() => void changeEntityStatus('loyalty/campaigns', lc._id, lc.lifecycleStatus === 'active' ? 'pause' : 'activate')}>
                          {lc.lifecycleStatus === 'active' ? p('actions.pause') : p('actions.activate')}
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 overflow-x-auto space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900">{p('sections.loyaltyAccounts')}</h3>
              {(loyaltyQ.data?.accounts || []).length === 0 ? (
                <p className="text-xs text-slate-500">{p('empty.noLoyaltyAccounts')}</p>
              ) : (
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-1.5">{isHindi ? 'ग्राहक' : 'Customer'}</th>
                      <th>{isHindi ? 'स्तरीय' : 'Tier'}</th>
                      <th>{isHindi ? 'उपलब्ध' : 'Available'}</th>
                      <th>{isHindi ? 'अर्जित / रिडीम' : 'Earned / Redeemed'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(loyaltyQ.data?.accounts || []).map((a: { _id: string; tier: string; availablePoints: number; lifetimeEarnedPoints: number; lifetimeRedeemedPoints: number; customerId?: { fullName?: string; mobile?: string } }) => (
                      <tr key={a._id}>
                        <td className="py-1.5 font-bold">{a.customerId?.fullName || 'Customer'} ({a.customerId?.mobile})</td>
                        <td><Badge tone="blue">{a.tier}</Badge></td>
                        <td className="font-black text-emerald-700">{a.availablePoints} pts</td>
                        <td>{a.lifetimeEarnedPoints} / {a.lifetimeRedeemedPoints}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </Card>
            <Card className="p-4 overflow-x-auto space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900">{p('sections.loyaltyLedger')}</h3>
              {(loyaltyQ.data?.transactions || []).length === 0 ? (
                <p className="text-xs text-slate-500">{p('empty.noLoyaltyTxns')}</p>
              ) : (
                <div className="space-y-1.5 max-h-72 overflow-y-auto text-xs">
                  {(loyaltyQ.data?.transactions || []).map((tRow: { _id: string; type: string; points: number; balanceAfter: number; description: string; customerId?: { fullName?: string }; createdAt: string }) => (
                    <div key={tRow._id} className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between">
                      <div>
                        <p className="font-bold text-slate-900">{tRow.customerId?.fullName} • {tRow.type}</p>
                        <p className="text-[11px] text-slate-600">{tRow.description}</p>
                      </div>
                      <span className={`font-black ${tRow.points >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {tRow.points >= 0 ? `+${tRow.points}` : tRow.points}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 8. PROMOTIONAL NOTIFICATIONS */}
      {tab === 'cust-promo-notifications' && (
        <Card className="p-4 overflow-x-auto space-y-3">
          {(notifsQ.data || []).length === 0 ? (
            <EmptyState title={p('empty.noNotifs')} description={p('empty.noNotifsDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{p('cols.code')}</th>
                  <th className="pr-3">{isHindi ? 'अभियान व संदेश' : 'Campaign & Message'}</th>
                  <th className="pr-3">{isHindi ? 'चैनल' : 'Channels'}</th>
                  <th className="pr-3">{isHindi ? 'लक्ष्यीकरण' : 'Targeting'}</th>
                  <th className="pr-3">{isHindi ? 'डिलीवरी रिपोर्ट' : 'Delivery Report'}</th>
                  <th className="pr-3">{p('cols.status')}</th>
                  <th>{p('cols.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {notifsQ.data.map((n: {
                  _id: string; code: string; campaignName: string; title: string; message: string; channels: string[];
                  targetCustomerGroup: string; targetPincodes?: string[]; lifecycleStatus: string; lastError?: string;
                  stats: { targetedCount: number; sentCount: number; deliveredCount: number; failedCount: number };
                }) => (
                  <tr key={n._id}>
                    <td className="py-2 pr-3 font-black text-blue-700">{n.code}</td>
                    <td className="pr-3">
                      <p className="font-bold text-slate-900">{n.campaignName}</p>
                      <p className="text-[11px] text-slate-600">{n.title}: {n.message}</p>
                    </td>
                    <td className="pr-3">{n.channels.join(', ')}</td>
                    <td className="pr-3">{n.targetCustomerGroup} • {(n.targetPincodes || []).join(', ') || 'ALL'}</td>
                    <td className="pr-3 text-[11px]">
                      <span>Targeted: {n.stats?.targetedCount ?? 0} • Confirmed: {n.stats?.deliveredCount ?? 0} • Failed: {n.stats?.failedCount ?? 0}</span>
                      {n.lastError && <p className="text-rose-600">{n.lastError}</p>}
                    </td>
                    <td className="pr-3"><Badge tone={statusTone(n.lifecycleStatus)}>{statusLabel(n.lifecycleStatus)}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await api.post(`/admin/customer-promotions/notifications/${n._id}/test`, {});
                            onNotify(p('messages.testSent'));
                          } catch (e) {
                            onNotify(getApiError(e));
                          }
                        }}
                      >
                        {isHindi ? 'परीक्षण' : 'Test'}
                      </Button>
                      <Button
                        size="sm"
                        disabled={n.lifecycleStatus === 'sent'}
                        onClick={async () => {
                          try {
                            const r = await api.post(`/admin/customer-promotions/notifications/${n._id}/send`, {});
                            invalidatePromoAll();
                            onNotify(r.data.message || p('messages.notifSent'));
                          } catch (e) {
                            onNotify(getApiError(e));
                          }
                        }}
                      >
                        <Send className="w-3 h-3 mr-1" /> {isHindi ? 'भेजें' : 'Send'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 9-12. UNIFIED LIFECYCLE LISTS (ACTIVE / SCHEDULED / EXPIRED / DRAFT) */}
      {lifecycleTarget && (
        <Card className="p-4 overflow-x-auto space-y-3">
          <div className="flex flex-wrap gap-2 items-center">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={p('filters.searchCode')} className="w-full pl-8 pr-3 py-1.5 text-xs border rounded-xl" />
            </div>
          </div>
          {(campaignsQ.data || []).length === 0 ? (
            <EmptyState title={p('empty.noCampaigns')} description={p('empty.noCampaignsDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">{p('cols.code')}</th>
                  <th className="pr-3">{p('cols.name')}</th>
                  <th className="pr-3">{p('cols.type')}</th>
                  <th className="pr-3">{p('cols.window')}</th>
                  <th className="pr-3">{p('cols.targeting')}</th>
                  <th className="pr-3">{isHindi ? 'रिडेम्पशन / उपयोग' : 'Redemptions / Usage'}</th>
                  <th>{p('cols.status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {campaignsQ.data.map((c: { _id: string; code: string; name: string; kind: string; startsAt: string; endsAt: string; targetPincodes: string[]; usedCount: number | null; usageLimit: number | null; lifecycleStatus: string }) => (
                  <tr key={`${c.kind}:${c._id}`}>
                    <td className="py-2 pr-3 font-black text-blue-700">{c.code}</td>
                    <td className="pr-3 font-bold">{c.name}</td>
                    <td className="pr-3"><Badge tone="blue">{c.kind}</Badge></td>
                    <td className="pr-3 text-[11px]">{formatDateIST(c.startsAt)} → {formatDateIST(c.endsAt)}</td>
                    <td className="pr-3 font-mono text-[11px]">{c.targetPincodes.join(', ') || 'ALL'}</td>
                    <td className="pr-3">{c.usedCount === null ? 'N/A' : `${c.usedCount}${c.usageLimit ? ` / ${c.usageLimit}` : ''}`}</td>
                    <td><Badge tone={statusTone(c.lifecycleStatus)}>{statusLabel(c.lifecycleStatus)}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 13. PROMOTION ANALYTICS */}
      {tab === 'cust-promo-analytics' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center">
            <select value={campaignTypeFilter} onChange={(e) => setCampaignTypeFilter(e.target.value)} className="px-3 py-1.5 text-xs border rounded-xl bg-white">
              <option value="all">{p('filters.allTypes')}</option>
              <option value="coupon">{p('types.coupon')}</option>
              <option value="discount_rule">{p('types.discount_rule')}</option>
              <option value="flash_sale">{p('types.flash_sale')}</option>
              <option value="banner">{p('types.banner')}</option>
              <option value="referral">{p('types.referral')}</option>
              <option value="loyalty">{p('types.loyalty')}</option>
            </select>
            <input value={pincodeFilter} onChange={(e) => setPincodeFilter(e.target.value)} placeholder="PIN Code (6 digits)" className="px-3 py-1.5 text-xs border rounded-xl w-40" />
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
                    <th className="pr-3">{isHindi ? 'प्रकार' : 'Type'}</th>
                    <th className="pr-3">{isHindi ? 'दृश्य' : 'Impr.'}</th>
                    <th className="pr-3">{isHindi ? 'क्लिक' : 'Clicks'}</th>
                    <th className="pr-3">CTR</th>
                    <th className="pr-3">{isHindi ? 'रिडेम्पशन' : 'Redemptions'}</th>
                    <th className="pr-3">{isHindi ? 'ग्राहक' : 'Customers'}</th>
                    <th className="pr-3">{isHindi ? 'ऑर्डर' : 'Orders'}</th>
                    <th className="pr-3">{isHindi ? 'सकल मूल्य' : 'Gross Value'}</th>
                    <th className="pr-3">{isHindi ? 'छूट' : 'Discount'}</th>
                    <th className="pr-3">{isHindi ? 'शुद्ध राजस्व' : 'Net Revenue'}</th>
                    <th>{isHindi ? 'रूपांतरण दर' : 'Conv. Rate'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {analyticsQ.data.campaigns.map((r: {
                    campaignId: string; campaignName: string; code: string; promotionType: string;
                    impressions: number | null; clicks: number | null; ctrPct: number | null;
                    couponRedemptions: number | null; uniqueCustomersReached: number; ordersGenerated: number;
                    grossOrderValuePaise: number; totalDiscountGivenPaise: number; netRevenuePaise: number; conversionRatePct: number | null;
                  }) => (
                    <tr key={`${r.promotionType}:${r.campaignId}`}>
                      <td className="py-2 pr-3 font-bold">{r.campaignName} <span className="text-blue-700 font-mono">({r.code})</span></td>
                      <td className="pr-3">{r.promotionType}</td>
                      <td className="pr-3">{r.impressions === null ? <span className="text-slate-400">N/A</span> : r.impressions}</td>
                      <td className="pr-3">{r.clicks === null ? <span className="text-slate-400">N/A</span> : r.clicks}</td>
                      <td className="pr-3">{r.ctrPct === null ? <span className="text-slate-400">N/A</span> : `${r.ctrPct}%`}</td>
                      <td className="pr-3">{r.couponRedemptions === null ? <span className="text-slate-400">N/A</span> : r.couponRedemptions}</td>
                      <td className="pr-3 font-bold">{r.uniqueCustomersReached}</td>
                      <td className="pr-3 font-bold">{r.ordersGenerated}</td>
                      <td className="pr-3">{formatINR(r.grossOrderValuePaise)}</td>
                      <td className="pr-3 text-rose-700">{formatINR(r.totalDiscountGivenPaise)}</td>
                      <td className="pr-3 font-black text-emerald-700">{formatINR(r.netRevenuePaise)}</td>
                      <td>{r.conversionRatePct === null ? <span className="text-slate-400">N/A</span> : `${r.conversionRatePct}%`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 14. PROMOTION SETTINGS */}
      {tab === 'cust-promo-settings' && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-extrabold text-slate-900">{p('sections.globalSettings')}</h3>
          <div className="space-y-3 text-xs">
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border">
              <span className="font-bold">{isHindi ? 'ऑटो छूट नियमों के साथ कूपन स्टैक करने की अनुमति दें' : 'Allow coupons to stack with auto Discount Rules'}</span>
              <input
                type="checkbox"
                checked={Boolean(effectiveSettings.allowCouponWithDiscountRules)}
                onChange={(e) => setSettingsForm({ ...effectiveSettings, allowCouponWithDiscountRules: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border">
              <span className="font-bold">{isHindi ? 'फ़्लैश सेल उत्पादों पर कूपन की अनुमति दें' : 'Allow coupons on Flash Sale items'}</span>
              <input
                type="checkbox"
                checked={Boolean(effectiveSettings.allowFlashSaleWithCoupon)}
                onChange={(e) => setSettingsForm({ ...effectiveSettings, allowFlashSaleWithCoupon: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border">
              <span className="font-bold">{isHindi ? 'सर्वर समय पर निर्धारित/समाप्त अभियान स्वतः सिंक करें' : 'Auto-sync Scheduled/Expired campaigns on server clock'}</span>
              <input
                type="checkbox"
                checked={Boolean(effectiveSettings.autoLifecycleSyncEnabled)}
                onChange={(e) => setSettingsForm({ ...effectiveSettings, autoLifecycleSyncEnabled: e.target.checked })}
              />
            </label>
            <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border">
              <span className="font-bold">{isHindi ? 'ऑर्डर रद्द/रिफंड होने पर अर्जित लॉयल्टी पॉइंट्स वापस लें' : 'Reverse earned Loyalty Points when order is cancelled/refunded'}</span>
              <input
                type="checkbox"
                checked={Boolean(effectiveSettings.reverseLoyaltyOnCancelOrRefund)}
                onChange={(e) => setSettingsForm({ ...effectiveSettings, reverseLoyaltyOnCancelOrRefund: e.target.checked })}
              />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-600 block mb-1">{isHindi ? 'अधिकतम संयुक्त छूट सीमा (%)' : 'Max Combined Discount Cap (%)'}</label>
                <input
                  type="number"
                  value={Number(effectiveSettings.maxStackableDiscountPct ?? 60)}
                  onChange={(e) => setSettingsForm({ ...effectiveSettings, maxStackableDiscountPct: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>
              <div>
                <label className="font-bold text-slate-600 block mb-1">{isHindi ? 'कूपन प्रयास सीमा / मिनट' : 'Coupon Brute-Force Limit / min'}</label>
                <input
                  type="number"
                  value={Number(effectiveSettings.couponAttemptLimitPerMinute ?? 15)}
                  onChange={(e) => setSettingsForm({ ...effectiveSettings, couponAttemptLimitPerMinute: Number(e.target.value) })}
                  className="w-full px-3 py-2 border rounded-xl"
                />
              </div>
            </div>
            <Button
              onClick={async () => {
                try {
                  await api.put('/admin/customer-promotions/settings', {
                    allowCouponWithDiscountRules: Boolean(effectiveSettings.allowCouponWithDiscountRules),
                    allowFlashSaleWithCoupon: Boolean(effectiveSettings.allowFlashSaleWithCoupon),
                    autoLifecycleSyncEnabled: Boolean(effectiveSettings.autoLifecycleSyncEnabled),
                    reverseLoyaltyOnCancelOrRefund: Boolean(effectiveSettings.reverseLoyaltyOnCancelOrRefund),
                    maxStackableDiscountPct: Number(effectiveSettings.maxStackableDiscountPct || 60),
                    couponAttemptLimitPerMinute: Number(effectiveSettings.couponAttemptLimitPerMinute || 15),
                  });
                  invalidatePromoAll();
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
      {/* MODALS: COUPON DETAIL, BANNER PREVIEW, CREATE FORMS                 */}
      {/* =================================================================== */}
      {couponDetailId && couponDetailQ.data && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-4 max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-extrabold">{couponDetailQ.data.coupon.code} — {couponDetailQ.data.coupon.title}</h3>
              <Button size="sm" variant="outline" onClick={() => setCouponDetailId(null)}>Close</Button>
            </div>
            <p className="text-xs text-slate-600">{couponDetailQ.data.coupon.description}</p>
            <div className="space-y-2 text-xs">
              <h4 className="font-bold">Redemptions ({couponDetailQ.data.redemptions.length})</h4>
              {couponDetailQ.data.redemptions.map((r: { _id: string; orderNumber: string; discountPaise: number; redeemedAt: string; customerId?: { fullName?: string; mobile?: string } }) => (
                <div key={r._id} className="flex justify-between p-2 rounded-lg bg-slate-50 border">
                  <span>{r.orderNumber} • {r.customerId?.fullName || 'Customer'}</span>
                  <span className="font-bold text-emerald-700">-{formatINR(r.discountPaise)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {bannerPreviewItem && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-extrabold">Banner Live Preview — {bannerPreviewItem.title}</h3>
              <div className="flex gap-2">
                <Button size="sm" variant={previewDevice === 'desktop' ? 'primary' : 'outline'} onClick={() => setPreviewDevice('desktop')}>Desktop</Button>
                <Button size="sm" variant={previewDevice === 'mobile' ? 'primary' : 'outline'} onClick={() => setPreviewDevice('mobile')}>Mobile</Button>
                <Button size="sm" variant="ghost" onClick={() => setBannerPreviewItem(null)}>Close</Button>
              </div>
            </div>
            <div className={`mx-auto rounded-2xl overflow-hidden border bg-slate-900 text-white ${previewDevice === 'mobile' ? 'w-72' : 'w-full'}`}>
              <img
                src={previewDevice === 'mobile' && bannerPreviewItem.mobileImageUrl ? bannerPreviewItem.mobileImageUrl : bannerPreviewItem.desktopImageUrl}
                alt={bannerPreviewItem.title}
                className="w-full h-44 object-cover"
              />
              <div className="p-4">
                <h4 className="font-black text-base">{bannerPreviewItem.title}</h4>
                <p className="text-xs text-slate-300 mt-1">{bannerPreviewItem.subtitle}</p>
                <span className="inline-block mt-3 px-3 py-1 rounded-lg bg-[#F8CB46] text-slate-950 text-xs font-black">
                  {bannerPreviewItem.ctaText || 'Shop Now'}
                </span>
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
              <input value={couponForm.code} onChange={(e) => setCouponForm({ ...couponForm, code: e.target.value.toUpperCase() })} placeholder="Code (e.g. SAVE50)" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={couponForm.internalRef} onChange={(e) => setCouponForm({ ...couponForm, internalRef: e.target.value })} placeholder="Internal Campaign Ref" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={couponForm.title} onChange={(e) => setCouponForm({ ...couponForm, title: e.target.value })} placeholder="Coupon Name (EN)" className="px-3 py-2 border rounded-xl" />
              <input value={couponForm.titleHi} onChange={(e) => setCouponForm({ ...couponForm, titleHi: e.target.value })} placeholder="Coupon Name (HI)" className="px-3 py-2 border rounded-xl" />
            </div>
            <input value={couponForm.description} onChange={(e) => setCouponForm({ ...couponForm, description: e.target.value })} placeholder="Description" className="w-full px-3 py-2 border rounded-xl" />
            <div className="grid grid-cols-4 gap-2">
              <select value={couponForm.discountType} onChange={(e) => setCouponForm({ ...couponForm, discountType: e.target.value as 'flat' | 'percentage' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">% (bps)</option>
                <option value="flat">Flat (₹)</option>
              </select>
              <input type="number" value={couponForm.discountValue} onChange={(e) => setCouponForm({ ...couponForm, discountValue: e.target.value })} placeholder={couponForm.discountType === 'percentage' ? 'BPS (1000=10%)' : '₹ Amount'} className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.minOrderRupees} onChange={(e) => setCouponForm({ ...couponForm, minOrderRupees: e.target.value })} placeholder="Min Cart ₹" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.maxDiscountRupees} onChange={(e) => setCouponForm({ ...couponForm, maxDiscountRupees: e.target.value })} placeholder="Max Disc ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <input type="number" value={couponForm.usageLimit} onChange={(e) => setCouponForm({ ...couponForm, usageLimit: e.target.value })} placeholder="Total Limit" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={couponForm.perCustomerLimit} onChange={(e) => setCouponForm({ ...couponForm, perCustomerLimit: e.target.value })} placeholder="Per Customer" className="px-2 py-2 border rounded-xl" />
              <select value={couponForm.audience} onChange={(e) => setCouponForm({ ...couponForm, audience: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="all">All Customers</option>
                <option value="new">New Customers</option>
                <option value="existing">Existing Customers</option>
                <option value="customer_groups">Customer Group</option>
              </select>
              <select value={couponForm.lifecycleStatus} onChange={(e) => setCouponForm({ ...couponForm, lifecycleStatus: e.target.value as 'active' | 'scheduled' | 'draft' | 'paused' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="active">Active</option>
                <option value="scheduled">Scheduled</option>
                <option value="draft">Draft</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={couponForm.validFrom} onChange={(e) => setCouponForm({ ...couponForm, validFrom: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="datetime-local" value={couponForm.validUntil} onChange={(e) => setCouponForm({ ...couponForm, validUntil: e.target.value })} className="px-3 py-2 border rounded-xl" />
            </div>
            <input value={couponForm.pincodesCsv} onChange={(e) => setCouponForm({ ...couponForm, pincodesCsv: e.target.value })} placeholder="Target Pincodes (comma separated e.g. 462001, 462011)" className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex flex-wrap gap-4 pt-1">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={couponForm.firstOrderOnly} onChange={(e) => setCouponForm({ ...couponForm, firstOrderOnly: e.target.checked })} /> First-Order Only</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={couponForm.singleUse} onChange={(e) => setCouponForm({ ...couponForm, singleUse: e.target.checked })} /> Single Use</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={couponForm.stackable} onChange={(e) => setCouponForm({ ...couponForm, stackable: e.target.checked })} /> Stackable</label>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const discVal =
                      couponForm.discountType === 'flat'
                        ? Math.round(Number(couponForm.discountValue) * 100)
                        : Number(couponForm.discountValue);
                    await api.post('/admin/customer-promotions/coupons', {
                      code: couponForm.code,
                      title: couponForm.title,
                      titleHi: couponForm.titleHi || undefined,
                      description: couponForm.description || undefined,
                      internalRef: couponForm.internalRef || undefined,
                      discountType: couponForm.discountType,
                      discountValue: discVal,
                      minOrderPaise: Math.round(Number(couponForm.minOrderRupees || 0) * 100),
                      maxDiscountPaise: couponForm.maxDiscountRupees ? Math.round(Number(couponForm.maxDiscountRupees) * 100) : undefined,
                      usageLimit: Number(couponForm.usageLimit) || 500,
                      perCustomerLimit: Number(couponForm.perCustomerLimit) || 2,
                      validFrom: new Date(couponForm.validFrom).toISOString(),
                      validUntil: new Date(couponForm.validUntil).toISOString(),
                      targetPincodes: couponForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      customerTargeting: { audience: couponForm.audience },
                      firstOrderOnly: couponForm.firstOrderOnly,
                      singleUse: couponForm.singleUse,
                      stackable: couponForm.stackable,
                      lifecycleStatus: couponForm.lifecycleStatus,
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Coupon
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'rule' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createRule')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={ruleForm.code} onChange={(e) => setRuleForm({ ...ruleForm, code: e.target.value.toUpperCase() })} placeholder="Rule Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <select value={ruleForm.ruleType} onChange={(e) => setRuleForm({ ...ruleForm, ruleType: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="cart_value">Cart Value</option>
                <option value="product">Product Specific</option>
                <option value="category">Category Specific</option>
                <option value="brand">Brand Specific</option>
                <option value="first_order">First Order</option>
                <option value="customer_segment">Customer Segment</option>
                <option value="pincode">PIN Code Specific</option>
                <option value="quantity">Quantity Based</option>
                <option value="time_window">Time Based</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={ruleForm.name} onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} placeholder="Rule Name (EN)" className="px-3 py-2 border rounded-xl" />
              <input value={ruleForm.nameHi} onChange={(e) => setRuleForm({ ...ruleForm, nameHi: e.target.value })} placeholder="Rule Name (HI)" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={ruleForm.discountType} onChange={(e) => setRuleForm({ ...ruleForm, discountType: e.target.value as 'flat' | 'percentage' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">% (bps)</option>
                <option value="flat">Flat (₹)</option>
              </select>
              <input type="number" value={ruleForm.discountValue} onChange={(e) => setRuleForm({ ...ruleForm, discountValue: e.target.value })} placeholder="Value" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={ruleForm.minCartRupees} onChange={(e) => setRuleForm({ ...ruleForm, minCartRupees: e.target.value })} placeholder="Min Cart ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <input value={ruleForm.pincodesCsv} onChange={(e) => setRuleForm({ ...ruleForm, pincodesCsv: e.target.value })} placeholder="Target Pincodes (comma separated)" className="w-full px-3 py-2 border rounded-xl" />
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={ruleForm.startsAt} onChange={(e) => setRuleForm({ ...ruleForm, startsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="datetime-local" value={ruleForm.endsAt} onChange={(e) => setRuleForm({ ...ruleForm, endsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="flex gap-4">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={ruleForm.stackable} onChange={(e) => setRuleForm({ ...ruleForm, stackable: e.target.checked })} /> Stackable</label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={ruleForm.stackWithCoupon} onChange={(e) => setRuleForm({ ...ruleForm, stackWithCoupon: e.target.checked })} /> Stack with Coupon</label>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/discount-rules', {
                      code: ruleForm.code,
                      name: ruleForm.name,
                      nameHi: ruleForm.nameHi || undefined,
                      ruleType: ruleForm.ruleType,
                      discountType: ruleForm.discountType,
                      discountValue: ruleForm.discountType === 'flat' ? Math.round(Number(ruleForm.discountValue) * 100) : Number(ruleForm.discountValue),
                      minCartPaise: Math.round(Number(ruleForm.minCartRupees || 0) * 100),
                      maxDiscountPaise: ruleForm.maxDiscountRupees ? Math.round(Number(ruleForm.maxDiscountRupees) * 100) : undefined,
                      targetPincodes: ruleForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      priority: Number(ruleForm.priority) || 50,
                      stackable: ruleForm.stackable,
                      stackWithCoupon: ruleForm.stackWithCoupon,
                      startsAt: new Date(ruleForm.startsAt).toISOString(),
                      endsAt: new Date(ruleForm.endsAt).toISOString(),
                      lifecycleStatus: ruleForm.lifecycleStatus,
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Rule
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'flash' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createFlashSale')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={flashForm.code} onChange={(e) => setFlashForm({ ...flashForm, code: e.target.value.toUpperCase() })} placeholder="Flash Sale Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={flashForm.name} onChange={(e) => setFlashForm({ ...flashForm, name: e.target.value })} placeholder="Flash Sale Name" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={flashForm.startsAt} onChange={(e) => setFlashForm({ ...flashForm, startsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="datetime-local" value={flashForm.endsAt} onChange={(e) => setFlashForm({ ...flashForm, endsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="space-y-2 border-t pt-2">
              <p className="font-bold">Select Promotional Products &amp; Stock</p>
              {flashForm.products.map((row, idx) => (
                <div key={idx} className="grid grid-cols-4 gap-2">
                  <select
                    value={row.productId}
                    onChange={(e) => {
                      const next = [...flashForm.products];
                      next[idx] = { ...next[idx], productId: e.target.value };
                      setFlashForm({ ...flashForm, products: next });
                    }}
                    className="px-2 py-2 border rounded-xl bg-white"
                  >
                    <option value="">Select Product</option>
                    {lookups.products.map((prod: { _id: string; name: string; sellingPricePaise: number }) => (
                      <option key={prod._id} value={prod._id}>{prod.name} ({formatINR(prod.sellingPricePaise)})</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    placeholder="Promo Price ₹"
                    value={row.promotionalPriceRupees}
                    onChange={(e) => {
                      const next = [...flashForm.products];
                      next[idx] = { ...next[idx], promotionalPriceRupees: e.target.value };
                      setFlashForm({ ...flashForm, products: next });
                    }}
                    className="px-2 py-2 border rounded-xl"
                  />
                  <input
                    type="number"
                    placeholder="Qty"
                    value={row.totalPromoQty}
                    onChange={(e) => {
                      const next = [...flashForm.products];
                      next[idx] = { ...next[idx], totalPromoQty: e.target.value };
                      setFlashForm({ ...flashForm, products: next });
                    }}
                    className="px-2 py-2 border rounded-xl"
                  />
                  <input
                    type="number"
                    placeholder="Limit/User"
                    value={row.perCustomerLimit}
                    onChange={(e) => {
                      const next = [...flashForm.products];
                      next[idx] = { ...next[idx], perCustomerLimit: e.target.value };
                      setFlashForm({ ...flashForm, products: next });
                    }}
                    className="px-2 py-2 border rounded-xl"
                  />
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/flash-sales', {
                      code: flashForm.code,
                      name: flashForm.name,
                      nameHi: flashForm.nameHi || undefined,
                      targetPincodes: flashForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(flashForm.startsAt).toISOString(),
                      endsAt: new Date(flashForm.endsAt).toISOString(),
                      lifecycleStatus: flashForm.lifecycleStatus,
                      products: flashForm.products
                        .filter((r) => r.productId && Number(r.promotionalPriceRupees) > 0)
                        .map((r) => ({
                          productId: r.productId,
                          promotionalPricePaise: Math.round(Number(r.promotionalPriceRupees) * 100),
                          totalPromoQty: Number(r.totalPromoQty) || 10,
                          perCustomerLimit: Number(r.perCustomerLimit) || 2,
                        })),
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Launch Flash Sale
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'banner' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createBanner')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={bannerForm.code} onChange={(e) => setBannerForm({ ...bannerForm, code: e.target.value.toUpperCase() })} placeholder="Banner Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <select value={bannerForm.displayPosition} onChange={(e) => setBannerForm({ ...bannerForm, displayPosition: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="hero">Hero Banner</option>
                <option value="top_strip">Top Strip</option>
                <option value="mid_banner">Mid Page Banner</option>
                <option value="flash_section">Flash Section</option>
              </select>
            </div>
            <input value={bannerForm.title} onChange={(e) => setBannerForm({ ...bannerForm, title: e.target.value })} placeholder="Banner Title" className="w-full px-3 py-2 border rounded-xl" />
            <input value={bannerForm.subtitle} onChange={(e) => setBannerForm({ ...bannerForm, subtitle: e.target.value })} placeholder="Subtitle" className="w-full px-3 py-2 border rounded-xl" />
            <div className="space-y-1">
              <label className="font-bold">Desktop Image URL or Upload</label>
              <div className="flex gap-2">
                <input value={bannerForm.desktopImageUrl} onChange={(e) => setBannerForm({ ...bannerForm, desktopImageUrl: e.target.value })} placeholder="https://..." className="flex-1 px-3 py-2 border rounded-xl" />
                <label className="px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 cursor-pointer font-bold inline-flex items-center gap-1">
                  <Upload className="w-3.5 h-3.5" /> Upload
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => e.target.files?.[0] && void handleImageUpload(e.target.files[0], (url) => setBannerForm({ ...bannerForm, desktopImageUrl: url }))} />
                </label>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input value={bannerForm.ctaText} onChange={(e) => setBannerForm({ ...bannerForm, ctaText: e.target.value })} placeholder="CTA Text" className="px-3 py-2 border rounded-xl" />
              <input value={bannerForm.ctaDestination} onChange={(e) => setBannerForm({ ...bannerForm, ctaDestination: e.target.value })} placeholder="/marketplace" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="datetime-local" value={bannerForm.startsAt} onChange={(e) => setBannerForm({ ...bannerForm, startsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="datetime-local" value={bannerForm.endsAt} onChange={(e) => setBannerForm({ ...bannerForm, endsAt: e.target.value })} className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/banners', {
                      ...bannerForm,
                      displayPriority: Number(bannerForm.displayPriority) || 10,
                      targetPincodes: bannerForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      startsAt: new Date(bannerForm.startsAt).toISOString(),
                      endsAt: new Date(bannerForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Publish Banner
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'referral' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createReferral')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={referralForm.code} onChange={(e) => setReferralForm({ ...referralForm, code: e.target.value.toUpperCase() })} placeholder="Campaign Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={referralForm.name} onChange={(e) => setReferralForm({ ...referralForm, name: e.target.value })} placeholder="Campaign Name" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={referralForm.rewardType} onChange={(e) => setReferralForm({ ...referralForm, rewardType: e.target.value as 'wallet_credit' | 'loyalty_points' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="wallet_credit">Wallet Credit</option>
                <option value="loyalty_points">Loyalty Points</option>
              </select>
              <input type="number" value={referralForm.referrerRewardValue} onChange={(e) => setReferralForm({ ...referralForm, referrerRewardValue: e.target.value })} placeholder="Referrer Reward" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={referralForm.referredRewardValue} onChange={(e) => setReferralForm({ ...referralForm, referredRewardValue: e.target.value })} placeholder="Referred Reward" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={referralForm.minQualifyingOrderRupees} onChange={(e) => setReferralForm({ ...referralForm, minQualifyingOrderRupees: e.target.value })} placeholder="Min Order ₹" className="px-3 py-2 border rounded-xl" />
              <input type="number" value={referralForm.maxReferralsPerCustomer} onChange={(e) => setReferralForm({ ...referralForm, maxReferralsPerCustomer: e.target.value })} placeholder="Max Referrals / User" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const isWallet = referralForm.rewardType === 'wallet_credit';
                    await api.post('/admin/customer-promotions/referrals/campaigns', {
                      code: referralForm.code,
                      name: referralForm.name,
                      rewardType: referralForm.rewardType,
                      referrerRewardValue: isWallet ? Math.round(Number(referralForm.referrerRewardValue) * 100) : Number(referralForm.referrerRewardValue),
                      referredRewardValue: isWallet ? Math.round(Number(referralForm.referredRewardValue) * 100) : Number(referralForm.referredRewardValue),
                      minQualifyingOrderPaise: Math.round(Number(referralForm.minQualifyingOrderRupees || 0) * 100),
                      maxReferralsPerCustomer: Number(referralForm.maxReferralsPerCustomer) || 25,
                      startsAt: new Date(referralForm.startsAt).toISOString(),
                      endsAt: new Date(referralForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Referral Campaign
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'loyalty' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createLoyalty')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={loyaltyForm.code} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, code: e.target.value.toUpperCase() })} placeholder="Campaign Code" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={loyaltyForm.name} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, name: e.target.value })} placeholder="Campaign Name" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={loyaltyForm.pointsPerPurchase} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, pointsPerPurchase: e.target.value })} placeholder="Points / ₹100" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={loyaltyForm.firstOrderBonusPoints} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, firstOrderBonusPoints: e.target.value })} placeholder="1st Order Bonus Pts" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={loyaltyForm.pointValuePaise} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, pointValuePaise: e.target.value })} placeholder="Paise / Point (100=₹1)" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={loyaltyForm.minOrderRupees} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, minOrderRupees: e.target.value })} placeholder="Min Order ₹" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={loyaltyForm.minRedemptionPoints} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, minRedemptionPoints: e.target.value })} placeholder="Min Redeem Pts" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={loyaltyForm.maxRedemptionPerOrderPoints} onChange={(e) => setLoyaltyForm({ ...loyaltyForm, maxRedemptionPerOrderPoints: e.target.value })} placeholder="Max Redeem/Order" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/loyalty/campaigns', {
                      code: loyaltyForm.code,
                      name: loyaltyForm.name,
                      pointsPerPurchase: Number(loyaltyForm.pointsPerPurchase) || 1,
                      spendUnitPaise: Math.round(Number(loyaltyForm.spendUnitRupees || 100) * 100),
                      minOrderPaise: Math.round(Number(loyaltyForm.minOrderRupees || 0) * 100),
                      pointValuePaise: Number(loyaltyForm.pointValuePaise) || 100,
                      bonusPoints: Number(loyaltyForm.bonusPoints) || 0,
                      firstOrderBonusPoints: Number(loyaltyForm.firstOrderBonusPoints) || 0,
                      minRedemptionPoints: Number(loyaltyForm.minRedemptionPoints) || 25,
                      maxRedemptionPerOrderPoints: Number(loyaltyForm.maxRedemptionPerOrderPoints) || 300,
                      startsAt: new Date(loyaltyForm.startsAt).toISOString(),
                      endsAt: new Date(loyaltyForm.endsAt).toISOString(),
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Loyalty Campaign
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'loyalty_adjust' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.adjustPoints')}</h3>
            <select value={adjustForm.customerId} onChange={(e) => setAdjustForm({ ...adjustForm, customerId: e.target.value })} className="w-full px-3 py-2 border rounded-xl bg-white">
              <option value="">Select Customer</option>
              {lookups.customers.map((c: { _id: string; fullName: string; mobile: string }) => (
                <option key={c._id} value={c._id}>{c.fullName} ({c.mobile})</option>
              ))}
            </select>
            <input type="number" value={adjustForm.pointsDelta} onChange={(e) => setAdjustForm({ ...adjustForm, pointsDelta: e.target.value })} placeholder="Points Delta (+ or -)" className="w-full px-3 py-2 border rounded-xl" />
            <input value={adjustForm.reason} onChange={(e) => setAdjustForm({ ...adjustForm, reason: e.target.value })} placeholder="Audit Reason (Required)" className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/loyalty/adjust', {
                      customerId: adjustForm.customerId,
                      pointsDelta: Number(adjustForm.pointsDelta),
                      reason: adjustForm.reason,
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.statusUpdated'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Apply Adjustment
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'notification' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{p('actions.createNotification')}</h3>
            <input value={notifForm.campaignName} onChange={(e) => setNotifForm({ ...notifForm, campaignName: e.target.value })} placeholder="Campaign Name" className="w-full px-3 py-2 border rounded-xl" />
            <div className="grid grid-cols-2 gap-2">
              <input value={notifForm.title} onChange={(e) => setNotifForm({ ...notifForm, title: e.target.value })} placeholder="Title (EN)" className="px-3 py-2 border rounded-xl" />
              <input value={notifForm.titleHi} onChange={(e) => setNotifForm({ ...notifForm, titleHi: e.target.value })} placeholder="Title (HI)" className="px-3 py-2 border rounded-xl" />
            </div>
            <textarea value={notifForm.message} onChange={(e) => setNotifForm({ ...notifForm, message: e.target.value })} placeholder="Message (EN)" rows={3} className="w-full px-3 py-2 border rounded-xl" />
            <input value={notifForm.linkedCouponCode} onChange={(e) => setNotifForm({ ...notifForm, linkedCouponCode: e.target.value.toUpperCase() })} placeholder="Linked Coupon Code (optional)" className="w-full px-3 py-2 border rounded-xl uppercase" />
            <input value={notifForm.pincodesCsv} onChange={(e) => setNotifForm({ ...notifForm, pincodesCsv: e.target.value })} placeholder="Target Pincodes (optional)" className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/customer-promotions/notifications', {
                      ...notifForm,
                      targetPincodes: notifForm.pincodesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                    });
                    setShowModal(null);
                    invalidatePromoAll();
                    onNotify(p('messages.created'));
                  } catch (e) {
                    onNotify(getApiError(e));
                  }
                }}
              >
                Save Campaign
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
