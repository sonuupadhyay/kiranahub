import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BarChart3,
  Boxes,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Filter,
  IndianRupee,
  Landmark,
  Layers,
  Lock,
  Package,
  Percent,
  PieChart as PieChartIcon,
  ReceiptIndianRupee,
  RefreshCw,
  ShoppingBag,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';
import { useRealtimeEvents } from '../../../hooks/useRealtimeEvents';
import { formatDateIST, formatINR } from '../../../utils/format';
import { Badge, Button, Card } from '../../../components/ui/Primitives';

type DatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'last_year'
  | 'custom';

const PRESETS: DatePreset[] = [
  'today',
  'yesterday',
  'last_7_days',
  'last_30_days',
  'this_month',
  'last_month',
  'this_year',
  'last_year',
  'custom',
];

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#6366f1', '#0ea5e9', '#ec4899', '#ef4444', '#64748b'];

const TOOLTIP_STYLE = {
  borderRadius: '14px',
  border: '1px solid #bae6fd',
  boxShadow: '0 14px 32px -8px rgba(15, 23, 42, 0.16)',
  backgroundColor: 'rgba(255, 255, 255, 0.97)',
  fontSize: '12px',
  fontWeight: 600,
};

function SkeletonBox({ className = 'h-32' }: { className?: string }) {
  return <div className={`animate-pulse rounded-2xl bg-slate-200/70 border border-slate-200/50 ${className}`} />;
}

function EmptyVisual({ icon, text }: { icon: ReactNode; text: string }) {
  return (
    <div className="h-full min-h-[168px] flex flex-col items-center justify-center gap-2.5 px-4 py-6 text-center">
      <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-50 via-blue-50 to-indigo-50 border border-sky-100 flex items-center justify-center text-blue-500/75 shadow-xs">
        {icon}
      </div>
      <p className="text-xs font-medium text-slate-400 max-w-xs leading-relaxed">{text}</p>
    </div>
  );
}

function SectionHeading({
  title,
  countText,
  accentClass = 'from-blue-600 to-sky-400',
}: {
  title: string;
  countText?: string;
  accentClass?: string;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className={`h-4 w-1.5 rounded-full bg-gradient-to-b ${accentClass} shadow-xs`} />
      <h3 className="text-xs font-black uppercase tracking-wider text-slate-700">{title}</h3>
      <div className="flex-1 h-px bg-gradient-to-r from-slate-200/90 via-slate-200/40 to-transparent" />
      {countText && (
        <span className="text-[10px] font-extrabold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-white border border-slate-200/80 text-slate-500 shadow-xs">
          {countText}
        </span>
      )}
    </div>
  );
}

function DeltaPill({ delta, label }: { delta: number | null | undefined; label: string }) {
  if (delta === null || delta === undefined || delta === 0) {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-slate-100/90 border border-slate-200/60 text-[10px] font-bold text-slate-500">
        {delta === 0 ? '0%' : '—'}
      </span>
    );
  }
  const positive = delta > 0;
  return (
    <span
      title={label}
      className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold px-2 py-0.5 rounded-full border ${
        positive
          ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
          : 'bg-rose-50 text-rose-700 border-rose-200/80'
      }`}
    >
      {positive ? <ArrowUpRight className="w-3 h-3" /> : <ArrowDownRight className="w-3 h-3" />}
      {positive ? '+' : ''}
      {delta}%
    </span>
  );
}

interface KpiCardProps {
  title: string;
  value: string;
  sub: string;
  icon: ReactNode;
  delta?: number | null;
  vsLabel?: string;
  tone?: 'blue' | 'emerald' | 'amber' | 'rose' | 'indigo' | 'slate';
  loading?: boolean;
  locked?: boolean;
  lockedText?: string;
  onClick?: () => void;
}

function KpiCard({
  title,
  value,
  sub,
  icon,
  delta,
  vsLabel = '',
  tone = 'blue',
  loading,
  locked,
  lockedText,
  onClick,
}: KpiCardProps) {
  const toneStyles: Record<
    string,
    {
      topBar: string;
      surface: string;
      iconWrap: string;
      glowDot: string;
    }
  > = {
    blue: {
      topBar: 'from-blue-600 via-blue-500 to-sky-400',
      surface: 'border-sky-100/90 hover:border-blue-400 from-white via-white to-sky-50/75',
      iconWrap: 'bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-md shadow-blue-500/20',
      glowDot: 'bg-blue-400/15',
    },
    emerald: {
      topBar: 'from-emerald-600 via-emerald-500 to-teal-400',
      surface: 'border-emerald-100/90 hover:border-emerald-400 from-white via-white to-emerald-50/70',
      iconWrap: 'bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-500/20',
      glowDot: 'bg-emerald-400/15',
    },
    amber: {
      topBar: 'from-amber-500 via-amber-400 to-yellow-300',
      surface: 'border-amber-100/90 hover:border-amber-400 from-white via-white to-amber-50/70',
      iconWrap: 'bg-gradient-to-br from-amber-500 to-orange-400 text-white shadow-md shadow-amber-500/20',
      glowDot: 'bg-amber-400/15',
    },
    rose: {
      topBar: 'from-rose-600 via-rose-500 to-pink-400',
      surface: 'border-rose-100/90 hover:border-rose-400 from-white via-white to-rose-50/70',
      iconWrap: 'bg-gradient-to-br from-rose-600 to-pink-500 text-white shadow-md shadow-rose-500/20',
      glowDot: 'bg-rose-400/15',
    },
    indigo: {
      topBar: 'from-indigo-600 via-indigo-500 to-violet-400',
      surface: 'border-indigo-100/90 hover:border-indigo-400 from-white via-white to-indigo-50/70',
      iconWrap: 'bg-gradient-to-br from-indigo-600 to-violet-500 text-white shadow-md shadow-indigo-500/20',
      glowDot: 'bg-indigo-400/15',
    },
    slate: {
      topBar: 'from-slate-700 via-slate-600 to-slate-400',
      surface: 'border-slate-200/90 hover:border-blue-300 from-white via-white to-slate-50/80',
      iconWrap: 'bg-gradient-to-br from-slate-700 to-slate-600 text-white shadow-md shadow-slate-500/20',
      glowDot: 'bg-slate-400/15',
    },
  };

  if (loading) return <SkeletonBox className="h-[154px]" />;

  const style = toneStyles[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={!onClick || locked}
      data-rh-glow="card"
      className={`rh-card-interactive relative overflow-hidden text-left rounded-2xl border bg-gradient-to-br p-4 shadow-card transition-all duration-200 hover:shadow-hover hover:-translate-y-0.5 disabled:opacity-80 disabled:hover:translate-y-0 group ${style.surface}`}
    >
      <div className={`absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r ${locked ? 'from-slate-300 to-slate-400' : style.topBar}`} />
      <div aria-hidden className={`pointer-events-none absolute -right-6 -bottom-6 w-24 h-24 rounded-full blur-2xl ${style.glowDot}`} />

      <div className="relative flex items-start justify-between gap-2 pt-0.5">
        <div
          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${
            locked ? 'bg-slate-200 text-slate-500' : style.iconWrap
          }`}
        >
          {locked ? <Lock className="w-4 h-4" /> : icon}
        </div>
        <div className="flex items-center gap-1.5">
          {!locked && delta !== undefined && <DeltaPill delta={delta} label={vsLabel} />}
          {onClick && !locked && (
            <span className="w-6 h-6 rounded-full bg-white/90 border border-slate-200/80 text-slate-500 group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600 flex items-center justify-center transition-colors shrink-0">
              <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          )}
        </div>
      </div>

      <div className="relative mt-3 text-[11.5px] font-bold text-slate-500 truncate">{title}</div>
      <div className="relative mt-0.5 text-2xl font-black text-slate-900 tracking-tight tabular-nums truncate">
        {locked ? '—' : value}
      </div>
      <div className="relative mt-2.5 pt-2 border-t border-slate-100/90 text-[11px] font-medium text-slate-500 truncate">
        {locked ? lockedText : sub}
      </div>
    </button>
  );
}

