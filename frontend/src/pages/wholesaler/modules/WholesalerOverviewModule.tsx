import React, { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  IndianRupee,
  Landmark,
  Package,
  Percent,
  RefreshCcw,
  ShoppingBag,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart, RibbonSurface3DChart } from '../../../components/charts3d/Chart3D';
import { formatDateIST, formatINR } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

const PIE_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#6366f1', '#ec4899', '#0ea5e9'];

export interface WholesalerDashboardNavFilter {
  ordersStatus?: string;
  productsSearch?: string;
  inventoryStock?: 'all' | 'low' | 'out' | 'expired';
  retailersStatus?: string;
  retailersSearch?: string;
  retailerRelId?: string;
  creditFilter?: 'all' | 'outstanding' | 'overdue';
}

type DateFilterKey =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

interface KpiCardButtonProps {
  title: string;
  value: string | number;
  subtitle: string;
  badgeText: string;
  tone?: 'blue' | 'emerald' | 'amber' | 'rose' | 'slate' | 'indigo';
  icon: React.ReactNode;
  onClick: () => void;
}

function KpiCardButton({
  title,
  value,
  subtitle,
  badgeText,
  tone = 'blue',
  icon,
  onClick,
}: KpiCardButtonProps) {
  const toneClasses: Record<string, string> = {
    blue: 'border-blue-100 hover:border-blue-400 from-blue-50/70 to-white',
    emerald: 'border-emerald-100 hover:border-emerald-400 from-emerald-50/70 to-white',
    amber: 'border-amber-100 hover:border-amber-400 from-amber-50/70 to-white',
    rose: 'border-rose-100 hover:border-rose-400 from-rose-50/70 to-white',
    indigo: 'border-indigo-100 hover:border-indigo-400 from-indigo-50/70 to-white',
    slate: 'border-slate-200 hover:border-blue-300 from-slate-50/80 to-white',
  };
  const iconTone: Record<string, string> = {
    blue: 'bg-blue-600/10 text-blue-700',
    emerald: 'bg-emerald-600/10 text-emerald-700',
    amber: 'bg-amber-600/10 text-amber-700',
    rose: 'bg-rose-600/10 text-rose-700',
    indigo: 'bg-indigo-600/10 text-indigo-700',
    slate: 'bg-slate-600/10 text-slate-700',
  };

  return (
    <button
      type="button"
      onClick={onClick}
      className={`group text-left rounded-2xl border bg-gradient-to-br p-4 shadow-xs transition-all duration-200 hover:shadow-md hover:-translate-y-0.5 ${toneClasses[tone]}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${iconTone[tone]}`}>{icon}</div>
        <div className="flex items-center gap-1">
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-white/90 border border-slate-200/80 text-slate-600">
            {badgeText}
          </span>
          <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 transition" />
        </div>
      </div>
      <div className="mt-3 text-xs font-bold text-slate-500">{title}</div>
      <div className="mt-0.5 text-xl font-black text-slate-900 tracking-tight tabular-nums">{value}</div>
      <div className="mt-1 text-[11px] text-slate-500 truncate">{subtitle}</div>
    </button>
  );
}

