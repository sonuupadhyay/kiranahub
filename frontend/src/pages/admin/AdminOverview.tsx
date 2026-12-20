import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowUpRight,
  Box,
  Building2,
  CreditCard,
  Download,
  IndianRupee,
  Landmark,
  Layers,
  Printer,
  RefreshCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  TrendingUp,
  Truck,
  Users,
  Warehouse,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';
import { Bar3DChart, DonutPie3DChart, RibbonSurface3DChart } from '../../components/charts3d/Chart3D';
import { AdminReportsPanel } from './AdminReportsPanel';
import { AdminBusinessOverviewKPIs } from './AdminBusinessOverviewKPIs';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeCatalogText, translatePaymentMode, translateStatus } from '../../i18n/helpers';

const COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

function formatCompactINR(rupees: number, isHindi = false): string {
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}${isHindi ? ' लाख' : 'L'}`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(0)}${isHindi ? ' हज़ार' : 'K'}`;
  return `₹${rupees.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`;
}

export function AdminOverview({
  mode = 'overview',
  onNavigateTab,
}: {
  mode?: 'overview' | 'reports';
  onNavigateTab?: (tabId: string, queryExtras?: Record<string, string>) => void;
}) {
  const { t, isHindi, language } = useLanguage();
  const navigate = useNavigate();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activePreset, setActivePreset] = useState<number | null>(null);
  const [chartDim, setChartDim] = useState<'3d' | '2d'>('3d');

  const dashQ = useQuery({
    queryKey: ['admin-dashboard', fromDate, toDate],
    queryFn: async () =>
      (await api.get('/admin/dashboard', { params: { from: fromDate || undefined, to: toDate || undefined } })).data.data,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const analyticsQ = useQuery({
    queryKey: ['analytics-admin', fromDate, toDate],
    queryFn: async () =>
      (await api.get('/analytics/admin', { params: { from: fromDate || undefined, to: toDate || undefined } })).data.data,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const applyPreset = (days: number | null) => {
    setActivePreset(days);
    if (days === null) {
      setFromDate('');
      setToDate('');
      return;
    }
    const end = new Date();
    const start = new Date(Date.now() - days * 86400000);
    setFromDate(start.toISOString().slice(0, 10));
    setToDate(end.toISOString().slice(0, 10));
  };

  const handleExportAnalytics = async () => {
    const res = await api.get('/analytics/export', {
      params: { from: fromDate || undefined, to: toDate || undefined },
      responseType: 'blob',
    });
    const url = URL.createObjectURL(res.data);
    const a = document.createElement('a');
    a.href = url;
    a.download = `rashanhub-admin-report-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const counts = dashQ.data?.counts || {};
  const fin = dashQ.data?.financials || {};
  const lenderStats = dashQ.data?.lenderStats || {};
  const analytics = analyticsQ.data || {};

  const revenueChartData = useMemo(
    () =>
      (analytics.revenueSeries || []).map(
        (r: { date: string; b2cGmvPaise: number; b2bGmvPaise: number; platformRevenuePaise: number; orders: number }) => ({
          date: r.date,
          b2cGmvRupees: Math.round((r.b2cGmvPaise || 0) / 100),
          b2bGmvRupees: Math.round((r.b2bGmvPaise || 0) / 100),
          platformFeeRupees: Math.round((r.platformRevenuePaise || 0) / 100),
          orders: r.orders || 0,
        })
      ),
    [analytics.revenueSeries]
  );

  const revenueSharePie = useMemo(
    () =>
      [
        { channel: t('admin:overview.kpis.b2cSales'), rupees: Math.round((fin.b2cGmvPaise || 0) / 100) },
        { channel: t('admin:overview.kpis.b2bSales'), rupees: Math.round((fin.b2bGmvPaise || 0) / 100) },
        { channel: isHindi ? 'प्लेटफ़ॉर्म शुल्क' : 'Platform Fee', rupees: Math.round((fin.platformRevenuePaise || 0) / 100) },
      ].filter((x) => x.rupees > 0),
    [fin.b2cGmvPaise, fin.b2bGmvPaise, fin.platformRevenuePaise, isHindi, t]
  );

  const singleDayRevenue = revenueChartData.length <= 1;

  const creditChartData = useMemo(
    () =>
      (analytics.creditPortfolio || []).map(
        (c: { portfolio: string; limitPaise: number; outstandingPaise: number }) => ({
          portfolio: localizeCatalogText(c.portfolio, language),
          limitRupees: Math.round((c.limitPaise || 0) / 100),
          outstandingRupees: Math.round((c.outstandingPaise || 0) / 100),
        })
      ),
    [analytics.creditPortfolio, language]
  );

  const pincodeSalesData = useMemo(
    () =>
      (analytics.pincodeSales || []).map((p: { pincode: string; gmvPaise: number }) => ({
        pincode: p.pincode,
        gmvRupees: Math.round((p.gmvPaise || 0) / 100),
      })),
    [analytics.pincodeSales]
  );

  const categorySalesData = useMemo(
    () =>
      (analytics.categorySales || []).map((c: { category: string; gmvPaise: number }) => ({
        category: localizeCatalogText(c.category, language),
        rupees: Math.round((c.gmvPaise || 0) / 100),
      })),
    [analytics.categorySales, language]
  );

  const orderStatusData = useMemo(
    () =>
      (analytics.orderStatusDistribution || []).map((o: { status: string; count: number }) => ({
        status: translateStatus(o.status, t),
        count: o.count,
      })),
    [analytics.orderStatusDistribution, t]
  );

  const topShopMax = Math.max(1, ...((analytics.topShops || []).map((s: { gmvPaise: number }) => s.gmvPaise) || [1]));
  const topWsMax = Math.max(1, ...((analytics.topWholesalers || []).map((w: { gmvPaise: number }) => w.gmvPaise) || [1]));

  const jump = (tabId: string) => {
    if (onNavigateTab) onNavigateTab(tabId);
  };

  if ((dashQ.isPending && !dashQ.data) || (analyticsQ.isPending && !analyticsQ.data)) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white border border-slate-200/70 animate-pulse p-5" />
          ))}
        </div>
        <div className="h-72 rounded-2xl bg-white border border-slate-200/70 animate-pulse" />
      </div>
    );
  }

  if (dashQ.isError || analyticsQ.isError) {
    return (
      <Card className="p-6 border border-rose-200 bg-rose-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-bold text-rose-800">
          {isHindi ? 'एनालिटिक्स डेटा लोड करने में समस्या आई।' : 'Unable to load real-time admin analytics right now.'}
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            void dashQ.refetch();
            void analyticsQ.refetch();
          }}
        >
          <RefreshCcw className="w-3.5 h-3.5" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-5">
      {mode === 'reports' && <AdminReportsPanel fromDate={fromDate} toDate={toDate} />}
      {/* Executive Command Filter & 3D/2D Mode Switcher */}
      <Card className="px-4 py-3 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <TrendingUp className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-extrabold text-sm text-slate-900 truncate">
              {mode === 'reports' ? t('admin:modules.reports-analytics') : t('admin:modules.overview')}
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              {t('admin:overview.charts.dragToRotate')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {/* Mandatory 3D Default / Optional 2D Toggle */}
          <div className="flex items-center gap-0.5 bg-blue-50 p-1 rounded-xl text-xs border border-blue-200/80">
            <button
              type="button"
              onClick={() => setChartDim('3d')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold transition-all ${
                chartDim === '3d' ? 'bg-blue-600 text-white shadow-xs' : 'text-blue-700 hover:bg-white/70'
              }`}
            >
              <Box className="w-3.5 h-3.5" /> {t('admin:overview.viewMode3D')}
            </button>
            <button
              type="button"
              onClick={() => setChartDim('2d')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold transition-all ${
                chartDim === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:bg-white/70'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> {t('admin:overview.viewMode2D')}
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-xl text-xs border border-slate-200/70">
            {[
              { label: isHindi ? '7 दिन' : '7D', val: 7 },
              { label: isHindi ? '30 दिन' : '30D', val: 30 },
              { label: isHindi ? '90 दिन' : '90D', val: 90 },
              { label: t('common:states.all'), val: null },
            ].map((p) => {
              const isAct = activePreset === p.val;
              return (
                <button
                  key={p.label}
                  onClick={() => applyPreset(p.val)}
                  className={`px-2.5 py-1 rounded-lg font-bold transition-all ${
                    isAct ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {p.label}
                </button>
              );
            })}
          </div>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            className="w-[126px] px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-white font-medium text-slate-700"
          />
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            className="w-[126px] px-2.5 py-1.5 text-xs rounded-xl border border-slate-200 bg-white font-medium text-slate-700"
          />
          <Button variant="primary" size="sm" className="whitespace-nowrap" onClick={handleExportAnalytics}>
            <Download className="w-3.5 h-3.5" /> {t('common:actions.export')}
          </Button>
          <Button variant="outline" size="sm" className="whitespace-nowrap no-print" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5" /> PDF
          </Button>
        </div>
      </Card>

      {/* Dedicated 18-KPI Business Overview (All 5 Sections, Real-Time & Bilingual) */}
      <AdminBusinessOverviewKPIs
        fromDate={fromDate}
        toDate={toDate}
        activePreset={activePreset}
        onNavigateTab={onNavigateTab}
      />

      {/* Tier 1: Hero Revenue & Order KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div
          data-rh-glow="hero"
          onClick={() => jump('settlements')}
          className="cursor-pointer rounded-2xl rh-hero-light-fade border border-sky-200/80 text-slate-900 p-5 shadow-card hover:shadow-hover hover:-translate-y-0.5 transition-all flex flex-col justify-between relative overflow-hidden"
        >
          <div className="absolute top-0 inset-x-0 h-[2px] rh-fade-bar-blue" />
          <div className="flex items-start justify-between pt-0.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">{t('admin:overview.kpis.totalGtv')}</p>
              <p className="mt-2 text-2xl sm:text-3xl font-black tracking-tight text-slate-950">{formatINR(fin.totalGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-600/10 text-blue-700 border border-blue-200/60">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-sky-200/60 flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium">{isHindi ? 'प्लेटफ़ॉर्म राजस्व' : 'Platform Revenue'}</span>
            <span className="font-extrabold px-2.5 py-0.5 rounded-full bg-blue-600 text-white shadow-2xs">
              {formatINR(fin.platformRevenuePaise)}
            </span>
          </div>
        </div>

        <Card
          onClick={() => jump('b2c-orders')}
          className="relative overflow-hidden p-5 border border-slate-200/80 hover:-translate-y-0.5 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-[2px] rh-fade-bar-green" />
          <div className="flex items-start justify-between pt-0.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('admin:overview.kpis.b2cSales')}</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{formatINR(fin.b2cGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600">
              <Store className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>{counts.b2cOrders ?? 0} {t('admin:modules.b2c-orders')}</span>
            <span className="inline-flex items-center gap-0.5 font-bold text-emerald-600">
              B2C <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Card>

        <Card
          onClick={() => jump('b2b-orders')}
          className="relative overflow-hidden p-5 border border-slate-200/80 hover:-translate-y-0.5 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-[2px] rh-fade-bar-blue" />
          <div className="flex items-start justify-between pt-0.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('admin:overview.kpis.b2bSales')}</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{formatINR(fin.b2bGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600">
              <Warehouse className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>{counts.b2bOrders ?? 0} {t('admin:modules.b2b-orders')}</span>
            <span className="inline-flex items-center gap-0.5 font-bold text-blue-600">
              B2B <ArrowUpRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Card>

        <Card
          onClick={() => jump('b2c-orders')}
          className="relative overflow-hidden p-5 border border-slate-200/80 hover:-translate-y-0.5 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between"
        >
          <div className="absolute top-0 inset-x-0 h-[2px] rh-fade-bar-amber" />
          <div className="flex items-start justify-between pt-0.5">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">{t('admin:overview.kpis.totalOrders')}</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{counts.totalOrders ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600">
              <ShoppingBag className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">{t('admin:overview.kpis.pendingOrders')}</span>
            <span className={`px-2.5 py-0.5 rounded-full font-bold ${(counts.pendingOrders ?? 0) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
              {counts.pendingOrders ?? 0} {t('common:status.pending')}
            </span>
          </div>
        </Card>
      </div>

      {/* Tier 2: Grouped Bento Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">{t('admin:sections.Participants & KYC')}</h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'खातों की जांच या सत्यापन के लिए किसी भी कार्ड पर क्लिक करें' : 'Click any metric to inspect or verify accounts'}
              </p>
            </div>
            <button
              onClick={() => jump('seller-verification')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                (counts.pendingVerifications ?? 0) > 0
                  ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {counts.pendingVerifications ?? 0} {t('admin:overview.kpis.pendingVerifications')}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: t('admin:overview.kpis.totalCustomers'), val: `${counts.customers ?? 0} (${counts.activeCustomers ?? 0} ${isHindi ? 'सक्रिय' : 'act'})`, tab: 'customers', icon: <Users className="w-4 h-4 text-blue-600" />, bg: 'bg-blue-50' },
              { label: t('admin:overview.kpis.totalBusinessBuyers'), val: counts.businessBuyers ?? 0, tab: 'business-buyers', icon: <Building2 className="w-4 h-4 text-indigo-600" />, bg: 'bg-indigo-50' },
              { label: t('admin:overview.kpis.totalShops'), val: `${counts.retailShops ?? 0} (${counts.activeRetailShops ?? 0} ${isHindi ? 'सक्रिय' : 'act'})`, tab: 'shops', icon: <Store className="w-4 h-4 text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: t('admin:overview.kpis.totalWholesalers'), val: `${counts.wholesalers ?? 0} (${counts.activeWholesalers ?? 0} ${isHindi ? 'सक्रिय' : 'act'})`, tab: 'wholesalers', icon: <Warehouse className="w-4 h-4 text-cyan-600" />, bg: 'bg-cyan-50' },
              { label: t('admin:overview.kpis.totalDelivery'), val: counts.deliveryPartners ?? 0, tab: 'delivery-partners', icon: <Truck className="w-4 h-4 text-slate-700" />, bg: 'bg-slate-100' },
              { label: isHindi ? 'कुल उत्पाद' : 'Total Products', val: counts.products ?? 0, tab: 'product-moderation', icon: <Box className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => jump(item.tab)}
                className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/70 hover:bg-blue-50/50 hover:border-blue-200 transition-all text-left flex items-center gap-2.5"
              >
                <div className={`w-8 h-8 rounded-lg ${item.bg} flex items-center justify-center shrink-0`}>{item.icon}</div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500 leading-snug">{item.label}</p>
                  <p className="text-lg font-black text-slate-900 leading-tight">{item.val}</p>
                </div>
              </button>
            ))}
          </div>
        </Card>

        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">{t('admin:sections.Finance & Credit')}</h3>
              <p className="text-[11px] text-slate-500">
                {isHindi ? 'पृथक रिटेल खाता, सप्लायर क्रेडिट और ऋणदाता लेज़र' : 'Isolated retail Khata, Supplier Credit & RBI partner loans'}
              </p>
            </div>
            <button
              onClick={() => jump('credit-analytics')}
              className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
            >
              {t('admin:modules.credit-analytics')}
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: t('admin:overview.kpis.shopkeeperCredit'), val: formatINR(fin.outstandingShopkeeperCreditPaise), tab: 'shopkeeper-credit', icon: <CreditCard className="w-4 h-4 text-blue-600" />, bg: 'bg-blue-50' },
              { label: t('admin:overview.kpis.supplierCredit'), val: formatINR(fin.outstandingSupplierCreditPaise), tab: 'supplier-credit', icon: <CreditCard className="w-4 h-4 text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: isHindi ? 'जारी क्रेडिट / सक्रिय खाते' : 'Credit Issued / Active', val: `${formatINR(fin.totalCreditIssuedPaise)} (${counts.activeCreditAccounts ?? 0})`, tab: 'credit-analytics', icon: <Landmark className="w-4 h-4 text-indigo-600" />, bg: 'bg-indigo-50' },
              { label: isHindi ? 'लंबित / पूर्ण निपटान' : 'Pending / Paid Payouts', val: `${formatINR(fin.pendingSettlementsPaise)} / ${formatINR(fin.settledPayoutsPaise)}`, tab: 'settlements', icon: <ShieldCheck className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
              { label: t('admin:overview.kpis.failedTx'), val: counts.failedPayments ?? 0, tab: 'payments', icon: <AlertTriangle className="w-4 h-4 text-rose-600" />, bg: 'bg-rose-50' },
              { label: t('admin:overview.kpis.refundRequests'), val: `${counts.refundRequests ?? 0} (${formatINR(fin.totalRefundsPaise)})`, tab: 'refunds', icon: <RefreshCcw className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
            ].map((item) => (
              <button
                key={item.label}
                type="button"
                onClick={() => jump(item.tab)}
                className="p-3 rounded-xl bg-slate-50/90 border border-slate-200/70 hover:bg-blue-50/50 hover:border-blue-200 transition-all text-left flex items-center gap-2.5"
              >
                <div className={`w-8 h-8 rounded-lg ${item.bg} flex items-center justify-center shrink-0`}>{item.icon}</div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-slate-500 leading-snug">{item.label}</p>
                  <p className="text-base font-black text-slate-900 leading-tight">{item.val}</p>
                </div>
              </button>
            ))}
          </div>
        </Card>
      </div>

      {/* Tier 3: Interactive 3D WebGL Analytics (Default) + Preserved 2D Fallback */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Chart 1: 3D Revenue Comparison & Sales Growth */}
        <Card className="p-5 border border-slate-200/80">
          <div className="flex items-center justify-between mb-3">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
                1. {t('admin:overview.charts.b2cVsB2b')} ({chartDim.toUpperCase()})
              </h3>
              <p className="text-[11px] text-slate-500">
                {t('admin:overview.charts.revenueTrend')}
              </p>
            </div>
          </div>

          {chartDim === '3d' ? (
            <RibbonSurface3DChart
              data={revenueChartData}
              xKey="date"
              series={[
                { key: 'b2cGmvRupees', label: t('admin:overview.kpis.b2cSales'), color: '#16a34a' },
                { key: 'b2bGmvRupees', label: t('admin:overview.kpis.b2bSales'), color: '#2563eb' },
                { key: 'platformFeeRupees', label: isHindi ? 'प्लेटफ़ॉर्म शुल्क (₹)' : 'Platform Fee (₹)', color: '#f59e0b' },
              ]}
              valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                {singleDayRevenue ? (
                  <BarChart data={revenueChartData} maxBarSize={48}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={(v) => formatCompactINR(Number(v), isHindi)} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="b2cGmvRupees" name={t('admin:overview.kpis.b2cSales')} fill="#16a34a" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="b2bGmvRupees" name={t('admin:overview.kpis.b2bSales')} fill="#2563eb" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="platformFeeRupees" name={isHindi ? 'प्लेटफ़ॉर्म राजस्व (₹)' : 'Platform Revenue (₹)'} fill="#f59e0b" radius={[6, 6, 0, 0]} />
                  </BarChart>
                ) : (
                  <AreaChart data={revenueChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={(v) => formatCompactINR(Number(v), isHindi)} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="b2cGmvRupees" name={t('admin:overview.kpis.b2cSales')} stroke="#16a34a" fill="#dcfce7" />
                    <Area type="monotone" dataKey="b2bGmvRupees" name={t('admin:overview.kpis.b2bSales')} stroke="#2563eb" fill="#dbeafe" />
                    <Area type="monotone" dataKey="platformFeeRupees" name={isHindi ? 'प्लेटफ़ॉर्म राजस्व (₹)' : 'Platform Revenue (₹)'} stroke="#f59e0b" fill="#fef3c7" />
                  </AreaChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 2: 3D Sales Order Volume Growth */}
        <Card className="p-5 border border-slate-200/80">
          <div className="mb-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              2. {t('admin:overview.kpis.totalOrders')} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'चयनित अवधि में ऑर्डर वृद्धि रुझान' : 'Confirmed order volume across the selected window'}
            </p>
          </div>
          {chartDim === '3d' ? (
            <Bar3DChart
              data={revenueChartData}
              xKey="date"
              series={[{ key: 'orders', label: t('admin:overview.kpis.totalOrders'), color: '#2563eb' }]}
              valueFormatter={(v) => `${v} ${isHindi ? 'ऑर्डर' : 'orders'}`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={revenueChartData} maxBarSize={52}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(val: number) => `${val} ${isHindi ? 'ऑर्डर' : 'orders'}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="orders" name={t('admin:overview.kpis.totalOrders')} fill="#2563eb" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 3: 3D Customer vs Business Buyer Registration */}
        <Card className="p-5 border border-slate-200/80">
          <div className="mb-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              3. {t('admin:overview.charts.participantGrowth')} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'B2C परिवार बनाम B2B खरीदार पंजीकरण वृद्धि' : 'B2C Household vs B2B Buyer onboarding growth'}
            </p>
          </div>
          {chartDim === '3d' ? (
            <Bar3DChart
              data={analytics.growthSeries || []}
              xKey="date"
              series={[
                { key: 'customers', label: t('admin:overview.kpis.totalCustomers'), color: '#2563eb' },
                { key: 'businessBuyers', label: t('admin:overview.kpis.totalBusinessBuyers'), color: '#16a34a' },
              ]}
              valueFormatter={(v) => `${v}`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                {(analytics.growthSeries || []).length <= 1 ? (
                  <BarChart data={analytics.growthSeries || []} maxBarSize={48}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="customers" name={t('admin:overview.kpis.totalCustomers')} fill="#2563eb" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="businessBuyers" name={t('admin:overview.kpis.totalBusinessBuyers')} fill="#16a34a" radius={[6, 6, 0, 0]} />
                  </BarChart>
                ) : (
                  <LineChart data={analytics.growthSeries || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="customers" name={t('admin:overview.kpis.totalCustomers')} stroke="#2563eb" strokeWidth={2.5} dot={{ r: 4 }} />
                    <Line type="monotone" dataKey="businessBuyers" name={t('admin:overview.kpis.totalBusinessBuyers')} stroke="#16a34a" strokeWidth={2.5} dot={{ r: 4 }} />
                  </LineChart>
                )}
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 4: 3D Donut Order Status Distribution */}
        <Card className="p-5 border border-slate-200/80">
          <div className="mb-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              4. {t('admin:overview.charts.orderStatus')} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">{t('admin:overview.charts.dragToRotate')}</p>
          </div>
          {chartDim === '3d' ? (
            <DonutPie3DChart
              data={orderStatusData}
              nameKey="status"
              valueKey="count"
              innerRadius={1.05}
              outerRadius={2.3}
              valueFormatter={(v) => `${v} ${isHindi ? 'ऑर्डर' : 'orders'}`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={orderStatusData} dataKey="count" nameKey="status" cx="50%" cy="50%" innerRadius={48} outerRadius={84} paddingAngle={3} label>
                    {orderStatusData.map((_: unknown, idx: number) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 5: 3D Pie Channel Revenue Share + Top Seller Rankings */}
        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              5. {t('admin:overview.charts.topShops')} &amp; {t('admin:overview.charts.topWholesalers')} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'GMV व प्लेटफ़ॉर्म शुल्क मिश्रण + शीर्ष किराना व थोक विक्रेता' : 'GMV & Platform Fee mix + ranked retail Kiranas and wholesalers'}
            </p>
          </div>

          {chartDim === '3d' && (
            <DonutPie3DChart
              data={revenueSharePie}
              nameKey="channel"
              valueKey="rupees"
              colors={['#16a34a', '#2563eb', '#f59e0b']}
              innerRadius={0}
              outerRadius={2.15}
              height={220}
              valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <p className="font-bold text-slate-700">
                {t('admin:overview.kpis.totalShops')} ({analytics.sellerCounts?.retailShops ?? 0})
              </p>
              {(analytics.topShops || []).map((s: { id: string; name: string; gmvPaise: number }, i: number) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => navigate(`/admin/records/shop/${s.id}?from=overview`)}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/60 hover:border-blue-200 space-y-1.5 transition-colors"
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-semibold text-slate-800 truncate">
                      <span className="inline-block w-4 text-blue-600 font-black">#{i + 1}</span> {s.name}
                    </span>
                    <span className="font-extrabold text-blue-700 shrink-0">{formatINR(s.gmvPaise)}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-blue-600 rounded-full" style={{ width: `${Math.round((s.gmvPaise * 100) / topShopMax)}%` }} />
                  </div>
                </button>
              ))}
            </div>
            <div className="space-y-2">
              <p className="font-bold text-slate-700">
                {t('admin:overview.kpis.totalWholesalers')} ({analytics.sellerCounts?.wholesalers ?? 0})
              </p>
              {(analytics.topWholesalers || []).map((w: { id: string; name: string; gmvPaise: number }, i: number) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => navigate(`/admin/records/wholesaler/${w.id}?from=overview`)}
                  className="w-full text-left p-2.5 rounded-xl bg-slate-50 hover:bg-emerald-50/70 border border-slate-200/60 hover:border-emerald-200 space-y-1.5 transition-colors"
                >
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-semibold text-slate-800 truncate">
                      <span className="inline-block w-4 text-emerald-600 font-black">#{i + 1}</span> {w.name}
                    </span>
                    <span className="font-extrabold text-emerald-700 shrink-0">{formatINR(w.gmvPaise)}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.round((w.gmvPaise * 100) / topWsMax)}%` }} />
                  </div>
                </button>
              ))}
            </div>
          </div>
        </Card>

        {/* Chart 6: 3D Credit Books, Refunds & Settlements Financial Analytics */}
        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              6. {t('admin:overview.charts.creditPortfolio')} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'स्वीकृत क्रेडिट सीमा बनाम बकाया राशि' : 'Sanctioned credit limit vs utilized balance across all 3 books'}
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <button
              type="button"
              onClick={() => jump('refunds')}
              className="text-left p-3 rounded-xl bg-amber-50/70 hover:bg-amber-100/70 border border-amber-200/70 transition-colors"
            >
              <p className="text-slate-600 font-semibold">
                {t('admin:overview.kpis.refundRequests')} ({analytics.refundStats?.totalCount ?? 0})
              </p>
              <p className="text-base font-black text-amber-900 mt-0.5">{formatINR(analytics.refundStats?.totalPaise)}</p>
            </button>
            <button
              type="button"
              onClick={() => jump('settlements')}
              className="text-left p-3 rounded-xl bg-emerald-50/70 hover:bg-emerald-100/70 border border-emerald-200/70 transition-colors"
            >
              <p className="text-slate-600 font-semibold">{t('admin:modules.settlements')}</p>
              <p className="text-base font-black text-emerald-900 mt-0.5">{formatINR(analytics.settlementReconciliation?.settledPaise)}</p>
            </button>
          </div>

          {chartDim === '3d' ? (
            <Bar3DChart
              data={creditChartData}
              xKey="portfolio"
              series={[
                { key: 'limitRupees', label: isHindi ? 'स्वीकृत सीमा (₹)' : 'Sanctioned Limit (₹)', color: '#94a3b8' },
                { key: 'outstandingRupees', label: isHindi ? 'बकाया राशि (₹)' : 'Outstanding (₹)', color: '#2563eb' },
              ]}
              valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
              height={220}
            />
          ) : (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={creditChartData} maxBarSize={42}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="portfolio" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => formatCompactINR(Number(v), isHindi)} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="limitRupees" name={isHindi ? 'स्वीकृत सीमा (₹)' : 'Sanctioned Limit (₹)'} fill="#cbd5e1" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="outstandingRupees" name={isHindi ? 'बकाया राशि (₹)' : 'Outstanding (₹)'} fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 7: Pincode & City Sales Breakdown */}
        <Card className="p-5 border border-slate-200/80 space-y-3">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              7. {isHindi ? 'पिनकोड व शहर-वार बिक्री प्रदर्शन' : 'Pincode & City-Wise Sales'} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'शीर्ष डिलीवरी पिनकोड और शहर GMV वितरण' : 'Top delivery pincodes and city-level GMV performance'}
            </p>
          </div>
          {chartDim === '3d' ? (
            <Bar3DChart
              data={pincodeSalesData}
              xKey="pincode"
              series={[{ key: 'gmvRupees', label: isHindi ? 'पिनकोड GMV (₹)' : 'Pincode GMV (₹)', color: '#0891b2' }]}
              valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
              height={220}
            />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={pincodeSalesData} maxBarSize={44}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="pincode" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={(v) => formatCompactINR(Number(v), isHindi)} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Bar dataKey="gmvRupees" name={isHindi ? 'पिनकोड GMV (₹)' : 'Pincode GMV (₹)'} fill="#0891b2" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="flex flex-wrap gap-2 text-[11px]">
            {(analytics.citySales || []).map((c: { city: string; gmvPaise: number }) => (
              <button
                key={c.city}
                type="button"
                onClick={() => jump('pincodes')}
                className="px-2.5 py-1 rounded-full bg-slate-100 hover:bg-blue-50 hover:text-blue-700 text-slate-700 font-bold transition-colors"
              >
                {localizeCatalogText(c.city, language)}: {formatINR(c.gmvPaise)}
              </button>
            ))}
          </div>
        </Card>

        {/* Chart 8: Category Sales & Payment Method Distribution */}
        <Card className="p-5 border border-slate-200/80 space-y-3">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              8. {isHindi ? 'श्रेणी बिक्री व भुगतान विधि वितरण' : 'Category Sales & Payment Mix'} ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'श्रेणी राजस्व व UPI/कार्ड/नकद/क्रेडिट अनुपात' : 'Revenue by grocery category and payment mode mix'}
            </p>
          </div>
          {chartDim === '3d' ? (
            <DonutPie3DChart
              data={categorySalesData}
              nameKey="category"
              valueKey="rupees"
              colors={['#2563eb', '#16a34a', '#f59e0b', '#7c3aed', '#0891b2', '#ec4899']}
              valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
              height={220}
            />
          ) : (
            <div className="h-56">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={categorySalesData} dataKey="rupees" nameKey="category" cx="50%" cy="50%" innerRadius={42} outerRadius={78} paddingAngle={3}>
                    {categorySalesData.map((_: unknown, idx: number) => (
                      <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
          <div className="flex flex-wrap gap-2 text-[11px]">
            {(analytics.paymentDistribution || []).map((pm: { mode: string; count: number; amountPaise: number }) => (
              <button
                key={pm.mode}
                type="button"
                onClick={() => jump('payments')}
                className="px-2.5 py-1 rounded-full bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-100 font-bold transition-colors"
              >
                {translatePaymentMode(pm.mode, t)}: {pm.count} ({formatINR(pm.amountPaise)})
              </button>
            ))}
          </div>
        </Card>
      </div>
    </div>
  );
}