export function RetailerOverviewModule({ onNavigate }: { onNavigate: (tab: string) => void }) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const { status: wsStatus, recentEvents } = useRealtimeEvents();

  const [preset, setPreset] = useState<DatePreset>('last_30_days');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [appliedCustom, setAppliedCustom] = useState<{ from: string; to: string }>({ from: '', to: '' });
  const [customError, setCustomError] = useState('');

  const [orderType, setOrderType] = useState<'all' | 'online' | 'pos'>('all');
  const [paymentMethod, setPaymentMethod] = useState('all');
  const [orderStatus, setOrderStatus] = useState('all');
  const [categoryId, setCategoryId] = useState('all');

  const [trendGranularity, setTrendGranularity] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [topSortBy, setTopSortBy] = useState<'revenue' | 'quantity' | 'frequency'>('revenue');
  const [ordersPage, setOrdersPage] = useState(1);

  const [showCurrentTrend, setShowCurrentTrend] = useState(true);
  const [showPrevTrend, setShowPrevTrend] = useState(true);
  const [showGrossRev, setShowGrossRev] = useState(true);
  const [showNetRev, setShowNetRev] = useState(true);

  const [forceFreshNonce, setForceFreshNonce] = useState(0);

  useEffect(() => {
    setOrdersPage(1);
  }, [preset, appliedCustom, orderType, paymentMethod, orderStatus, categoryId]);

  const filterParams = useMemo(() => {
    const qs = new URLSearchParams({
      preset,
      orderType,
      paymentMethod,
      orderStatus,
      categoryId,
    });
    if (preset === 'custom' && appliedCustom.from && appliedCustom.to) {
      qs.set('from', appliedCustom.from);
      qs.set('to', appliedCustom.to);
    }
    if (forceFreshNonce > 0) qs.set('fresh', '1');
    return qs.toString();
  }, [preset, appliedCustom, orderType, paymentMethod, orderStatus, categoryId, forceFreshNonce]);

  const canQueryCustom = preset !== 'custom' || (Boolean(appliedCustom.from) && Boolean(appliedCustom.to));

  const overviewQuery = useQuery({
    queryKey: ['retailer-dash-overview', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) => (await api.get(`/shopkeeper/erp/dashboard/overview?${filterParams}`, { signal })).data.data,
  });

  const salesTrendsQuery = useQuery({
    queryKey: ['retailer-dash-trends', filterParams, trendGranularity],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/sales-trends?${filterParams}&granularity=${trendGranularity}`, { signal })).data.data,
  });

  const monthlyRevQuery = useQuery({
    queryKey: ['retailer-dash-monthly-rev', orderType, paymentMethod, categoryId, forceFreshNonce],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/monthly-revenue?${filterParams}`, { signal })).data.data,
  });

  const orderStatusQuery = useQuery({
    queryKey: ['retailer-dash-order-status', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/order-status?${filterParams}`, { signal })).data.data,
  });

  const categorySalesQuery = useQuery({
    queryKey: ['retailer-dash-category-sales', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/category-sales?${filterParams}`, { signal })).data.data,
  });

  const topProductsQuery = useQuery({
    queryKey: ['retailer-dash-top-products', filterParams, topSortBy],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/top-products?${filterParams}&sortBy=${topSortBy}&limit=8`, { signal })).data.data,
  });

  const customerGrowthQuery = useQuery({
    queryKey: ['retailer-dash-customer-growth', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/customer-growth?${filterParams}`, { signal })).data.data,
  });

  const paymentDistQuery = useQuery({
    queryKey: ['retailer-dash-payment-dist', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/payment-distribution?${filterParams}`, { signal })).data.data,
  });

  const recentOrdersQuery = useQuery({
    queryKey: ['retailer-dash-recent-orders', filterParams, ordersPage],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/recent-orders?${filterParams}&page=${ordersPage}&limit=6`, { signal })).data.data,
  });

  const recentPurchasesQuery = useQuery({
    queryKey: ['retailer-dash-recent-purchases', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/recent-purchases?${filterParams}&limit=6`, { signal })).data.data,
  });

  const lowStockQuery = useQuery({
    queryKey: ['retailer-dash-low-stock'],
    queryFn: async ({ signal }) =>
      (await api.get('/shopkeeper/erp/dashboard/low-stock?limit=10', { signal })).data.data,
  });

  const creditSummaryQuery = useQuery({
    queryKey: ['retailer-dash-credit-summary'],
    queryFn: async ({ signal }) =>
      (await api.get('/shopkeeper/erp/dashboard/credit-summary', { signal })).data.data,
  });

  const recentTxnsQuery = useQuery({
    queryKey: ['retailer-dash-recent-txns', filterParams],
    enabled: canQueryCustom,
    placeholderData: keepPreviousData,
    queryFn: async ({ signal }) =>
      (await api.get(`/shopkeeper/erp/dashboard/recent-transactions?${filterParams}&limit=10`, { signal })).data.data,
  });

  const recentActivityQuery = useQuery({
    queryKey: ['retailer-dash-recent-activity'],
    queryFn: async ({ signal }) =>
      (await api.get('/shopkeeper/erp/dashboard/recent-activity?limit=10', { signal })).data.data,
  });

  const handleManualRefresh = () => {
    setForceFreshNonce((n) => n + 1);
    void qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-dash-'),
    });
  };

  const applyCustomRange = () => {
    if (!fromDate || !toDate) {
      setCustomError(isHindi ? 'कृपया प्रारंभ और समाप्ति दोनों तिथियाँ चुनें।' : 'Please select both From and To dates.');
      return;
    }
    if (fromDate > toDate) {
      setCustomError(isHindi ? 'प्रारंभ तिथि समाप्ति तिथि से बाद की नहीं हो सकती।' : 'From date cannot be after To date.');
      return;
    }
    setCustomError('');
    setAppliedCustom({ from: fromDate, to: toDate });
  };

  const ov = overviewQuery.data;
  const kpis = ov?.kpis;
  const vis = ov?.visibility || {};
  const fin = kpis?.finance;
  const cc = kpis?.customerCredit;
  const wc = kpis?.wholesalerCredit;

  const vsPrev = t('shopkeeper:erp.dashboard.kpi.vsPrev');
  const lockedTitle = t('shopkeeper:erp.dashboard.kpi.lockedTitle');
  const lockedHint = t('shopkeeper:erp.dashboard.kpi.lockedHint');
  const hasSecondaryFilters = orderType !== 'all' || paymentMethod !== 'all' || orderStatus !== 'all' || categoryId !== 'all';

  return (
    <div className="space-y-6 pb-8">
      {/* Executive Command Hero + Attached Glass Filter Dock */}
      <div className="space-y-0">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0d2466] via-[#1d4ed8] to-[#0284c7] p-5 sm:p-6 text-white shadow-[0_20px_44px_-16px_rgba(29,78,216,0.48)] border border-blue-400/20">
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 opacity-20"
            style={{
              backgroundImage: 'radial-gradient(rgba(255,255,255,0.35) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -top-24 -right-16 w-72 h-72 rounded-full bg-amber-300/25 blur-3xl"
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -bottom-24 left-12 w-64 h-64 rounded-full bg-sky-300/20 blur-3xl"
          />

          <div className="relative space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 backdrop-blur-xs border border-white/25 text-[10px] font-extrabold uppercase tracking-widest text-amber-200">
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        wsStatus === 'connected' ? 'bg-emerald-300 animate-pulse' : 'bg-amber-300'
                      }`}
                    />
                    {wsStatus === 'connected'
                      ? isHindi
                        ? 'लाइव सिंक सक्रिय'
                        : 'Real-Time Sync'
                      : wsStatus === 'reconnecting'
                      ? isHindi
                        ? 'पुनः कनेक्ट हो रहा है'
                        : 'Reconnecting'
                      : isHindi
                      ? 'ऑफ़लाइन'
                      : 'Offline'}
                  </span>

                  {ov?.lastRefreshedAt && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-white/10 border border-white/15 text-[10.5px] font-semibold text-blue-100">
                      <Clock className="w-3 h-3 text-sky-200" />
                      {t('shopkeeper:erp.dashboard.lastUpdated')}: {formatDateIST(ov.lastRefreshedAt)}
                    </span>
                  )}

                  {ov?.reportingPeriod && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-slate-950/25 border border-white/15 text-[10.5px] font-semibold text-sky-100">
                      <Calendar className="w-3 h-3 text-amber-200" />
                      {formatDateIST(ov.reportingPeriod.from)} → {formatDateIST(ov.reportingPeriod.to)} ({ov.reportingPeriod.timezone})
                    </span>
                  )}
                </div>

                <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                  {t('shopkeeper:erp.dashboard.title')}
                </h2>
                <p className="text-xs sm:text-[13px] text-blue-100/90 max-w-2xl">
                  {t('shopkeeper:erp.dashboard.subtitle')}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  onClick={handleManualRefresh}
                  disabled={overviewQuery.isFetching}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/12 hover:bg-white/22 border border-white/25 text-xs font-bold text-white backdrop-blur-xs transition-all active:scale-[0.98]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${overviewQuery.isFetching ? 'animate-spin' : ''}`} />
                  {t('shopkeeper:erp.dashboard.refresh')}
                </button>

                {vis.canManagePos !== false && (
                  <Button size="sm" variant="accent" onClick={() => onNavigate('pos')}>
                    <ReceiptIndianRupee className="w-3.5 h-3.5" />
                    {t('shopkeeper:erp.dashboard.openPos')}
                  </Button>
                )}

                {vis.canViewWholesale !== false && (
                  <button
                    type="button"
                    onClick={() => onNavigate('wholesale_discover')}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-blue-900 hover:bg-sky-50 text-xs font-extrabold shadow-sm transition-all active:scale-[0.98]"
                  >
                    <Package className="w-3.5 h-3.5 text-blue-600" />
                    {t('shopkeeper:erp.dashboard.buyWholesale')}
                  </button>
                )}
              </div>
            </div>

            {/* Executive Snapshot Strip inside Hero */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-2">
              <div className="rounded-2xl bg-white/10 backdrop-blur-xs border border-white/15 px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-100/80">
                    {isHindi ? 'B2C सक्रिय बिक्री' : 'B2C Channel Flow'}
                  </div>
                  <div className="text-sm font-black text-white tabular-nums mt-0.5">
                    {formatINR(kpis?.totalSales?.valuePaise || 0)}
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-white/15 text-sky-100">
                  {kpis?.totalOrders?.count || 0} {isHindi ? 'ऑर्डर' : 'orders'}
                </span>
              </div>

              <div className="rounded-2xl bg-white/10 backdrop-blur-xs border border-white/15 px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-100/80">
                    {isHindi ? 'शुद्ध बही शेष' : 'Net Available Balance'}
                  </div>
                  <div className="text-sm font-black text-white tabular-nums mt-0.5">
                    {fin?.authorized && fin?.availableBalance ? formatINR(fin.availableBalance.availablePaise || 0) : '—'}
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-emerald-400/20 text-emerald-100">
                  {fin?.authorized && fin?.pendingPayout ? formatINR(fin.pendingPayout.totalPaise || 0) : '—'}{' '}
                  {isHindi ? 'लंबित' : 'pending'}
                </span>
              </div>

              <div className="rounded-2xl bg-white/10 backdrop-blur-xs border border-white/15 px-3.5 py-2.5 flex items-center justify-between">
                <div>
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-100/80">
                    {isHindi ? 'स्टॉक व क्रेडिट स्थिति' : 'Stock & Credit Health'}
                  </div>
                  <div className="text-sm font-black text-white tabular-nums mt-0.5">
                    {kpis?.lowStockProducts?.count || 0} {isHindi ? 'कम स्टॉक SKU' : 'Low Stock SKUs'}
                  </div>
                </div>
                <span className="text-[11px] font-bold px-2 py-0.5 rounded-lg bg-amber-300/25 text-amber-100">
                  {kpis?.lowStockProducts?.activeCatalogCount || 0} {isHindi ? 'सक्रिय' : 'active'}
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Attached Filter Dock */}
        <Card className="-mt-3 mx-1 sm:mx-2 p-3 sm:p-4 space-y-2.5 border-sky-100/90 shadow-lg bg-white/95 backdrop-blur-md">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl bg-slate-100/90 border border-slate-200/60 w-full xl:w-auto">
              {PRESETS.map((p) => (
                <button
                  key={p}
                  type="button"
                  onClick={() => {
                    setPreset(p);
                    setCustomError('');
                  }}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all duration-150 ${
                    preset === p
                      ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-sm shadow-blue-600/25'
                      : 'text-slate-600 hover:bg-white hover:text-blue-700'
                  }`}
                >
                  {t(`shopkeeper:erp.dashboard.presets.${p}`)}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <select
                aria-label={t('shopkeeper:erp.dashboard.filters.orderType')}
                value={orderType}
                onChange={(e) => setOrderType(e.target.value as 'all' | 'online' | 'pos')}
                className={`h-8 px-2.5 rounded-xl border text-xs font-semibold transition ${
                  orderType !== 'all'
                    ? 'border-blue-400 bg-blue-50 text-blue-800'
                    : 'border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-white'
                }`}
              >
                <option value="all">{t('shopkeeper:erp.dashboard.filters.allChannels')}</option>
                <option value="online">{t('shopkeeper:erp.dashboard.filters.onlineOnly')}</option>
                <option value="pos">{t('shopkeeper:erp.dashboard.filters.posOnly')}</option>
              </select>

              <select
                aria-label={t('shopkeeper:erp.dashboard.filters.paymentMethod')}
                value={paymentMethod}
                onChange={(e) => setPaymentMethod(e.target.value)}
                className={`h-8 px-2.5 rounded-xl border text-xs font-semibold transition ${
                  paymentMethod !== 'all'
                    ? 'border-blue-400 bg-blue-50 text-blue-800'
                    : 'border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-white'
                }`}
              >
                <option value="all">{t('shopkeeper:erp.dashboard.filters.allMethods')}</option>
                <option value="upi">UPI</option>
                <option value="card">Card</option>
                <option value="netbanking">Net Banking</option>
                <option value="cash">COD / Cash</option>
                <option value="shopkeeper_credit">Retailer Credit / Khata</option>
                <option value="lender_financing">Third-Party Lender</option>
              </select>

              <select
                aria-label={t('shopkeeper:erp.dashboard.filters.orderStatus')}
                value={orderStatus}
                onChange={(e) => setOrderStatus(e.target.value)}
                className={`h-8 px-2.5 rounded-xl border text-xs font-semibold transition ${
                  orderStatus !== 'all'
                    ? 'border-blue-400 bg-blue-50 text-blue-800'
                    : 'border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-white'
                }`}
              >
                <option value="all">{t('shopkeeper:erp.dashboard.filters.allStatuses')}</option>
                <option value="pending">Pending</option>
                <option value="confirmed">Confirmed</option>
                <option value="accepted">Accepted</option>
                <option value="processing">Processing</option>
                <option value="packed">Packed</option>
                <option value="dispatched">Dispatched</option>
                <option value="out_for_delivery">Out for Delivery</option>
                <option value="delivered">Delivered</option>
                <option value="partially_delivered">Partially Delivered</option>
                <option value="cancelled">Cancelled</option>
              </select>

              <select
                aria-label={t('shopkeeper:erp.dashboard.filters.category')}
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                className={`h-8 px-2.5 rounded-xl border text-xs font-semibold transition ${
                  categoryId !== 'all'
                    ? 'border-blue-400 bg-blue-50 text-blue-800'
                    : 'border-slate-200/90 bg-slate-50/80 text-slate-700 hover:bg-white'
                }`}
              >
                <option value="all">{t('shopkeeper:erp.dashboard.filters.allCategories')}</option>
                {(ov?.categories || []).map((c: { _id: string; name: string; nameI18n?: { hi?: string } }) => (
                  <option key={c._id} value={c._id}>
                    {isHindi && c.nameI18n?.hi ? c.nameI18n.hi : c.name}
                  </option>
                ))}
              </select>

              {hasSecondaryFilters && (
                <button
                  type="button"
                  onClick={() => {
                    setOrderType('all');
                    setPaymentMethod('all');
                    setOrderStatus('all');
                    setCategoryId('all');
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold transition"
                >
                  <Filter className="w-3 h-3" />
                  {isHindi ? 'फ़िल्टर रीसेट' : 'Reset'}
                </button>
              )}
            </div>
          </div>

          {preset === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100">
              <label className="text-[11px] font-bold text-slate-600">
                {t('shopkeeper:erp.dashboard.filters.from')}:
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="ml-1.5 h-8 px-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                />
              </label>
              <label className="text-[11px] font-bold text-slate-600">
                {t('shopkeeper:erp.dashboard.filters.to')}:
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="ml-1.5 h-8 px-2.5 rounded-xl border border-slate-200 text-xs bg-white"
                />
              </label>
              <Button size="sm" onClick={applyCustomRange}>
                {t('shopkeeper:erp.dashboard.filters.apply')}
              </Button>
              {customError && <span className="text-xs font-semibold text-rose-600">{customError}</span>}
            </div>
          )}
        </Card>
      </div>

      {overviewQuery.isError && (
        <div className="p-4 rounded-2xl border border-rose-200 bg-rose-50 text-rose-800 text-xs font-bold flex items-center justify-between gap-2">
          <span>
            {t('shopkeeper:erp.dashboard.charts.apiError')} ({getApiError(overviewQuery.error)})
          </span>
          <Button size="sm" variant="outline" onClick={handleManualRefresh}>
            {t('shopkeeper:erp.dashboard.refresh')}
          </Button>
        </div>
      )}

      {/* GROUP 1: SALES & REVENUE (KPI 1, 2, 3, 8) */}
      <div className="space-y-3">
        <SectionHeading
          title={t('shopkeeper:erp.dashboard.groups.salesRevenue')}
          countText="4 KPIs"
          accentClass="from-blue-600 to-sky-400"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.totalSales')}
            value={formatINR(kpis?.totalSales?.valuePaise || 0)}
            sub={`${formatINR(kpis?.totalSales?.grossOnlinePaise || 0)} ${isHindi ? 'ऑनलाइन' : 'Online'} • ${formatINR(
              kpis?.totalSales?.grossPosPaise || 0
            )} POS`}
            delta={kpis?.totalSales?.deltaPct}
            vsLabel={vsPrev}
            icon={<ShoppingBag className="w-4 h-4" />}
            tone="blue"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('b2c_orders')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.todaysSales')}
            value={formatINR(kpis?.todaysSales?.valuePaise || 0)}
            sub={`${isHindi ? 'आज (IST)' : 'Business Day'}: ${kpis?.todaysSales?.businessDateIst || 'IST'}`}
            delta={kpis?.todaysSales?.deltaPct}
            vsLabel={isHindi ? 'कल से' : 'vs yesterday'}
            icon={<TrendingUp className="w-4 h-4" />}
            tone="emerald"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('pos')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.monthlyRevenue')}
            value={formatINR(kpis?.monthlyRevenue?.netPaise || 0)}
            sub={`${isHindi ? 'सकल' : 'Gross'}: ${formatINR(kpis?.monthlyRevenue?.grossPaise || 0)} (${
              kpis?.monthlyRevenue?.monthLabel || ''
            })`}
            delta={kpis?.monthlyRevenue?.deltaPct}
            vsLabel={vsPrev}
            icon={<IndianRupee className="w-4 h-4" />}
            tone="indigo"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('reports')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.aov')}
            value={formatINR(kpis?.averageOrderValue?.valuePaise || 0)}
            sub={`${kpis?.averageOrderValue?.eligibleOrdersCount || 0} ${
              isHindi ? 'योग्य B2C ऑर्डर' : 'eligible B2C orders'
            }`}
            delta={kpis?.averageOrderValue?.deltaPct}
            vsLabel={vsPrev}
            icon={<ReceiptIndianRupee className="w-4 h-4" />}
            tone="slate"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('b2c_orders')}
          />
        </div>
      </div>

      {/* GROUP 2: ORDERS & CUSTOMERS (KPI 4, 5, 6, 7) */}
      <div className="space-y-3">
        <SectionHeading
          title={t('shopkeeper:erp.dashboard.groups.ordersCustomers')}
          countText="4 KPIs"
          accentClass="from-indigo-600 to-violet-400"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.totalOrders')}
            value={String(kpis?.totalOrders?.count || 0)}
            sub={`${kpis?.totalOrders?.onlineCount || 0} ${isHindi ? 'ऑनलाइन' : 'Online'} • ${
              kpis?.totalOrders?.posCount || 0
            } POS`}
            delta={kpis?.totalOrders?.deltaPct}
            vsLabel={vsPrev}
            icon={<Package className="w-4 h-4" />}
            tone="blue"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('b2c_orders')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.pendingOrders')}
            value={String(kpis?.pendingOrders?.count || 0)}
            sub={isHindi ? 'स्वीकृति / पैकिंग / डिलीवरी शेष' : 'Awaiting acceptance, packing or delivery'}
            delta={kpis?.pendingOrders?.deltaPct}
            vsLabel={vsPrev}
            icon={<Clock className="w-4 h-4" />}
            tone="amber"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('b2c_orders')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.completedOrders')}
            value={String(kpis?.completedOrders?.count || 0)}
            sub={`${kpis?.completedOrders?.onlineDeliveredCount || 0} ${isHindi ? 'डिलीवर' : 'Delivered'} • ${
              kpis?.completedOrders?.partialDeliveredCount || 0
            } ${isHindi ? 'आंशिक' : 'Partial'}`}
            delta={kpis?.completedOrders?.deltaPct}
            vsLabel={vsPrev}
            icon={<CheckCircle2 className="w-4 h-4" />}
            tone="emerald"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('delivery')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.totalCustomers')}
            value={String(kpis?.totalCustomers?.lifetimeCount || 0)}
            sub={`${kpis?.totalCustomers?.periodCount || 0} ${isHindi ? 'अवधि सक्रिय' : 'in window'} • ${
              kpis?.totalCustomers?.walkInPosCount || 0
            } ${isHindi ? 'वॉक-इन POS' : 'walk-in POS'}`}
            delta={kpis?.totalCustomers?.deltaPct}
            vsLabel={vsPrev}
            icon={<Users className="w-4 h-4" />}
            tone="indigo"
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('customers')}
          />
        </div>
      </div>

      {/* GROUP 3: FINANCE (KPI 9, 10, 11, 12 — RBAC GATED ON BACKEND) */}
      <div className="space-y-3">
        <SectionHeading
          title={t('shopkeeper:erp.dashboard.groups.finance')}
          countText="4 KPIs"
          accentClass="from-emerald-600 to-teal-400"
        />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.totalCommission')}
            value={formatINR(fin?.commission?.totalPaise || 0)}
            sub={`${isHindi ? 'निपटान' : 'Settled'}: ${formatINR(fin?.commission?.settledPaise || 0)} • ${
              isHindi ? 'लंबित' : 'Pending'
            }: ${formatINR(fin?.commission?.pendingPaise || 0)}`}
            delta={fin?.commission?.deltaPct}
            vsLabel={vsPrev}
            icon={<Percent className="w-4 h-4" />}
            tone="amber"
            loading={overviewQuery.isLoading}
            locked={!fin?.authorized || !fin?.commission}
            lockedText={lockedHint}
            onClick={() => onNavigate('commission')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.netEarnings')}
            value={formatINR(fin?.netEarnings?.totalPaise || 0)}
            sub={`${isHindi ? 'बिक्री - कमीशन व रिफंड' : 'Sales minus deductions'}: -${formatINR(
              fin?.netEarnings?.deductionsPaise || 0
            )}`}
            delta={fin?.netEarnings?.deltaPct}
            vsLabel={vsPrev}
            icon={<TrendingUp className="w-4 h-4" />}
            tone="emerald"
            loading={overviewQuery.isLoading}
            locked={!fin?.authorized || !fin?.netEarnings}
            lockedText={lockedHint}
            onClick={() => onNavigate('finance')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.pendingPayout')}
            value={formatINR(fin?.pendingPayout?.totalPaise || 0)}
            sub={`${fin?.pendingPayout?.pendingBatchesCount || 0} ${isHindi ? 'बैच' : 'batches'} • ${
              fin?.pendingPayout?.failedCount || 0
            } ${isHindi ? 'विफल' : 'failed'}`}
            icon={<Clock className="w-4 h-4" />}
            tone="blue"
            loading={overviewQuery.isLoading}
            locked={!fin?.authorized || !fin?.pendingPayout}
            lockedText={lockedHint}
            onClick={() => onNavigate('finance')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.availableBalance')}
            value={formatINR(fin?.availableBalance?.availablePaise || 0)}
            sub={`${isHindi ? 'होल्ड' : 'On Hold'}: ${formatINR(fin?.availableBalance?.onHoldPaise || 0)} • COD: ${formatINR(
              fin?.availableBalance?.codPendingRemittancePaise || 0
            )}`}
            icon={<Landmark className="w-4 h-4" />}
            tone="indigo"
            loading={overviewQuery.isLoading}
            locked={!fin?.authorized || !fin?.availableBalance}
            lockedText={lockedHint}
            onClick={() => onNavigate('finance')}
          />
        </div>
      </div>

      {/* GROUP 4: SEPARATE CREDIT LEDGERS + LOW STOCK (KPI 13, 14, 15) */}
      <div className="space-y-3">
        <SectionHeading
          title={t('shopkeeper:erp.dashboard.groups.creditInventory')}
          countText="3 KPIs"
          accentClass="from-amber-500 to-rose-400"
        />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.customerCredit')}
            value={formatINR(cc?.outstandingPaise || 0)}
            sub={`${isHindi ? 'अतिदेय' : 'Overdue'}: ${formatINR(cc?.overduePaise || 0)} • ${
              cc?.activeAccountsCount || 0
            } ${isHindi ? 'सक्रिय खाते' : 'accounts'}`}
            icon={<Wallet className="w-4 h-4" />}
            tone="emerald"
            loading={overviewQuery.isLoading}
            locked={!cc?.authorized}
            lockedText={lockedTitle}
            onClick={() => onNavigate('khata')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.wholesalerCredit')}
            value={formatINR(wc?.outstandingPaise || 0)}
            sub={`${isHindi ? 'अतिदेय' : 'Overdue'}: ${formatINR(wc?.overduePaise || 0)} • ${
              isHindi ? 'आगामी 7 दिन' : 'Due 7d'
            }: ${formatINR(wc?.upcomingDuePaise || 0)}`}
            icon={<CreditCard className="w-4 h-4" />}
            tone="amber"
            loading={overviewQuery.isLoading}
            locked={!wc?.authorized}
            lockedText={lockedTitle}
            onClick={() => onNavigate('wholesale_credit')}
          />
          <KpiCard
            title={t('shopkeeper:erp.dashboard.kpi.lowStock')}
            value={String(kpis?.lowStockProducts?.count || 0)}
            sub={`${kpis?.lowStockProducts?.outOfStockCount || 0} ${isHindi ? 'आउट ऑफ स्टॉक' : 'Out of Stock'} • ${
              kpis?.lowStockProducts?.activeCatalogCount || 0
            } ${isHindi ? 'सक्रिय SKU' : 'active SKUs'}`}
            icon={<Boxes className="w-4 h-4" />}
            tone={(kpis?.lowStockProducts?.count || 0) > 0 ? 'rose' : 'slate'}
            loading={overviewQuery.isLoading}
            onClick={() => onNavigate('inventory')}
          />
        </div>
      </div>

      {/* ALL 7 CHARTS SECTION */}
      {/* Chart 1 (Sales Trends) + Chart 2 (Monthly Gross vs Net Revenue) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-sm shadow-blue-500/20 flex items-center justify-center shrink-0">
                <TrendingUp className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.salesTrends')}</h3>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  <button
                    type="button"
                    onClick={() => setShowCurrentTrend((v) => !v)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition ${
                      showCurrentTrend ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-400 border-slate-200'
                    }`}
                  >
                    ● {t('shopkeeper:erp.dashboard.charts.currentSales')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowPrevTrend((v) => !v)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition ${
                      showPrevTrend ? 'bg-amber-50 text-amber-800 border-amber-200' : 'bg-slate-100 text-slate-400 border-slate-200'
                    }`}
                  >
                    ● {t('shopkeeper:erp.dashboard.charts.previousSales')}
                  </button>
                </div>
              </div>
            </div>
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100/90 border border-slate-200/70">
              {(['daily', 'weekly', 'monthly'] as const).map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => setTrendGranularity(g)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    trendGranularity === g ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {t(`shopkeeper:erp.dashboard.charts.${g}`)}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            {salesTrendsQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : salesTrendsQuery.isError ? (
              <EmptyVisual icon={<WifiOff className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.apiError')} />
            ) : !(salesTrendsQuery.data?.series || []).length ? (
              <EmptyVisual icon={<TrendingUp className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={salesTrendsQuery.data.series}>
                  <defs>
                    <linearGradient id="rhCurrSalesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#2563eb" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#2563eb" stopOpacity={0.02} />
                    </linearGradient>
                    <linearGradient id="rhPrevSalesFill" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.22} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.01} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => `₹${v.toLocaleString('en-IN')}`} />
                  {showCurrentTrend && (
                    <Area
                      type="monotone"
                      dataKey="salesInr"
                      name={t('shopkeeper:erp.dashboard.charts.currentSales')}
                      stroke="#2563eb"
                      fill="url(#rhCurrSalesFill)"
                      strokeWidth={2.4}
                    />
                  )}
                  {showPrevTrend && (
                    <Area
                      type="monotone"
                      dataKey="previousSalesInr"
                      name={t('shopkeeper:erp.dashboard.charts.previousSales')}
                      stroke="#f59e0b"
                      fill="url(#rhPrevSalesFill)"
                      strokeWidth={2}
                      strokeDasharray="4 4"
                    />
                  )}
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>

        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-sm shadow-emerald-500/20 flex items-center justify-center shrink-0">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.monthlyRevenue')}</h3>
                <div className="flex flex-wrap items-center gap-1.5 mt-1">
                  <button
                    type="button"
                    onClick={() => setShowGrossRev((v) => !v)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition ${
                      showGrossRev ? 'bg-blue-50 text-blue-700 border-blue-200' : 'bg-slate-100 text-slate-400 border-slate-200'
                    }`}
                  >
                    ● {t('shopkeeper:erp.dashboard.charts.grossRev')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowNetRev((v) => !v)}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border transition ${
                      showNetRev ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-400 border-slate-200'
                    }`}
                  >
                    ● {t('shopkeeper:erp.dashboard.charts.netRev')}
                  </button>
                </div>
              </div>
            </div>
            {monthlyRevQuery.data?.series?.length > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-slate-50 border border-slate-200 text-[11px] font-bold text-slate-700">
                {monthlyRevQuery.data.series[monthlyRevQuery.data.series.length - 1].trendDirection === 'down' ? (
                  <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
                ) : (
                  <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                )}
                {monthlyRevQuery.data.series[monthlyRevQuery.data.series.length - 1].month}
              </span>
            )}
          </div>

          <div className="h-64 w-full">
            {monthlyRevQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : monthlyRevQuery.isError ? (
              <EmptyVisual icon={<WifiOff className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.apiError')} />
            ) : !(monthlyRevQuery.data?.series || []).length ? (
              <EmptyVisual icon={<BarChart3 className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyRevQuery.data.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="month" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => `₹${v.toLocaleString('en-IN')}`} />
                  {showGrossRev && (
                    <Bar
                      dataKey="grossRevenueInr"
                      name={t('shopkeeper:erp.dashboard.charts.grossRev')}
                      fill="#2563eb"
                      radius={[8, 8, 0, 0]}
                    />
                  )}
                  {showNetRev && vis.canViewFinance !== false && (
                    <Bar
                      dataKey="netRevenueInr"
                      name={t('shopkeeper:erp.dashboard.charts.netRev')}
                      fill="#10b981"
                      radius={[8, 8, 0, 0]}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* Chart 3 (Order Status Donut) + Chart 4 (Category-Wise Sales) + Chart 7 (Payment Distribution) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-xs flex items-center justify-center shrink-0">
                <PieChartIcon className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.orderStatus')}</h3>
            </div>
            <Badge tone="blue">{orderStatusQuery.data?.totalOrders || 0}</Badge>
          </div>
          <div className="h-52 w-full">
            {orderStatusQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : !(orderStatusQuery.data?.distribution || []).length ? (
              <EmptyVisual icon={<PieChartIcon className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={orderStatusQuery.data.distribution}
                    dataKey="count"
                    nameKey="status"
                    innerRadius={46}
                    outerRadius={78}
                    paddingAngle={3}
                  >
                    {orderStatusQuery.data.distribution.map((_: unknown, idx: number) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
            {(orderStatusQuery.data?.distribution || []).map(
              (s: { status: string; count: number; percentage: number }, idx: number) => (
                <div key={s.status} className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-100">
                  <span className="flex items-center gap-2 font-semibold text-slate-700 capitalize">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: CHART_COLORS[idx % CHART_COLORS.length] }}
                    />
                    {s.status.replace(/_/g, ' ')}
                  </span>
                  <span className="font-extrabold text-slate-900 tabular-nums">
                    {s.count} ({s.percentage}%)
                  </span>
                </div>
              )
            )}
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-500 text-white shadow-xs flex items-center justify-center shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.categorySales')}</h3>
          </div>
          <div className="h-52 w-full">
            {categorySalesQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : !(categorySalesQuery.data?.categories || []).length ? (
              <EmptyVisual icon={<Layers className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categorySalesQuery.data.categories.slice(0, 7)}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="categoryName" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => `₹${v.toLocaleString('en-IN')}`} />
                  <Bar dataKey="revenueInr" fill="#6366f1" radius={[7, 7, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
            {(categorySalesQuery.data?.categories || []).slice(0, 6).map(
              (c: { categoryName: string; categoryNameHi?: string; revenuePaise: number; quantity: number; contributionPct: number }) => (
                <div key={c.categoryName} className="flex items-center justify-between px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-100">
                  <span className="font-semibold text-slate-700 truncate">
                    {isHindi && c.categoryNameHi ? c.categoryNameHi : c.categoryName} ({c.quantity})
                  </span>
                  <span className="font-extrabold text-slate-900 shrink-0 tabular-nums">
                    {formatINR(c.revenuePaise)} ({c.contributionPct}%)
                  </span>
                </div>
              )
            )}
          </div>
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-xs flex items-center justify-center shrink-0">
              <CreditCard className="w-4 h-4" />
            </div>
            <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.paymentDistribution')}</h3>
          </div>
          <div className="h-52 w-full">
            {paymentDistQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : !(paymentDistQuery.data?.methods || []).length ? (
              <EmptyVisual icon={<CreditCard className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={paymentDistQuery.data.methods}
                    dataKey="recognizedPaise"
                    nameKey="method"
                    innerRadius={46}
                    outerRadius={78}
                    paddingAngle={3}
                  >
                    {paymentDistQuery.data.methods.map((_: unknown, idx: number) => (
                      <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={TOOLTIP_STYLE} formatter={(v: number) => formatINR(v)} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="space-y-1.5 max-h-36 overflow-y-auto text-[11px]">
            {(paymentDistQuery.data?.methods || []).map(
              (m: {
                method: string;
                recognizedPaise: number;
                recognizedCount: number;
                pendingCodPaise: number;
                failedCount: number;
                refundedCount: number;
                percentage: number;
              }) => (
                <div key={m.method} className="px-2.5 py-1.5 rounded-xl bg-slate-50/90 border border-slate-100 space-y-0.5">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-slate-800 uppercase">{m.method.replace(/_/g, ' ')}</span>
                    <span className="font-black text-slate-900 tabular-nums">
                      {formatINR(m.recognizedPaise)} ({m.percentage}%)
                    </span>
                  </div>
                  {(m.pendingCodPaise > 0 || m.failedCount > 0 || m.refundedCount > 0) && (
                    <div className="text-[10px] text-slate-500 flex flex-wrap gap-2">
                      {m.pendingCodPaise > 0 && (
                        <span className="text-amber-700 font-semibold">
                          Uncollected COD: {formatINR(m.pendingCodPaise)}
                        </span>
                      )}
                      {m.failedCount > 0 && <span className="text-rose-600 font-semibold">Failed: {m.failedCount}</span>}
                      {m.refundedCount > 0 && <span className="text-indigo-600 font-semibold">Refunded: {m.refundedCount}</span>}
                    </div>
                  )}
                </div>
              )
            )}
          </div>
        </Card>
      </div>

      {/* Chart 5 (Top Products Ranked + Progress Bar) + Chart 6 (Customer Growth) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.topProducts')}</h3>
            </div>
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100/90 border border-slate-200/70">
              {(['revenue', 'quantity', 'frequency'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => setTopSortBy(s)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-bold transition ${
                    topSortBy === s ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {s === 'revenue'
                    ? t('shopkeeper:erp.dashboard.charts.sortRevenue')
                    : s === 'quantity'
                    ? t('shopkeeper:erp.dashboard.charts.sortQty')
                    : t('shopkeeper:erp.dashboard.charts.sortFreq')}
                </button>
              ))}
            </div>
          </div>

          {topProductsQuery.isLoading ? (
            <SkeletonBox className="h-60" />
          ) : !(topProductsQuery.data?.products || []).length ? (
            <EmptyVisual icon={<ShoppingBag className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {topProductsQuery.data.products.map(
                (
                  p: {
                    productId: string;
                    name: string;
                    sku: string;
                    imageUrl?: string;
                    quantitySold: number;
                    revenuePaise: number;
                    orderFrequency: number;
                    contributionPct: number;
                    currentStock: number;
                  },
                  idx: number
                ) => (
                  <div
                    key={p.productId}
                    className="p-3 rounded-xl border border-slate-100 bg-white/80 hover:border-blue-300 transition space-y-2"
                  >
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-lg text-[10px] font-black flex items-center justify-center shrink-0 ${
                            idx === 0
                              ? 'bg-amber-100 text-amber-800 border border-amber-300'
                              : idx === 1
                              ? 'bg-slate-200 text-slate-800'
                              : idx === 2
                              ? 'bg-orange-100 text-orange-800'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          #{idx + 1}
                        </span>
                        {p.imageUrl ? (
                          <img src={p.imageUrl} alt={p.name} className="w-9 h-9 rounded-lg object-cover border shrink-0" />
                        ) : (
                          <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0">
                            <Package className="w-4 h-4" />
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 truncate">{p.name}</div>
                          <div className="text-[10px] text-slate-500">
                            {p.sku} • {isHindi ? 'स्टॉक' : 'Stock'}: {p.currentStock} • {p.orderFrequency}{' '}
                            {isHindi ? 'ऑर्डर' : 'orders'}
                          </div>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-black text-slate-900 tabular-nums">{formatINR(p.revenuePaise)}</div>
                        <div className="text-[10px] font-semibold text-slate-500 tabular-nums">
                          {p.quantitySold} qty ({p.contributionPct}%)
                        </div>
                      </div>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-blue-600 to-sky-400"
                        style={{ width: `${Math.min(100, Math.max(4, p.contributionPct))}%` }}
                      />
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-600 to-violet-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.charts.customerGrowth')}</h3>
                <p className="text-[11px] text-slate-500">
                  {isHindi ? 'कुल पंजीकृत ग्राहक' : 'Registered Customers'}:{' '}
                  <strong className="text-slate-800">{customerGrowthQuery.data?.totalLifetimeRegisteredCustomers || 0}</strong> •{' '}
                  {isHindi ? 'वॉक-इन गेस्ट POS' : 'Walk-in Guest POS'}:{' '}
                  <strong className="text-slate-800">{customerGrowthQuery.data?.guestWalkInPosOrders || 0}</strong>
                </p>
              </div>
            </div>
          </div>

          <div className="h-60 w-full">
            {customerGrowthQuery.isLoading ? (
              <SkeletonBox className="h-full" />
            ) : !(customerGrowthQuery.data?.series || []).length ? (
              <EmptyVisual icon={<UserCheck className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.charts.noData')} />
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={customerGrowthQuery.data.series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="period" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Bar
                    dataKey="newCustomers"
                    name={t('shopkeeper:erp.dashboard.charts.newCustomers')}
                    fill="#2563eb"
                    radius={[6, 6, 0, 0]}
                  />
                  <Bar
                    dataKey="returningCustomers"
                    name={t('shopkeeper:erp.dashboard.charts.returningCustomers')}
                    fill="#10b981"
                    radius={[6, 6, 0, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </Card>
      </div>

      {/* OPERATIONAL SECTIONS A–F */}
      {/* A: Recent Customer Orders & B: Recent Wholesale Purchases */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.recentOrders')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('b2c_orders')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {recentOrdersQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : !(recentOrdersQuery.data?.orders || []).length ? (
            <EmptyVisual icon={<ShoppingBag className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyOrders')} />
          ) : (
            <div className="space-y-2">
              {recentOrdersQuery.data.orders.map(
                (o: {
                  _id: string;
                  orderNumber: string;
                  totalPaise: number;
                  paymentStatus: string;
                  status: string;
                  createdAt: string;
                  buyerId?: { fullName?: string; mobile?: string };
                }) => (
                  <div key={o._id} className="p-3 rounded-xl border border-slate-100 bg-white/80 hover:border-blue-200 transition flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900">{o.orderNumber}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {o.buyerId?.fullName || 'Customer'} • {formatDateIST(o.createdAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0 flex items-center gap-2">
                      <div>
                        <div className="font-black text-slate-900 tabular-nums">{formatINR(o.totalPaise)}</div>
                        <div className="flex items-center justify-end gap-1 mt-0.5">
                          <Badge tone={o.status === 'delivered' ? 'green' : o.status === 'cancelled' ? 'red' : 'blue'}>
                            {o.status.replace(/_/g, ' ')}
                          </Badge>
                          <Badge tone={o.paymentStatus === 'paid' ? 'green' : 'amber'}>{o.paymentStatus}</Badge>
                        </div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => onNavigate('b2c_orders')}>
                        {isHindi ? 'कार्रवाई' : 'Manage'}
                      </Button>
                    </div>
                  </div>
                )
              )}
              {(recentOrdersQuery.data?.total || 0) > 6 && (
                <div className="flex items-center justify-between pt-2 text-xs border-t border-slate-100">
                  <Button size="sm" variant="ghost" disabled={ordersPage <= 1} onClick={() => setOrdersPage((p) => p - 1)}>
                    {isHindi ? 'पिछला' : 'Prev'}
                  </Button>
                  <span className="text-slate-500 font-semibold">
                    {isHindi ? 'पृष्ठ' : 'Page'} {ordersPage}
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={ordersPage * 6 >= (recentOrdersQuery.data?.total || 0)}
                    onClick={() => setOrdersPage((p) => p + 1)}
                  >
                    {isHindi ? 'अगला' : 'Next'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <Package className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.recentPurchases')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('wholesale_orders')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {recentPurchasesQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : recentPurchasesQuery.data?.authorized === false ? (
            <EmptyVisual icon={<Lock className="w-5 h-5" />} text={lockedTitle} />
          ) : !(recentPurchasesQuery.data?.purchases || []).length ? (
            <EmptyVisual icon={<Package className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyPurchases')} />
          ) : (
            <div className="space-y-2">
              {recentPurchasesQuery.data.purchases.map(
                (po: {
                  _id: string;
                  orderNumber: string;
                  totalPaise: number;
                  paymentStatus: string;
                  status: string;
                  pendingGrn?: boolean;
                  createdAt: string;
                  sellerId?: { companyName?: string; city?: string };
                }) => (
                  <div key={po._id} className="p-3 rounded-xl border border-slate-100 bg-white/80 hover:border-blue-200 transition flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 flex items-center gap-1.5">
                        {po.orderNumber}
                        {po.pendingGrn && <Badge tone="amber">GRN Due</Badge>}
                      </div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {po.sellerId?.companyName || 'Wholesaler'} • {formatDateIST(po.createdAt)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-slate-900 tabular-nums">{formatINR(po.totalPaise)}</div>
                      <div className="flex items-center justify-end gap-1 mt-0.5">
                        <Badge tone={po.status === 'delivered' ? 'green' : 'amber'}>{po.status.replace(/_/g, ' ')}</Badge>
                        <Badge tone={po.paymentStatus === 'paid' ? 'green' : 'slate'}>{po.paymentStatus}</Badge>
                      </div>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </Card>
      </div>

      {/* C: Low Stock Alerts + D: Separate Credit Due Dates (Customer Receivables & Wholesaler Payables) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-rose-600 to-pink-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <Boxes className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.lowStockAlerts')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('inventory')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {lowStockQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : !(lowStockQuery.data?.items || []).length ? (
            <EmptyVisual icon={<CheckCircle2 className="w-5 h-5 text-emerald-500" />} text={t('shopkeeper:erp.dashboard.sections.emptyLowStock')} />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {lowStockQuery.data.items.map(
                (it: {
                  productId: string;
                  name: string;
                  sku: string;
                  unit: string;
                  availableStock: number;
                  reorderThreshold: number;
                  stockStatus: 'out_of_stock' | 'low_stock';
                }) => (
                  <div
                    key={it.productId}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                      it.stockStatus === 'out_of_stock'
                        ? 'border-rose-200/80 bg-rose-50/40'
                        : 'border-amber-200/70 bg-amber-50/30'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{it.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {it.sku} • Min: {it.reorderThreshold} {it.unit}
                      </div>
                    </div>
                    <Badge tone={it.stockStatus === 'out_of_stock' ? 'red' : 'amber'}>
                      {it.availableStock} {it.unit}
                    </Badge>
                  </div>
                )
              )}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <Wallet className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.customerDues')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('khata')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {creditSummaryQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : creditSummaryQuery.data?.customerReceivablesAuthorized === false ? (
            <EmptyVisual icon={<Lock className="w-5 h-5" />} text={lockedTitle} />
          ) : !(creditSummaryQuery.data?.customerReceivablesDue || []).length ? (
            <EmptyVisual icon={<Wallet className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyCustomerDues')} />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {creditSummaryQuery.data.customerReceivablesDue.map(
                (d: {
                  id: string;
                  partyName: string;
                  mobile?: string;
                  outstandingPaise: number;
                  dueDate?: string;
                  daysDelta: number | null;
                  status: 'overdue' | 'due_soon' | 'upcoming';
                }) => (
                  <div
                    key={d.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                      d.status === 'overdue' ? 'border-rose-200 bg-rose-50/40' : 'border-slate-100 bg-white/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{d.partyName}</div>
                      <div className="text-[10px] text-slate-500">
                        {d.dueDate ? formatDateIST(d.dueDate) : '—'}{' '}
                        {d.daysDelta !== null && (d.daysDelta < 0 ? `(${Math.abs(d.daysDelta)}d overdue)` : `(${d.daysDelta}d left)`)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-slate-900 tabular-nums">{formatINR(d.outstandingPaise)}</div>
                      <Badge tone={d.status === 'overdue' ? 'red' : d.status === 'due_soon' ? 'amber' : 'green'}>
                        {d.status.replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-500 to-orange-400 text-white shadow-xs flex items-center justify-center shrink-0">
                <CreditCard className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.wholesalerDues')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('wholesale_credit')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {creditSummaryQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : creditSummaryQuery.data?.wholesalerPayablesAuthorized === false ? (
            <EmptyVisual icon={<Lock className="w-5 h-5" />} text={lockedTitle} />
          ) : !(creditSummaryQuery.data?.wholesalerPayablesDue || []).length ? (
            <EmptyVisual icon={<CreditCard className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyWholesalerDues')} />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {creditSummaryQuery.data.wholesalerPayablesDue.map(
                (d: {
                  id: string;
                  partyName: string;
                  city?: string;
                  outstandingPaise: number;
                  dueDate?: string;
                  daysDelta: number | null;
                  status: 'overdue' | 'due_soon' | 'upcoming';
                }) => (
                  <div
                    key={d.id}
                    className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs ${
                      d.status === 'overdue' ? 'border-rose-200 bg-rose-50/40' : 'border-slate-100 bg-white/80'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{d.partyName}</div>
                      <div className="text-[10px] text-slate-500">
                        {d.dueDate ? formatDateIST(d.dueDate) : '—'}{' '}
                        {d.daysDelta !== null && (d.daysDelta < 0 ? `(${Math.abs(d.daysDelta)}d overdue)` : `(${d.daysDelta}d left)`)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-slate-900 tabular-nums">{formatINR(d.outstandingPaise)}</div>
                      <Badge tone={d.status === 'overdue' ? 'red' : d.status === 'due_soon' ? 'amber' : 'blue'}>
                        {d.status.replace('_', ' ')}
                      </Badge>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </Card>
      </div>

      {/* E: Recent Transactions + F: Real-Time Business Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-xs flex items-center justify-center shrink-0">
                <Landmark className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.recentTransactions')}</h3>
            </div>
            <button type="button" onClick={() => onNavigate('finance')} className="text-xs font-bold text-blue-600 hover:underline">
              {t('shopkeeper:erp.dashboard.sections.viewAll')} →
            </button>
          </div>
          {recentTxnsQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : !(recentTxnsQuery.data?.transactions || []).length ? (
            <EmptyVisual icon={<Landmark className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyTransactions')} />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {recentTxnsQuery.data.transactions.map(
                (tx: {
                  id: string;
                  ref: string;
                  type: string;
                  amountPaise: number;
                  method: string;
                  status: string;
                  date: string;
                  targetTab: string;
                }) => (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => onNavigate(tx.targetTab)}
                    className="w-full text-left p-2.5 rounded-xl border border-slate-100 bg-white/80 hover:border-blue-300 transition flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{tx.ref}</div>
                      <div className="text-[10px] text-slate-500">
                        {tx.type.replace(/_/g, ' ')} • {tx.method} • {formatDateIST(tx.date)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-slate-900 tabular-nums">{formatINR(tx.amountPaise)}</div>
                      <Badge tone={tx.status === 'failed' ? 'red' : 'green'}>{tx.status}</Badge>
                    </div>
                  </button>
                )
              )}
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white shadow-xs flex items-center justify-center shrink-0">
                <Activity className="w-4 h-4" />
              </div>
              <h3 className="text-sm font-black text-slate-900">{t('shopkeeper:erp.dashboard.sections.recentActivity')}</h3>
            </div>
            <div className="flex items-center gap-1.5">
              {wsStatus === 'connected' && (
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-[10px] font-bold text-emerald-700">
                  <Wifi className="w-3 h-3" />
                  Live
                </span>
              )}
              {recentEvents.length > 0 && <Badge tone="blue">{recentEvents.length}</Badge>}
            </div>
          </div>
          {recentActivityQuery.isLoading ? (
            <SkeletonBox className="h-44" />
          ) : !(recentActivityQuery.data?.activities || []).length && !recentEvents.length ? (
            <EmptyVisual icon={<Activity className="w-5 h-5" />} text={t('shopkeeper:erp.dashboard.sections.emptyActivity')} />
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {(recentActivityQuery.data?.activities || []).map(
                (act: {
                  id: string;
                  kind: string;
                  action: string;
                  module: string;
                  actor: string;
                  ref: string;
                  timestamp: string;
                }) => (
                  <div key={act.id} className="p-2.5 rounded-xl border border-slate-100 bg-white/80 flex items-center justify-between gap-2 text-xs">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{act.action.replace(/_/g, ' ')}</div>
                      <div className="text-[10px] text-slate-500 truncate">
                        {act.actor} • {act.module} {act.ref ? `• ${act.ref}` : ''}
                      </div>
                    </div>
                    <span className="text-[10px] text-slate-400 shrink-0">{formatDateIST(act.timestamp)}</span>
                  </div>
                )
              )}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