export function WholesalerOverviewModule({
  onNavigate,
}: {
  onNavigate?: (tab: string, filter?: WholesalerDashboardNavFilter) => void;
}) {
  const { t, isHindi } = useLanguage();
  const accessToken = useAppStore((s) => s.accessToken);
  const [range, setRange] = useState<DateFilterKey>('this_month');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [topLimit, setTopLimit] = useState<5 | 10 | 20>(10);
  const [monthlyMode, setMonthlyMode] = useState<'monthly' | 'yearly'>('monthly');
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');

  const customReady = range !== 'custom' || (Boolean(customFrom) && Boolean(customTo));
  const queryParams = new URLSearchParams({
    range: range === 'custom' && !customReady ? 'this_month' : range,
    topLimit: String(topLimit),
    monthlyMode,
    ...(range === 'custom' && customFrom && customTo ? { from: customFrom, to: customTo } : {}),
  }).toString();

  const { data, isLoading, isError, error, refetch, isFetching } = useQuery({
    queryKey: ['ws-live-dashboard', range, customFrom, customTo, topLimit, monthlyMode],
    queryFn: async () => (await api.get(`/wholesaler/dashboard?${queryParams}`)).data.data,
    refetchOnWindowFocus: true,
    enabled: customReady,
  });

  const handleExport = async (format: 'csv' | 'excel') => {
    const res = await fetch(`${api.defaults.baseURL}/wholesaler/dashboard/export?${queryParams}&format=${format}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `wholesaler-analytics-${range}.${format === 'excel' ? 'xls' : 'csv'}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const navigate = (tab: string, filter?: WholesalerDashboardNavFilter) => {
    if (onNavigate) onNavigate(tab, filter);
  };

  const dateFilterOptions: Array<[DateFilterKey, string]> = [
    ['today', isHindi ? 'आज' : 'Today'],
    ['yesterday', isHindi ? 'कल' : 'Yesterday'],
    ['7d', isHindi ? 'पिछले 7 दिन' : 'Last 7 Days'],
    ['30d', isHindi ? 'पिछले 30 दिन' : 'Last 30 Days'],
    ['this_month', isHindi ? 'यह माह' : 'This Month'],
    ['last_month', isHindi ? 'पिछला माह' : 'Last Month'],
    ['this_year', isHindi ? 'इस वर्ष' : 'This Year'],
    ['custom', isHindi ? 'कस्टम तिथि' : 'Custom Range'],
  ];

  const rupeeFmt = (v: number) => `₹${Number(v || 0).toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`;

  if (isLoading) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-16 rounded-2xl bg-slate-200/70" />
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          {Array.from({ length: 18 }).map((_, i) => (
            <div key={i} className="h-28 rounded-2xl bg-slate-200/60" />
          ))}
        </div>
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="h-72 rounded-2xl bg-slate-200/60" />
          ))}
        </div>
      </div>
    );
  }

  if (isError || !data) {
    return (
      <Card className="p-8 text-center space-y-3 border-rose-200 bg-rose-50/40">
        <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto" />
        <h3 className="text-sm font-black text-slate-900">
          {isHindi ? 'डैशबोर्ड डेटा लोड करने में त्रुटि हुई' : 'Unable to load live wholesale analytics'}
        </h3>
        <p className="text-xs text-slate-600">{error ? getApiError(error) : 'Backend response unavailable'}</p>
        <Button size="sm" onClick={() => refetch()}>
          <RefreshCcw className="w-3.5 h-3.5 mr-1.5" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
        </Button>
      </Card>
    );
  }

  const { stats, charts, from, to, lastUpdatedAt } = data;
  const rev = stats.revenue || {};
  const ret = stats.retailers || {};
  const ord = stats.orders || {};
  const prod = stats.products || {};
  const fin = stats.finance || {};
  const crd = stats.credit || {};

  const dailyRows = (charts.dailySales || []).map((d: { date: string; revenuePaise: number; orders: number }) => ({
    date: d.date,
    revenueRupees: Math.round((d.revenuePaise || 0) / 100),
    orders: d.orders || 0,
  }));

  const monthlyRows = (charts.monthlyRevenue || []).map((m: { period?: string; month?: string; revenuePaise: number; orders: number }) => ({
    period: m.period || m.month || '',
    revenueRupees: Math.round((m.revenuePaise || 0) / 100),
    orders: m.orders || 0,
  }));

  const orderTrendRows = (charts.orderTrends || []).map((d: { date: string; total: number; pending: number; completed: number; cancelled: number }) => ({
    date: d.date,
    total: d.total || 0,
    pending: d.pending || 0,
    completed: d.completed || 0,
    cancelled: d.cancelled || 0,
  }));

  const retailerList: Array<{
    buyerId: string;
    relationshipId?: string | null;
    name: string;
    revenuePaise: number;
    orders: number;
    avgOrderValuePaise: number;
  }> = charts.retailerRevenue || [];
  const retailerRows = retailerList.map((r) => ({
    name: r.name.slice(0, 14),
    rupees: Math.round((r.revenuePaise || 0) / 100),
    orders: r.orders || 0,
  }));

  const categoryRows: Array<{
    categoryId: string;
    category: string;
    revenuePaise: number;
    qty: number;
    percentage: number;
  }> = (charts.categorySales || []).map((c: { categoryId: string; category: string; revenuePaise: number; qty: number; percentage: number }) => ({
    ...c,
    rupees: Math.round((c.revenuePaise || 0) / 100),
  }));

  const topProdList: Array<{
    productId: string;
    name: string;
    sku: string;
    image?: string;
    qty: number;
    revenuePaise: number;
    ordersCount: number;
  }> = charts.topProducts || [];
  const topProdRows = topProdList.map((p) => ({
    name: p.name.slice(0, 14),
    rupees: Math.round((p.revenuePaise || 0) / 100),
    qty: p.qty || 0,
  }));

  const creditUtilSummary = charts.creditUtilizationSummary || {
    totalCreditLimitPaise: 0,
    creditUtilizedPaise: 0,
    availableCreditPaise: 0,
    outstandingCreditPaise: 0,
    overdueCreditPaise: 0,
    utilizationPct: 0,
  };
  const creditRows = (charts.creditUtilization || []).map((c: { name: string; limitPaise: number; outstandingPaise: number }) => ({
    name: c.name.slice(0, 14),
    limitRupees: Math.round((c.limitPaise || 0) / 100),
    outstandingRupees: Math.round((c.outstandingPaise || 0) / 100),
  }));

  const paySummary = charts.paymentCollectionSummary || {
    totalDuePaise: 0,
    totalCollectedPaise: 0,
    pendingCollectionPaise: 0,
    overdueCollectionPaise: 0,
  };
  const payTrendRows = (charts.paymentCollectionTrends || []).map((p: { date: string; collectedPaise: number; pendingPaise: number; refundedPaise: number }) => ({
    date: p.date,
    collectedRupees: Math.round((p.collectedPaise || 0) / 100),
    pendingRupees: Math.round((p.pendingPaise || 0) / 100),
    refundedRupees: Math.round((p.refundedPaise || 0) / 100),
  }));

  const lifetimeBadge = isHindi ? 'आजीवन' : 'Lifetime';
  const periodBadge = isHindi ? 'अवधि' : 'Period';
  const liveBadge = isHindi ? 'रीयल-टाइम' : 'Live';

  return (
    <div className="space-y-6">
      {/* Toolbar: 8 Date Filters + Active Range + Last Updated + 3D/2D + Export */}
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600 mr-1" />
            {dateFilterOptions.map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setRange(key)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                  range === key ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
                }`}
              >
                {label}
              </button>
            ))}
            {range === 'custom' && (
              <div className="flex items-center gap-2 ml-1">
                <input
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
                />
                <input
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  className="h-8 px-2.5 rounded-lg border border-slate-300 text-xs"
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-xs font-bold">
              <button
                type="button"
                onClick={() => setViewMode('3d')}
                className={`px-3 py-1 rounded-lg ${viewMode === '3d' ? 'bg-blue-600 text-white' : 'text-slate-700'}`}
              >
                3D
              </button>
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                className={`px-3 py-1 rounded-lg ${viewMode === '2d' ? 'bg-blue-600 text-white' : 'text-slate-700'}`}
              >
                2D
              </button>
            </div>
            <Button size="sm" variant="secondary" onClick={() => refetch()}>
              <RefreshCcw className={`w-3.5 h-3.5 mr-1 ${isFetching ? 'animate-spin' : ''}`} />
              {t('wholesaler:erp.common.refresh')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => handleExport('csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.exportCsv')}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => handleExport('excel')}>
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.exportExcel')}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 pt-1 border-t border-slate-100">
          <span>
            {isHindi ? 'सक्रिय तिथि सीमा (IST):' : 'Active Window (IST):'}{' '}
            <b className="text-slate-800">{formatDateIST(from)} – {formatDateIST(to)}</b>
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            {isHindi ? 'अंतिम अपडेट:' : 'Last Updated:'}{' '}
            <b className="text-slate-800">{new Date(lastUpdatedAt || Date.now()).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })} IST</b>
          </span>
        </div>
      </Card>

      {/* SECTION: 18 LIVE BUSINESS STATISTICS */}
      <div className="space-y-4">
        {/* A. Revenue (3) + B. Retailers (3) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <KpiCardButton
            title={isHindi ? '1. कुल राजस्व' : '1. Total Revenue'}
            value={formatINR(rev.totalRevenuePaise)}
            subtitle={isHindi ? 'पूर्ण बिक्री (रिफंड/रद्द घटाकर)' : 'Recognized sales net of refunds'}
            badgeText={lifetimeBadge}
            tone="blue"
            icon={<IndianRupee className="w-4 h-4" />}
            onClick={() => navigate('finance')}
          />
          <KpiCardButton
            title={isHindi ? '2. आज का राजस्व' : "2. Today's Revenue"}
            value={formatINR(rev.todayRevenuePaise)}
            subtitle={isHindi ? 'आज का व्यवसाय दिवस (IST)' : 'Current business day (IST)'}
            badgeText={isHindi ? 'आज' : 'Today'}
            tone="emerald"
            icon={<TrendingUp className="w-4 h-4" />}
            onClick={() => navigate('finance')}
          />
          <KpiCardButton
            title={isHindi ? '3. मासिक राजस्व' : '3. Monthly Revenue'}
            value={formatINR(rev.monthlyRevenuePaise)}
            subtitle={isHindi ? 'चालू कैलेंडर माह (IST)' : 'Current calendar month (IST)'}
            badgeText={isHindi ? 'यह माह' : 'Month'}
            tone="indigo"
            icon={<IndianRupee className="w-4 h-4" />}
            onClick={() => navigate('finance')}
          />
          <KpiCardButton
            title={isHindi ? '4. कुल खुदरा विक्रेता' : '4. Total Retailers'}
            value={ret.totalRetailers ?? 0}
            subtitle={isHindi ? 'सभी पंजीकृत खुदरा साझेदार' : 'Unique connected retailers'}
            badgeText={lifetimeBadge}
            tone="slate"
            icon={<Users className="w-4 h-4" />}
            onClick={() => navigate('retailers', { retailersStatus: 'all' })}
          />
          <KpiCardButton
            title={isHindi ? '5. सक्रिय खुदरा विक्रेता' : '5. Active Retailers'}
            value={ret.activeRetailers ?? 0}
            subtitle={isHindi ? 'व्यापार हेतु सक्रिय खाते' : 'Approved & active accounts'}
            badgeText={liveBadge}
            tone="emerald"
            icon={<UserCheck className="w-4 h-4" />}
            onClick={() => navigate('retailers', { retailersStatus: 'active' })}
          />
          <KpiCardButton
            title={isHindi ? '6. नए खुदरा विक्रेता' : '6. New Retailers'}
            value={ret.newRetailers ?? 0}
            subtitle={isHindi ? 'चयनित अवधि में जुड़े' : 'Connected in selected window'}
            badgeText={periodBadge}
            tone="blue"
            icon={<UserPlus className="w-4 h-4" />}
            onClick={() => navigate('retailers', { retailersStatus: 'approved' })}
          />
        </div>

        {/* C. Orders (4) + D. Products & Inventory (2) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <KpiCardButton
            title={isHindi ? '7. कुल ऑर्डर' : '7. Total Orders'}
            value={ord.totalOrders ?? 0}
            subtitle={isHindi ? `आजीवन: ${ord.lifetimeTotalOrders ?? 0}` : `Lifetime: ${ord.lifetimeTotalOrders ?? 0} orders`}
            badgeText={periodBadge}
            tone="blue"
            icon={<ShoppingBag className="w-4 h-4" />}
            onClick={() => navigate('orders', { ordersStatus: 'all' })}
          />
          <KpiCardButton
            title={isHindi ? '8. लंबित ऑर्डर' : '8. Pending Orders'}
            value={ord.pendingOrders ?? 0}
            subtitle={isHindi ? 'स्वीकृति/पूर्ति प्रतीक्षित' : 'Awaiting action or delivery'}
            badgeText={periodBadge}
            tone="amber"
            icon={<Clock className="w-4 h-4" />}
            onClick={() => navigate('orders', { ordersStatus: 'pending' })}
          />
          <KpiCardButton
            title={isHindi ? '9. पूर्ण ऑर्डर' : '9. Completed Orders'}
            value={ord.completedOrders ?? 0}
            subtitle={isHindi ? 'डिलीवर व आंशिक डिलीवर' : 'Delivered & partially delivered'}
            badgeText={periodBadge}
            tone="emerald"
            icon={<CheckCircle2 className="w-4 h-4" />}
            onClick={() => navigate('orders', { ordersStatus: 'delivered' })}
          />
          <KpiCardButton
            title={isHindi ? '10. रद्द ऑर्डर' : '10. Cancelled Orders'}
            value={ord.cancelledOrders ?? 0}
            subtitle={isHindi ? 'रद्द व अस्वीकृत ऑर्डर' : 'Cancelled & rejected orders'}
            badgeText={periodBadge}
            tone="rose"
            icon={<XCircle className="w-4 h-4" />}
            onClick={() => navigate('orders', { ordersStatus: 'cancelled' })}
          />
          <KpiCardButton
            title={isHindi ? '11. कुल उत्पाद' : '11. Total Products'}
            value={prod.totalProducts ?? 0}
            subtitle={isHindi ? `स्वीकृत: ${prod.approvedProducts ?? 0}` : `Approved live: ${prod.approvedProducts ?? 0}`}
            badgeText={liveBadge}
            tone="indigo"
            icon={<Boxes className="w-4 h-4" />}
            onClick={() => navigate('products_all', { productsSearch: '' })}
          />
          <KpiCardButton
            title={isHindi ? '12. कम स्टॉक' : '12. Low Stock'}
            value={prod.lowStock ?? 0}
            subtitle={isHindi ? 'थ्रेशोल्ड से कम उपलब्ध स्टॉक' : 'Available below threshold'}
            badgeText={liveBadge}
            tone="amber"
            icon={<AlertTriangle className="w-4 h-4" />}
            onClick={() => navigate('inventory', { inventoryStock: 'low' })}
          />
        </div>

        {/* E. Commission & Settlement (2) + F. Balance (1) + G. Credit (3) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
          <KpiCardButton
            title={isHindi ? '13. कुल कमीशन' : '13. Total Commission'}
            value={formatINR(fin.totalCommissionPaise)}
            subtitle={isHindi ? 'कमीशन लेज़र (रिवर्सल घटाकर)' : 'Authoritative net commission'}
            badgeText={lifetimeBadge}
            tone="indigo"
            icon={<Percent className="w-4 h-4" />}
            onClick={() => navigate('commissions')}
          />
          <KpiCardButton
            title={isHindi ? '14. लंबित सेटलमेंट' : '14. Pending Settlement'}
            value={formatINR(fin.pendingSettlementPaise)}
            subtitle={isHindi ? 'प्रोसेसिंग/होल्ड पेआउट बैच' : 'Unsettled payout batches'}
            badgeText={liveBadge}
            tone="amber"
            icon={<Landmark className="w-4 h-4" />}
            onClick={() => navigate('finance')}
          />
          <KpiCardButton
            title={isHindi ? '15. उपलब्ध शेष' : '15. Available Balance'}
            value={formatINR(fin.availableBalancePaise)}
            subtitle={isHindi ? 'पेआउट के लिए तैयार शुद्ध शेष' : 'Withdrawable balance (ex-holds)'}
            badgeText={liveBadge}
            tone="emerald"
            icon={<Wallet className="w-4 h-4" />}
            onClick={() => navigate('finance')}
          />
          <KpiCardButton
            title={isHindi ? '16. जारी क्रेडिट' : '16. Credit Issued'}
            value={formatINR(crd.creditIssuedPaise)}
            subtitle={isHindi ? 'कुल पोस्ट क्रेडिट बिक्री' : 'Posted retailer credit sales'}
            badgeText={lifetimeBadge}
            tone="blue"
            icon={<CreditCard className="w-4 h-4" />}
            onClick={() => navigate('credit', { creditFilter: 'all' })}
          />
          <KpiCardButton
            title={isHindi ? '17. बकाया क्रेडिट' : '17. Credit Outstanding'}
            value={formatINR(crd.creditOutstandingPaise)}
            subtitle={isHindi ? 'वसूली के बाद शेष उधार' : 'Unpaid credit after repayments'}
            badgeText={liveBadge}
            tone="amber"
            icon={<CreditCard className="w-4 h-4" />}
            onClick={() => navigate('credit', { creditFilter: 'outstanding' })}
          />
          <KpiCardButton
            title={isHindi ? '18. अतिदेय राशि' : '18. Overdue Amount'}
            value={formatINR(crd.overdueAmountPaise)}
            subtitle={isHindi ? 'नियत तिथि पार बकाया राशि' : 'Past-due unpaid credit'}
            badgeText={liveBadge}
            tone="rose"
            icon={<AlertTriangle className="w-4 h-4" />}
            onClick={() => navigate('credit', { creditFilter: 'overdue' })}
          />
        </div>
      </div>

      {/* SECTION: 8 LIVE AGGREGATED ANALYTICS CHARTS */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        {/* Chart 1: Daily Sales */}
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                1. {isHindi ? 'दैनिक बिक्री और ऑर्डर (₹)' : 'Daily Sales & Order Volume (₹)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'दैनिक राजस्व और पूर्ण/मान्यता प्राप्त ऑर्डर संख्या' : 'Daily eligible revenue and order count in selected period'}
              </p>
            </div>
            <Badge tone="blue">{dailyRows.length} {isHindi ? 'दिन' : 'days'}</Badge>
          </div>
          {dailyRows.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई योग्य बिक्री दर्ज नहीं है।' : 'No eligible sales recorded in selected date window.'}
            </div>
          ) : viewMode === '3d' ? (
            <RibbonSurface3DChart
              data={dailyRows}
              xKey="date"
              valueFormatter={rupeeFmt}
              series={[{ key: 'revenueRupees', label: isHindi ? 'राजस्व (₹)' : 'Revenue (₹)', color: '#2563eb' }]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={dailyRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="rev" tick={{ fontSize: 10 }} />
                  <YAxis yAxisId="ord" orientation="right" tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: unknown, name: unknown) => [name === 'orders' ? `${val}` : rupeeFmt(Number(val)), String(name)]} />
                  <Line yAxisId="rev" type="monotone" dataKey="revenueRupees" name={isHindi ? 'राजस्व (₹)' : 'Revenue (₹)'} stroke="#2563eb" strokeWidth={2.5} />
                  <Line yAxisId="ord" type="monotone" dataKey="orders" name={isHindi ? 'ऑर्डर' : 'Orders'} stroke="#10b981" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 2: Monthly Revenue */}
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                2. {isHindi ? 'मासिक / वार्षिक राजस्व तुलना (₹)' : 'Monthly & Yearly Revenue Trend (₹)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'निरंतर 12 महीनों का राजस्व रुझान (शून्य बिक्री वाले माह ₹0 सहित)' : 'Continuous 12-month & yearly revenue trend (₹0 shown for months with zero sales)'}
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setMonthlyMode('monthly')}
                className={`px-2.5 py-1 rounded-lg ${monthlyMode === 'monthly' ? 'bg-blue-600 text-white' : 'text-slate-700'}`}
              >
                {isHindi ? 'मासिक' : 'Monthly'}
              </button>
              <button
                type="button"
                onClick={() => setMonthlyMode('yearly')}
                className={`px-2.5 py-1 rounded-lg ${monthlyMode === 'yearly' ? 'bg-blue-600 text-white' : 'text-slate-700'}`}
              >
                {isHindi ? 'वार्षिक' : 'Yearly'}
              </button>
            </div>
          </div>
          {monthlyRows.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'कोई मासिक राजस्व डेटा उपलब्ध नहीं है।' : 'No recognized revenue records found yet.'}
            </div>
          ) : viewMode === '3d' ? (
            <Bar3DChart
              data={monthlyRows}
              xKey="period"
              valueFormatter={rupeeFmt}
              series={[{ key: 'revenueRupees', label: isHindi ? 'राजस्व (₹)' : 'Revenue (₹)', color: '#10b981' }]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                  <Bar dataKey="revenueRupees" name={isHindi ? 'राजस्व (₹)' : 'Revenue (₹)'} fill="#10b981" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 3: Order Trends */}
        <Card className="p-5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              3. {isHindi ? 'ऑर्डर स्थिति रुझान (कुल / लंबित / पूर्ण / रद्द)' : 'Order Trends (Total / Pending / Completed / Cancelled)'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'B2B ऑर्डर जीवनचक्र के अनुसार दैनिक संख्या' : 'Daily B2B order volume by canonical workflow status'}
            </p>
          </div>
          {orderTrendRows.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई ऑर्डर नहीं मिला।' : 'No orders found in selected period.'}
            </div>
          ) : viewMode === '3d' ? (
            <Bar3DChart
              data={orderTrendRows}
              xKey="date"
              valueFormatter={(v) => `${v}`}
              series={[
                { key: 'total', label: isHindi ? 'कुल' : 'Total', color: '#2563eb' },
                { key: 'pending', label: isHindi ? 'लंबित' : 'Pending', color: '#f59e0b' },
                { key: 'completed', label: isHindi ? 'पूर्ण' : 'Completed', color: '#10b981' },
                { key: 'cancelled', label: isHindi ? 'रद्द' : 'Cancelled', color: '#ef4444' },
              ]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={orderTrendRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="total" name={isHindi ? 'कुल' : 'Total'} fill="#2563eb" />
                  <Bar dataKey="pending" name={isHindi ? 'लंबित' : 'Pending'} fill="#f59e0b" />
                  <Bar dataKey="completed" name={isHindi ? 'पूर्ण' : 'Completed'} fill="#10b981" />
                  <Bar dataKey="cancelled" name={isHindi ? 'रद्द' : 'Cancelled'} fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 4: Retailer-wise Revenue */}
        <Card className="p-5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              4. {isHindi ? 'खुदरा विक्रेता-वार राजस्व और औसत ऑर्डर मूल्य' : 'Retailer-Wise Revenue & Avg Order Value'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'खुदरा विक्रेता विवरण खोलने के लिए किसी भी पंक्ति पर क्लिक करें' : 'Click any top-performing retailer row to inspect relationship & orders'}
            </p>
          </div>
          {retailerList.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई खुदरा विक्रेता राजस्व नहीं मिला।' : 'No retailer revenue recorded in selected period.'}
            </div>
          ) : (
            <>
              {viewMode === '3d' ? (
                <Bar3DChart
                  data={retailerRows}
                  xKey="name"
                  valueFormatter={rupeeFmt}
                  series={[{ key: 'rupees', label: isHindi ? 'राजस्व (₹)' : 'Revenue', color: '#1d4ed8' }]}
                />
              ) : (
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={retailerRows}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                      <Bar dataKey="rupees" name={isHindi ? 'राजस्व' : 'Revenue'} fill="#1d4ed8" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="space-y-1.5 max-h-40 overflow-y-auto text-xs pt-2 border-t border-slate-100">
                {retailerList.map((r) => (
                  <button
                    key={r.buyerId}
                    type="button"
                    onClick={() =>
                      navigate('retailers', {
                        retailersStatus: 'all',
                        retailersSearch: r.name,
                        ...(r.relationshipId ? { retailerRelId: r.relationshipId } : {}),
                      })
                    }
                    className="w-full p-2 rounded-xl border border-slate-100 hover:border-blue-300 hover:bg-blue-50/40 flex items-center justify-between text-left transition"
                  >
                    <span className="font-bold text-slate-800 truncate">{r.name}</span>
                    <span className="text-slate-600 shrink-0">
                      <b>{formatINR(r.revenuePaise)}</b> · {r.orders} ord · AOV {formatINR(r.avgOrderValuePaise)}
                    </span>
                  </button>
                ))}
              </div>
            </>
          )}
        </Card>

        {/* Chart 5: Category-wise Sales */}
        <Card className="p-5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              5. {isHindi ? 'श्रेणी-वार बिक्री और योगदान (%)' : 'Category-Wise Sales & % Contribution'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'श्रेणी के अनुसार कुल बिक्री, मात्रा और हिस्सेदारी प्रतिशत' : 'Aggregated eligible sales amount, quantity sold & percentage share'}
            </p>
          </div>
          {categoryRows.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई श्रेणी बिक्री नहीं मिली।' : 'No eligible category sales found for selected filters.'}
            </div>
          ) : (
            <>
              {viewMode === '3d' ? (
                <DonutPie3DChart data={categoryRows} nameKey="category" valueKey="rupees" valueFormatter={rupeeFmt} />
              ) : (
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={categoryRows} dataKey="rupees" nameKey="category" outerRadius={80} label>
                        {categoryRows.map((_, idx) => (
                          <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="grid sm:grid-cols-2 gap-1.5 text-xs pt-2 border-t border-slate-100">
                {categoryRows.map((c, idx) => (
                  <div key={c.categoryId} className="p-2 rounded-xl bg-slate-50 border flex items-center justify-between gap-2">
                    <span className="font-bold text-slate-800 truncate flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: PIE_COLORS[idx % PIE_COLORS.length] }} />
                      {c.category}
                    </span>
                    <span className="shrink-0 text-slate-600">
                      <b>{formatINR(c.revenuePaise)}</b> ({c.qty} · {c.percentage}%)
                    </span>
                  </div>
                ))}
              </div>
            </>
          )}
        </Card>

        {/* Chart 6: Top-selling Products (Top 5 / 10 / 20 + Images + Click Navigation) */}
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                6. {isHindi ? 'सर्वाधिक बिकने वाले उत्पाद' : 'Top-Selling Wholesale Products'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'उत्पाद विवरण खोलने के लिए किसी भी SKU पर क्लिक करें' : 'Click any product row to open Product Management'}
              </p>
            </div>
            <div className="inline-flex rounded-xl bg-slate-100 p-0.5 text-[11px] font-bold">
              {([5, 10, 20] as const).map((lim) => (
                <button
                  key={lim}
                  type="button"
                  onClick={() => setTopLimit(lim)}
                  className={`px-2.5 py-1 rounded-lg ${topLimit === lim ? 'bg-blue-600 text-white' : 'text-slate-700'}`}
                >
                  Top {lim}
                </button>
              ))}
            </div>
          </div>
          {topProdList.length === 0 ? (
            <div className="h-60 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई शीर्ष उत्पाद डेटा नहीं मिला।' : 'No product sales recorded for this date filter.'}
            </div>
          ) : (
            <>
              {viewMode === '3d' ? (
                <Bar3DChart
                  data={topProdRows}
                  xKey="name"
                  valueFormatter={rupeeFmt}
                  series={[{ key: 'rupees', label: isHindi ? 'बिक्री (₹)' : 'Revenue', color: '#0ea5e9' }]}
                />
              ) : (
                <div className="h-44">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={topProdRows}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                      <Bar dataKey="rupees" name={isHindi ? 'बिक्री' : 'Revenue'} fill="#0ea5e9" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
              <div className="space-y-1.5 max-h-44 overflow-y-auto text-xs pt-2 border-t border-slate-100">
                {topProdList.map((p) => (
                  <button
                    key={p.productId}
                    type="button"
                    onClick={() => navigate('products_all', { productsSearch: p.sku || p.name })}
                    className="w-full p-2 rounded-xl border border-slate-100 hover:border-blue-300 hover:bg-blue-50/40 flex items-center justify-between gap-2 text-left transition"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      {p.image ? (
                        <img src={p.image} alt={p.name} className="w-8 h-8 rounded-lg object-cover border shrink-0" />
                      ) : (
                        <div className="w-8 h-8 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                          <Package className="w-4 h-4 text-slate-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <div className="font-bold text-slate-900 truncate">{p.name}</div>
                        <div className="text-[11px] text-slate-500 font-mono">{p.sku}</div>
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-black text-blue-700">{formatINR(p.revenuePaise)}</div>
                      <div className="text-[11px] text-slate-500">
                        {p.qty} {isHindi ? 'इकाई' : 'units'} · {p.ordersCount} {isHindi ? 'ऑर्डर' : 'orders'}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </Card>

        {/* Chart 7: Credit Utilization */}
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900">
                7. {isHindi ? 'खुदरा क्रेडिट उपयोग और सीमा (₹)' : 'Credit Utilization Overview (₹)'}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'कुल स्वीकृत सीमा बनाम बकाया, उपलब्ध और अतिदेय क्रेडिट' : 'Wholesaler-retailer credit portfolio utilization breakdown'}
              </p>
            </div>
            <Badge tone={creditUtilSummary.utilizationPct > 80 ? 'amber' : 'blue'}>
              {creditUtilSummary.utilizationPct}% {isHindi ? 'उपयोग' : 'Utilized'}
            </Badge>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-slate-50 border">
              <div className="text-slate-500">{isHindi ? 'कुल सीमा' : 'Total Limit'}</div>
              <div className="font-black text-slate-900">{formatINR(creditUtilSummary.totalCreditLimitPaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-100">
              <div className="text-amber-700">{isHindi ? 'उपयोग / बकाया' : 'Utilized / Out.'}</div>
              <div className="font-black text-amber-900">{formatINR(creditUtilSummary.outstandingCreditPaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
              <div className="text-emerald-700">{isHindi ? 'उपलब्ध क्रेडिट' : 'Available'}</div>
              <div className="font-black text-emerald-900">{formatINR(creditUtilSummary.availableCreditPaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
              <div className="text-rose-700">{isHindi ? 'अतिदेय' : 'Overdue'}</div>
              <div className="font-black text-rose-900">{formatINR(creditUtilSummary.overdueCreditPaise)}</div>
            </div>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-blue-600 to-amber-500 transition-all duration-300"
              style={{ width: `${Math.min(100, Math.max(0, creditUtilSummary.utilizationPct || 0))}%` }}
            />
          </div>
          {creditRows.length === 0 ? (
            <div className="h-44 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'कोई सक्रिय खुदरा क्रेडिट खाता नहीं है।' : 'No active retailer credit accounts found.'}
            </div>
          ) : viewMode === '3d' ? (
            <Bar3DChart
              data={creditRows}
              xKey="name"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'limitRupees', label: isHindi ? 'क्रेडिट सीमा' : 'Limit', color: '#2563eb' },
                { key: 'outstandingRupees', label: isHindi ? 'बकाया' : 'Outstanding', color: '#f59e0b' },
              ]}
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={creditRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                  <Bar dataKey="limitRupees" name={isHindi ? 'सीमा' : 'Limit'} fill="#2563eb" />
                  <Bar dataKey="outstandingRupees" name={isHindi ? 'बकाया' : 'Outstanding'} fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 8: Payment Collection */}
        <Card className="p-5 space-y-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              8. {isHindi ? 'भुगतान वसूली और बकाया रुझान (₹)' : 'Payment Collection & Recovery Trends (₹)'}
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'सत्यापित भुगतान + क्रेडिट पुनर्भुगतान (रिफंड/विफल घटाकर)' : 'Verified collections + credit repayments vs pending & overdue dues'}
            </p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
            <div className="p-2.5 rounded-xl bg-slate-50 border">
              <div className="text-slate-500">{isHindi ? 'कुल देय' : 'Total Due'}</div>
              <div className="font-black text-slate-900">{formatINR(paySummary.totalDuePaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-100">
              <div className="text-emerald-700">{isHindi ? 'कुल वसूली' : 'Collected'}</div>
              <div className="font-black text-emerald-900">{formatINR(paySummary.totalCollectedPaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50/70 border border-amber-100">
              <div className="text-amber-700">{isHindi ? 'लंबित वसूली' : 'Pending'}</div>
              <div className="font-black text-amber-900">{formatINR(paySummary.pendingCollectionPaise)}</div>
            </div>
            <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-100">
              <div className="text-rose-700">{isHindi ? 'अतिदेय वसूली' : 'Overdue'}</div>
              <div className="font-black text-rose-900">{formatINR(paySummary.overdueCollectionPaise)}</div>
            </div>
          </div>
          {payTrendRows.length === 0 ? (
            <div className="h-48 flex items-center justify-center text-xs text-slate-500">
              {isHindi ? 'चयनित अवधि में कोई भुगतान वसूली गतिविधि नहीं मिली।' : 'No verified payment collections or repayments in selected window.'}
            </div>
          ) : viewMode === '3d' ? (
            <Bar3DChart
              data={payTrendRows}
              xKey="date"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'collectedRupees', label: isHindi ? 'वसूल (₹)' : 'Collected', color: '#10b981' },
                { key: 'pendingRupees', label: isHindi ? 'लंबित (₹)' : 'Pending', color: '#f59e0b' },
              ]}
            />
          ) : (
            <div className="h-52">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={payTrendRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip formatter={(val: unknown) => rupeeFmt(Number(val))} />
                  <Bar dataKey="collectedRupees" name={isHindi ? 'वसूल' : 'Collected'} fill="#10b981" />
                  <Bar dataKey="pendingRupees" name={isHindi ? 'लंबित' : 'Pending'} fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

