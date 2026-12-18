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
  Boxes,
  Calendar,
  CreditCard,
  Download,
  FileSpreadsheet,
  Landmark,
  Package,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Button, Card, StatCard } from '../../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart, RibbonSurface3DChart } from '../../../components/charts3d/Chart3D';
import { formatINR } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

const PIE_COLORS = ['#2563eb', '#f59e0b', '#10b981', '#6366f1', '#ec4899', '#0ea5e9'];

export function WholesalerOverviewModule() {
  const { t, isHindi } = useLanguage();
  const accessToken = useAppStore((s) => s.accessToken);
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'custom'>('30d');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [viewMode, setViewMode] = useState<'3d' | '2d'>('3d');

  const queryParams =
    range === 'custom' && customFrom && customTo
      ? `range=custom&from=${encodeURIComponent(customFrom)}&to=${encodeURIComponent(customTo)}`
      : `range=${range}`;

  const { data, isLoading } = useQuery({
    queryKey: ['ws-erp-dashboard', range, customFrom, customTo],
    queryFn: async () => (await api.get(`/wholesalers/erp/dashboard?${queryParams}`)).data.data,
  });

  const handleExport = async (format: 'csv' | 'excel') => {
    const res = await fetch(`${api.defaults.baseURL}/wholesalers/erp/dashboard/export?${queryParams}&format=${format}`, {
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

  if (isLoading || !data) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'रीयल-टाइम थोक बिज़नेस एनालिटिक्स लोड हो रहा है...' : 'Loading real-time wholesale business intelligence...'}
      </Card>
    );
  }

  const { stats, charts } = data;
  const rev = stats.revenue || {};
  const ret = stats.retailers || {};
  const ord = stats.orders || {};
  const prod = stats.products || {};
  const fin = stats.finance || {};
  const crd = stats.credit || {};

  const dailyRows = (charts.dailySales || []).map((d: { date: string; salesPaise: number; netPaise: number; orders: number }) => ({
    date: d.date,
    salesRupees: Math.round((d.salesPaise || 0) / 100),
    netRupees: Math.round((d.netPaise || 0) / 100),
    orders: d.orders || 0,
  }));

  const monthlyRows = (charts.monthlyRevenue || []).map((m: { month: string; grossPaise: number; netPaise: number; commissionPaise: number }) => ({
    month: m.month,
    grossRupees: Math.round((m.grossPaise || 0) / 100),
    netRupees: Math.round((m.netPaise || 0) / 100),
    commissionRupees: Math.round((m.commissionPaise || 0) / 100),
  }));

  const orderTrendRows = (charts.orderTrends || []).map((d: { date: string; pending: number; processing: number; dispatched: number; delivered: number; cancelled: number }) => ({
    date: d.date,
    pending: d.pending || 0,
    processing: d.processing || 0,
    dispatched: d.dispatched || 0,
    delivered: d.delivered || 0,
    cancelled: d.cancelled || 0,
  }));

  const retailerRows = (charts.retailerRevenue || []).map((r: { name: string; revenuePaise: number; orders: number }) => ({
    name: r.name.slice(0, 14),
    rupees: Math.round((r.revenuePaise || 0) / 100),
    orders: r.orders || 0,
  }));

  const categoryRows = (charts.categorySales || []).map((c: { category: string; revenuePaise: number; qty: number }) => ({
    category: c.category,
    rupees: Math.round((c.revenuePaise || 0) / 100),
    qty: c.qty || 0,
  }));

  const topProdRows = (charts.topProducts || []).map((p: { name: string; revenuePaise: number; qty: number }) => ({
    name: p.name.slice(0, 14),
    rupees: Math.round((p.revenuePaise || 0) / 100),
    qty: p.qty || 0,
  }));

  const creditRows = (charts.creditUtilization || []).map((c: { name: string; limitPaise: number; outstandingPaise: number }) => ({
    name: c.name.slice(0, 14),
    limitRupees: Math.round((c.limitPaise || 0) / 100),
    outstandingRupees: Math.round((c.outstandingPaise || 0) / 100),
  }));

  const payRows = (charts.paymentCollection || []).map((p: { mode: string; collectedPaise: number; pendingPaise: number }) => ({
    mode: p.mode,
    collectedRupees: Math.round((p.collectedPaise || 0) / 100),
    pendingRupees: Math.round((p.pendingPaise || 0) / 100),
  }));

  const rupeeFmt = (v: number) => `₹${Number(v || 0).toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`;

  return (
    <div className="space-y-6">
      {/* Toolbar: Date Filters + 2D/3D Toggle + CSV/Excel Export */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Calendar className="w-4 h-4 text-blue-600" />
          {(['7d', '30d', '90d', 'custom'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRange(r)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                range === r ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
              }`}
            >
              {r === '7d'
                ? isHindi
                  ? '7 दिन'
                  : '7 Days'
                : r === '30d'
                ? isHindi
                  ? '30 दिन'
                  : '30 Days'
                : r === '90d'
                ? isHindi
                  ? '90 दिन'
                  : '90 Days'
                : isHindi
                ? 'कस्टम तिथि'
                : 'Custom Date'}
            </button>
          ))}
          {range === 'custom' && (
            <div className="flex items-center gap-2">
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
          <Button size="sm" variant="secondary" onClick={() => handleExport('csv')}>
            <Download className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.exportCsv')}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => handleExport('excel')}>
            <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> {t('wholesaler:erp.common.exportExcel')}
          </Button>
        </div>
      </Card>

      {/* 6 Comprehensive Real-Time KPI Categories */}
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label={isHindi ? 'कुल राजस्व' : 'Total Revenue'} value={formatINR(rev.totalRevenuePaise)} tone="blue" icon={<TrendingUp className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'आज का राजस्व' : "Today's Revenue"} value={formatINR(rev.todayRevenuePaise)} />
          <StatCard label={isHindi ? 'साप्ताहिक राजस्व' : 'Weekly Revenue'} value={formatINR(rev.weeklyRevenuePaise)} />
          <StatCard label={isHindi ? 'मासिक राजस्व' : 'Monthly Revenue'} value={formatINR(rev.monthlyRevenuePaise)} />
          <StatCard label={isHindi ? 'अवधि थोक बिक्री' : 'Period Gross Sales'} value={formatINR(rev.grossWholesaleSalesPaise)} />
          <StatCard label={isHindi ? 'शुद्ध आय' : 'Net Revenue'} value={formatINR(rev.netRevenuePaise)} tone="blue" />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
          <StatCard label={isHindi ? 'कुल खुदरा विक्रेता' : 'Total Retailers'} value={ret.totalRetailers ?? 0} icon={<Users className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'सक्रिय खुदरा विक्रेता' : 'Active Retailers'} value={ret.activeRetailers ?? 0} tone="blue" />
          <StatCard label={isHindi ? 'नए खुदरा विक्रेता' : 'New Retailers'} value={ret.newRetailers ?? 0} />
          <StatCard label={isHindi ? 'लंबित अनुरोध' : 'Pending Requests'} value={ret.pendingRetailerRequests ?? 0} tone="amber" />
          <StatCard label={isHindi ? 'अवरुद्ध खुदरा विक्रेता' : 'Blocked Retailers'} value={ret.blockedRetailers ?? 0} />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-8 gap-3">
          <StatCard label={isHindi ? 'कुल ऑर्डर' : 'Total Orders'} value={ord.totalOrders ?? 0} icon={<Package className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'नए ऑर्डर' : 'New Orders'} value={ord.newOrders ?? 0} tone="blue" />
          <StatCard label={isHindi ? 'स्वीकृति लंबित' : 'Pending Accept'} value={ord.pendingAcceptance ?? 0} tone="amber" />
          <StatCard label={isHindi ? 'प्रोसेसिंग' : 'Processing'} value={ord.processing ?? 0} />
          <StatCard label={isHindi ? 'डिस्पैच' : 'Dispatched'} value={ord.dispatched ?? 0} />
          <StatCard label={isHindi ? 'डिलीवर' : 'Delivered'} value={ord.delivered ?? 0} tone="blue" />
          <StatCard label={isHindi ? 'रद्द' : 'Cancelled'} value={ord.cancelled ?? 0} />
          <StatCard label={isHindi ? 'रिटर्न' : 'Returned'} value={ord.returned ?? 0} tone="amber" />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label={isHindi ? 'कुल उत्पाद' : 'Total Products'} value={prod.totalProducts ?? 0} icon={<Boxes className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'सक्रिय SKU' : 'Active Products'} value={prod.activeProducts ?? 0} tone="blue" />
          <StatCard label={isHindi ? 'समीक्षा लंबित' : 'Pending Approval'} value={prod.pendingApproval ?? 0} />
          <StatCard label={isHindi ? 'कम स्टॉक' : 'Low Stock'} value={prod.lowStock ?? 0} tone="amber" />
          <StatCard label={isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'} value={prod.outOfStock ?? 0} tone="amber" />
          <StatCard label={isHindi ? 'शीघ्र समाप्ति' : 'Expiring SKUs'} value={prod.expiringProducts ?? 0} />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label={isHindi ? 'प्लेटफ़ॉर्म कमीशन' : 'Commission'} value={formatINR(fin.totalCommissionPaise)} icon={<Wallet className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'लागू GST कर' : 'Applicable Taxes'} value={formatINR(fin.applicableTaxesPaise)} />
          <StatCard label={isHindi ? 'लंबित सेटलमेंट' : 'Pending Settle'} value={formatINR(fin.pendingSettlementPaise)} tone="amber" />
          <StatCard label={isHindi ? 'पूर्ण सेटलमेंट' : 'Completed Settle'} value={formatINR(fin.completedSettlementPaise)} tone="blue" />
          <StatCard label={isHindi ? 'उपलब्ध शेष' : 'Available Balance'} value={formatINR(fin.availableBalancePaise)} tone="blue" />
          <StatCard label={isHindi ? 'रिफंड राशि' : 'Refunds'} value={formatINR(fin.refundsPaise)} />
        </div>

        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-3">
          <StatCard label={isHindi ? 'जारी क्रेडिट सीमा' : 'Credit Issued'} value={formatINR(crd.creditIssuedPaise)} icon={<Landmark className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'कुल बकाया' : 'Credit Outstanding'} value={formatINR(crd.creditOutstandingPaise)} tone="amber" />
          <StatCard label={isHindi ? 'उपलब्ध क्षमता' : 'Credit Capacity'} value={formatINR(crd.availableCreditCapacityPaise)} tone="blue" />
          <StatCard label={isHindi ? 'वसूल राशि' : 'Collected'} value={formatINR(crd.amountCollectedPaise)} />
          <StatCard label={isHindi ? 'अतिदेय राशि' : 'Overdue Amount'} value={formatINR(crd.overdueAmountPaise)} tone="amber" />
          <StatCard label={isHindi ? 'आगामी भुगतान' : 'Upcoming Due'} value={formatINR(crd.upcomingRepaymentsPaise)} icon={<CreditCard className="w-4 h-4" />} />
        </div>
      </div>

      {/* 8 Real-Database Interactive Charts (3D by default with 2D Toggle) */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            1. {isHindi ? 'दैनिक थोक बिक्री और शुद्ध आय (₹)' : 'Daily Sales vs Net Revenue (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <RibbonSurface3DChart
              data={dailyRows}
              xKey="date"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'salesRupees', label: isHindi ? 'सकल बिक्री' : 'Gross Sales', color: '#2563eb' },
                { key: 'netRupees', label: isHindi ? 'शुद्ध आय' : 'Net Revenue', color: '#10b981' },
              ]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={dailyRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Line type="monotone" dataKey="salesRupees" name={isHindi ? 'सकल बिक्री' : 'Gross'} stroke="#2563eb" strokeWidth={2.5} />
                  <Line type="monotone" dataKey="netRupees" name={isHindi ? 'शुद्ध आय' : 'Net'} stroke="#10b981" strokeWidth={2} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            2. {isHindi ? 'मासिक राजस्व व कमीशन तुलना (₹)' : 'Monthly Revenue & Commission (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={monthlyRows}
              xKey="month"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'grossRupees', label: isHindi ? 'सकल राजस्व' : 'Gross Revenue', color: '#2563eb' },
                { key: 'commissionRupees', label: isHindi ? 'कमीशन' : 'Commission', color: '#f59e0b' },
                { key: 'netRupees', label: isHindi ? 'शुद्ध देय' : 'Net Payable', color: '#10b981' },
              ]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={monthlyRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="grossRupees" name={isHindi ? 'सकल' : 'Gross'} fill="#2563eb" />
                  <Bar dataKey="netRupees" name={isHindi ? 'शुद्ध' : 'Net'} fill="#10b981" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            3. {isHindi ? 'ऑर्डर स्थिति रुझान' : 'Order Trends by Status'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={orderTrendRows}
              xKey="date"
              valueFormatter={(v) => `${v}`}
              series={[
                { key: 'pending', label: isHindi ? 'लंबित' : 'Pending', color: '#f59e0b' },
                { key: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Dispatched', color: '#2563eb' },
                { key: 'delivered', label: isHindi ? 'डिलीवर' : 'Delivered', color: '#10b981' },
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
                  <Bar dataKey="pending" fill="#f59e0b" />
                  <Bar dataKey="dispatched" fill="#2563eb" />
                  <Bar dataKey="delivered" fill="#10b981" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            4. {isHindi ? 'शीर्ष खुदरा विक्रेता राजस्व (₹)' : 'Retailer-Wise Revenue (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={retailerRows}
              xKey="name"
              valueFormatter={rupeeFmt}
              series={[{ key: 'rupees', label: isHindi ? 'राजस्व' : 'Revenue', color: '#1d4ed8' }]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={retailerRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="rupees" fill="#1d4ed8" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            5. {isHindi ? 'श्रेणी-वार बिक्री वितरण (₹)' : 'Category-Wise Sales Distribution (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <DonutPie3DChart
              data={categoryRows}
              nameKey="category"
              valueKey="rupees"
              valueFormatter={rupeeFmt}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={categoryRows} dataKey="rupees" nameKey="category" outerRadius={85} label>
                    {categoryRows.map((_: unknown, idx: number) => (
                      <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                    ))}
                  </Pie>
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            6. {isHindi ? 'सर्वाधिक बिकने वाले थोक उत्पाद (₹)' : 'Top-Selling Products (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={topProdRows}
              xKey="name"
              valueFormatter={rupeeFmt}
              series={[{ key: 'rupees', label: isHindi ? 'बिक्री' : 'Sales', color: '#0ea5e9' }]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={topProdRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="rupees" fill="#0ea5e9" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            7. {isHindi ? 'क्रेडिट उपयोग बनाम स्वीकृत सीमा (₹)' : 'Credit Utilization vs Approved Limit (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={creditRows}
              xKey="name"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'limitRupees', label: isHindi ? 'क्रेडिट सीमा' : 'Credit Limit', color: '#2563eb' },
                { key: 'outstandingRupees', label: isHindi ? 'बकाया' : 'Outstanding', color: '#f59e0b' },
              ]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={creditRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="limitRupees" fill="#2563eb" />
                  <Bar dataKey="outstandingRupees" fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            8. {isHindi ? 'भुगतान वसूली बनाम लंबित (₹)' : 'Payment Collection vs Pending (₹)'}
          </h3>
          {viewMode === '3d' ? (
            <Bar3DChart
              data={payRows}
              xKey="mode"
              valueFormatter={rupeeFmt}
              series={[
                { key: 'collectedRupees', label: isHindi ? 'वसूल' : 'Collected', color: '#10b981' },
                { key: 'pendingRupees', label: isHindi ? 'लंबित' : 'Pending', color: '#f59e0b' },
              ]}
            />
          ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={payRows}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="mode" tick={{ fontSize: 10 }} />
                  <YAxis tick={{ fontSize: 10 }} />
                  <Tooltip />
                  <Bar dataKey="collectedRupees" fill="#10b981" />
                  <Bar dataKey="pendingRupees" fill="#f59e0b" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
