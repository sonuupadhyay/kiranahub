import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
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

const COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

function formatCompactINR(rupees: number): string {
  if (rupees >= 100000) return `₹${(rupees / 100000).toFixed(1)}L`;
  if (rupees >= 1000) return `₹${(rupees / 1000).toFixed(0)}K`;
  return `₹${rupees}`;
}

export function AdminOverview({
  mode = 'overview',
  onNavigateTab,
}: {
  mode?: 'overview' | 'reports';
  onNavigateTab?: (tabId: string) => void;
}) {
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [activePreset, setActivePreset] = useState<number | null>(null);
  const [chartDim, setChartDim] = useState<'3d' | '2d'>('3d');

  const dashQ = useQuery({
    queryKey: ['admin-dashboard', fromDate, toDate],
    queryFn: async () =>
      (await api.get('/admin/dashboard', { params: { from: fromDate || undefined, to: toDate || undefined } })).data.data,
  });

  const analyticsQ = useQuery({
    queryKey: ['analytics-admin', fromDate, toDate],
    queryFn: async () =>
      (await api.get('/analytics/admin', { params: { from: fromDate || undefined, to: toDate || undefined } })).data.data,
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

  const revenueChartData = (analytics.revenueSeries || []).map(
    (r: { date: string; b2cGmvPaise: number; b2bGmvPaise: number; platformRevenuePaise: number; orders: number }) => ({
      date: r.date,
      b2cGmvRupees: Math.round((r.b2cGmvPaise || 0) / 100),
      b2bGmvRupees: Math.round((r.b2bGmvPaise || 0) / 100),
      platformFeeRupees: Math.round((r.platformRevenuePaise || 0) / 100),
      orders: r.orders || 0,
    })
  );

  const revenueSharePie = [
    { channel: 'B2C Retail GMV', rupees: Math.round((fin.b2cGmvPaise || 0) / 100) },
    { channel: 'B2B Wholesale GMV', rupees: Math.round((fin.b2bGmvPaise || 0) / 100) },
    { channel: 'Platform Fee', rupees: Math.round((fin.platformRevenuePaise || 0) / 100) },
  ].filter((x) => x.rupees > 0);

  const singleDayRevenue = revenueChartData.length <= 1;

  const creditChartData = (analytics.creditPortfolio || []).map(
    (c: { portfolio: string; limitPaise: number; outstandingPaise: number }) => ({
      portfolio: c.portfolio,
      limitRupees: Math.round((c.limitPaise || 0) / 100),
      outstandingRupees: Math.round((c.outstandingPaise || 0) / 100),
    })
  );

  const topShopMax = Math.max(1, ...((analytics.topShops || []).map((s: { gmvPaise: number }) => s.gmvPaise) || [1]));
  const topWsMax = Math.max(1, ...((analytics.topWholesalers || []).map((w: { gmvPaise: number }) => w.gmvPaise) || [1]));

  const jump = (tabId: string) => {
    if (onNavigateTab) onNavigateTab(tabId);
  };

  if (dashQ.isLoading || analyticsQ.isLoading) {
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

  return (
    <div className="space-y-5">
      {/* Executive Command Filter & 3D/2D Mode Switcher */}
      <Card className="px-4 py-3 border border-slate-200/80 shadow-xs flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-blue-600 shrink-0">
            <TrendingUp className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="font-extrabold text-sm text-slate-900 truncate">
              {mode === 'reports' ? 'Enterprise 3D Reports & Financial Reconciliation' : 'Executive Commerce & 3D Telemetry Command'}
            </h2>
            <p className="text-[11px] text-slate-500 truncate">
              Live WebGL 3D Analytics (default) • Exact integer paise metrics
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
              <Box className="w-3.5 h-3.5" /> 3D View
            </button>
            <button
              type="button"
              onClick={() => setChartDim('2d')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold transition-all ${
                chartDim === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:bg-white/70'
              }`}
            >
              <Layers className="w-3.5 h-3.5" /> 2D Classic
            </button>
          </div>

          <div className="flex items-center gap-0.5 bg-slate-100 p-1 rounded-xl text-xs border border-slate-200/70">
            {[
              { label: '7D', val: 7 },
              { label: '30D', val: 30 },
              { label: '90D', val: 90 },
              { label: 'All', val: null },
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
            <Download className="w-3.5 h-3.5" /> Export CSV
          </Button>
        </div>
      </Card>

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
              <p className="text-[11px] font-bold uppercase tracking-wider text-blue-700">Total Transaction Value</p>
              <p className="mt-2 text-2xl sm:text-3xl font-black tracking-tight text-slate-950">{formatINR(fin.totalGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-600/10 text-blue-700 border border-blue-200/60">
              <IndianRupee className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-sky-200/60 flex items-center justify-between text-xs">
            <span className="text-slate-600 font-medium">Platform Revenue</span>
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
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">B2C Retail GMV</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{formatINR(fin.b2cGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-600">
              <Store className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>{counts.b2cOrders ?? 0} Kirana Orders</span>
            <span className="inline-flex items-center gap-0.5 font-bold text-emerald-600">
              Live B2C <ArrowUpRight className="w-3.5 h-3.5" />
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
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">B2B Wholesale GMV</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{formatINR(fin.b2bGmvPaise)}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 text-blue-600">
              <Warehouse className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
            <span>{counts.b2bOrders ?? 0} Bulk Orders</span>
            <span className="inline-flex items-center gap-0.5 font-bold text-blue-600">
              Live B2B <ArrowUpRight className="w-3.5 h-3.5" />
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
              <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Platform Orders</p>
              <p className="mt-2 text-2xl font-black text-slate-900">{counts.totalOrders ?? 0}</p>
            </div>
            <div className="p-2.5 rounded-xl bg-amber-50 text-amber-600">
              <ShoppingBag className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 pt-3 border-t border-slate-100 flex items-center justify-between text-xs">
            <span className="text-slate-500">Pending Queue</span>
            <span className={`px-2.5 py-0.5 rounded-full font-bold ${(counts.pendingOrders ?? 0) > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
              {counts.pendingOrders ?? 0} awaiting action
            </span>
          </div>
        </Card>
      </div>

      {/* Tier 2: Grouped Bento Telemetry */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">Ecosystem Participants & KYC</h3>
              <p className="text-[11px] text-slate-500">Click any metric to inspect or verify accounts</p>
            </div>
            <button
              onClick={() => jump('seller-verification')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold transition-colors ${
                (counts.pendingVerifications ?? 0) > 0
                  ? 'bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100'
                  : 'bg-emerald-50 text-emerald-700 border border-emerald-200'
              }`}
            >
              {counts.pendingVerifications ?? 0} Pending Verifications
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: 'Customers', val: counts.customers ?? 0, tab: 'customers', icon: <Users className="w-4 h-4 text-blue-600" />, bg: 'bg-blue-50' },
              { label: 'Business Buyers', val: counts.businessBuyers ?? 0, tab: 'business-buyers', icon: <Building2 className="w-4 h-4 text-indigo-600" />, bg: 'bg-indigo-50' },
              { label: 'Retail Shops', val: counts.retailShops ?? 0, tab: 'shops', icon: <Store className="w-4 h-4 text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: 'Wholesalers', val: counts.wholesalers ?? 0, tab: 'wholesalers', icon: <Warehouse className="w-4 h-4 text-cyan-600" />, bg: 'bg-cyan-50' },
              { label: 'Delivery Fleet', val: counts.deliveryPartners ?? 0, tab: 'delivery-partners', icon: <Truck className="w-4 h-4 text-slate-700" />, bg: 'bg-slate-100' },
              { label: 'KYC Queue', val: counts.pendingVerifications ?? 0, tab: 'seller-verification', icon: <ShieldCheck className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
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
              <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">Credit Books, Lending & Risk Watch</h3>
              <p className="text-[11px] text-slate-500">Isolated retail Khata, Supplier Credit & RBI partner loans</p>
            </div>
            <button
              onClick={() => jump('credit-analytics')}
              className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
            >
              Isolated Ledgers
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
            {[
              { label: 'Khata Due', val: formatINR(fin.outstandingShopkeeperCreditPaise), tab: 'shopkeeper-credit', icon: <CreditCard className="w-4 h-4 text-blue-600" />, bg: 'bg-blue-50' },
              { label: 'Supplier Credit', val: formatINR(fin.outstandingSupplierCreditPaise), tab: 'supplier-credit', icon: <CreditCard className="w-4 h-4 text-emerald-600" />, bg: 'bg-emerald-50' },
              { label: 'Lender (Test)', val: `${lenderStats.totalApplications ?? 0} (${lenderStats.approvedOrDisbursed ?? 0} ok)`, tab: 'lender-transactions', icon: <Landmark className="w-4 h-4 text-indigo-600" />, bg: 'bg-indigo-50' },
              { label: 'Pending Orders', val: counts.pendingOrders ?? 0, tab: 'b2c-orders', icon: <ShoppingBag className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
              { label: 'Failed Txns', val: counts.failedPayments ?? 0, tab: 'payments', icon: <AlertTriangle className="w-4 h-4 text-rose-600" />, bg: 'bg-rose-50' },
              { label: 'Refunds Due', val: counts.refundRequests ?? 0, tab: 'refunds', icon: <RefreshCcw className="w-4 h-4 text-amber-600" />, bg: 'bg-amber-50' },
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
                1. B2C vs B2B GMV & Platform Revenue ({chartDim.toUpperCase()})
              </h3>
              <p className="text-[11px] text-slate-500">
                {chartDim === '3d' ? 'Interactive 3D extruded revenue comparison' : 'Channel & daily revenue comparison'}
              </p>
            </div>
          </div>

          {chartDim === '3d' ? (
            <RibbonSurface3DChart
              data={revenueChartData}
              xKey="date"
              series={[
                { key: 'b2cGmvRupees', label: 'B2C GMV (₹)', color: '#16a34a' },
                { key: 'b2bGmvRupees', label: 'B2B GMV (₹)', color: '#2563eb' },
                { key: 'platformFeeRupees', label: 'Platform Fee (₹)', color: '#f59e0b' },
              ]}
              valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                {singleDayRevenue ? (
                  <BarChart data={revenueChartData} maxBarSize={48}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={formatCompactINR} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="b2cGmvRupees" name="B2C GMV (₹)" fill="#16a34a" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="b2bGmvRupees" name="B2B GMV (₹)" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="platformFeeRupees" name="Platform Revenue (₹)" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                  </BarChart>
                ) : (
                  <AreaChart data={revenueChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis tickFormatter={formatCompactINR} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="b2cGmvRupees" name="B2C GMV (₹)" stroke="#16a34a" fill="#dcfce7" />
                    <Area type="monotone" dataKey="b2bGmvRupees" name="B2B GMV (₹)" stroke="#2563eb" fill="#dbeafe" />
                    <Area type="monotone" dataKey="platformFeeRupees" name="Platform Revenue (₹)" stroke="#f59e0b" fill="#fef3c7" />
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
              2. Sales Order Growth ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">Confirmed order volume across the selected window</p>
          </div>
          {chartDim === '3d' ? (
            <Bar3DChart
              data={revenueChartData}
              xKey="date"
              series={[{ key: 'orders', label: 'Orders Placed', color: '#2563eb' }]}
              valueFormatter={(v) => `${v} orders`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={revenueChartData} maxBarSize={52}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="date" tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="orders" name="Orders Placed" fill="#2563eb" radius={[8, 8, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        {/* Chart 3: 3D Customer vs Business Buyer Registration */}
        <Card className="p-5 border border-slate-200/80">
          <div className="mb-3">
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              3. Customer vs Business Buyer Registration ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">B2C Household vs B2B Buyer onboarding growth</p>
          </div>
          {chartDim === '3d' ? (
            <Bar3DChart
              data={analytics.growthSeries || []}
              xKey="date"
              series={[
                { key: 'customers', label: 'Household Customers', color: '#2563eb' },
                { key: 'businessBuyers', label: 'Business Buyers', color: '#16a34a' },
              ]}
              valueFormatter={(v) => `${v} accounts`}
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
                    <Bar dataKey="customers" name="Household Customers" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="businessBuyers" name="Business Buyers" fill="#16a34a" radius={[6, 6, 0, 0]} />
                  </BarChart>
                ) : (
                  <LineChart data={analytics.growthSeries || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Line type="monotone" dataKey="customers" name="Household Customers" stroke="#2563eb" strokeWidth={2.5} dot={{ r: 4 }} />
                    <Line type="monotone" dataKey="businessBuyers" name="Business Buyers" stroke="#16a34a" strokeWidth={2.5} dot={{ r: 4 }} />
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
              4. Order Status Distribution ({chartDim === '3d' ? '3D DONUT' : '2D DONUT'})
            </h3>
            <p className="text-[11px] text-slate-500">Hover any 3D wedge to pop out exact count & share</p>
          </div>
          {chartDim === '3d' ? (
            <DonutPie3DChart
              data={analytics.orderStatusDistribution || []}
              nameKey="status"
              valueKey="count"
              innerRadius={1.05}
              outerRadius={2.3}
              valueFormatter={(v) => `${v} orders`}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={analytics.orderStatusDistribution || []} dataKey="count" nameKey="status" cx="50%" cy="50%" innerRadius={48} outerRadius={84} paddingAngle={3} label>
                    {(analytics.orderStatusDistribution || []).map((_: unknown, idx: number) => (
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
              5. Financial Channel Mix ({chartDim === '3d' ? '3D PIE' : 'LEADERBOARD'}) & Top Sellers
            </h3>
            <p className="text-[11px] text-slate-500">GMV & Platform Fee mix + ranked retail Kiranas and wholesalers</p>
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
              valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
            />
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <div className="space-y-2">
              <p className="font-bold text-slate-700">Retail Kiranas ({analytics.sellerCounts?.retailShops ?? 0})</p>
              {(analytics.topShops || []).map((s: { id: string; name: string; gmvPaise: number }, i: number) => (
                <div key={s.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/60 space-y-1.5">
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-semibold text-slate-800 truncate">
                      <span className="inline-block w-4 text-blue-600 font-black">#{i + 1}</span> {s.name}
                    </span>
                    <span className="font-extrabold text-blue-700 shrink-0">{formatINR(s.gmvPaise)}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-blue-600 rounded-full" style={{ width: `${Math.round((s.gmvPaise * 100) / topShopMax)}%` }} />
                  </div>
                </div>
              ))}
            </div>
            <div className="space-y-2">
              <p className="font-bold text-slate-700">Wholesalers ({analytics.sellerCounts?.wholesalers ?? 0})</p>
              {(analytics.topWholesalers || []).map((w: { id: string; name: string; gmvPaise: number }, i: number) => (
                <div key={w.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/60 space-y-1.5">
                  <div className="flex justify-between items-center gap-2">
                    <span className="font-semibold text-slate-800 truncate">
                      <span className="inline-block w-4 text-emerald-600 font-black">#{i + 1}</span> {w.name}
                    </span>
                    <span className="font-extrabold text-emerald-700 shrink-0">{formatINR(w.gmvPaise)}</span>
                  </div>
                  <div className="w-full h-1.5 rounded-full bg-slate-200/70 overflow-hidden">
                    <div className="h-full bg-emerald-600 rounded-full" style={{ width: `${Math.round((w.gmvPaise * 100) / topWsMax)}%` }} />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Chart 6: 3D Credit Books, Refunds & Settlements Financial Analytics */}
        <Card className="p-5 border border-slate-200/80 space-y-4">
          <div>
            <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-800">
              6. Financial Credit Books & Settlements ({chartDim.toUpperCase()})
            </h3>
            <p className="text-[11px] text-slate-500">Sanctioned credit limit vs utilized balance across all 3 books</p>
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/70">
              <p className="text-slate-600 font-semibold">Refunds Processed ({analytics.refundStats?.totalCount ?? 0})</p>
              <p className="text-base font-black text-amber-900 mt-0.5">{formatINR(analytics.refundStats?.totalPaise)}</p>
            </div>
            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
              <p className="text-slate-600 font-semibold">Settled Seller Payables</p>
              <p className="text-base font-black text-emerald-900 mt-0.5">{formatINR(analytics.settlementReconciliation?.settledPaise)}</p>
            </div>
          </div>

          {chartDim === '3d' ? (
            <Bar3DChart
              data={creditChartData}
              xKey="portfolio"
              series={[
                { key: 'limitRupees', label: 'Sanctioned Limit (₹)', color: '#94a3b8' },
                { key: 'outstandingRupees', label: 'Outstanding (₹)', color: '#2563eb' },
              ]}
              valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
              height={220}
            />
          ) : (
            <div className="h-44">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={creditChartData} maxBarSize={42}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                  <XAxis dataKey="portfolio" tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <YAxis tickFormatter={formatCompactINR} tick={{ fontSize: 10, fill: '#64748b' }} axisLine={false} tickLine={false} />
                  <Tooltip formatter={(val: number) => `₹${val.toLocaleString('en-IN')}`} contentStyle={{ borderRadius: '12px', border: '1px solid #e2e8f0', fontSize: '12px' }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="limitRupees" name="Sanctioned Limit (₹)" fill="#cbd5e1" radius={[6, 6, 0, 0]} />
                  <Bar dataKey="outstandingRupees" name="Outstanding (₹)" fill="#2563eb" radius={[6, 6, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
