import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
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
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Package,
  Play,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Trash2,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../../utils/format';

export type ReportsSubTab =
  | 'rpt_dashboard'
  | 'rpt_daily_sales'
  | 'rpt_monthly_sales'
  | 'rpt_product_sales'
  | 'rpt_customer_sales'
  | 'rpt_inventory'
  | 'rpt_b2b_purchases'
  | 'rpt_b2c_orders'
  | 'rpt_credit_outstanding'
  | 'rpt_credit_collection'
  | 'rpt_commission'
  | 'rpt_payout'
  | 'rpt_profit_loss'
  | 'rpt_custom'
  | 'rpt_scheduled'
  | 'rpt_export_history'
  | 'rpt_settings';

interface Props {
  activeSection: ReportsSubTab;
  onNavigateSection: (sub: ReportsSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DATE_PRESETS: Array<{ id: string; en: string; hi: string }> = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'yesterday', en: 'Yesterday', hi: 'कल' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'यह माह' },
  { id: 'last_month', en: 'Last Month', hi: 'पिछला माह' },
  { id: 'last_3_months', en: 'Last 3 Months', hi: 'पिछले 3 माह' },
  { id: 'last_6_months', en: 'Last 6 Months', hi: 'पिछले 6 माह' },
  { id: 'this_year', en: 'This Year', hi: 'यह वर्ष' },
  { id: 'last_year', en: 'Last Year', hi: 'पिछला वर्ष' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम अवधि' },
];

const PIE_COLORS = ['#2563eb', '#16a34a', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#64748b'];

const CHART_TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: 'rgba(15, 23, 42, 0.95)',
  border: '1px solid rgba(148, 163, 184, 0.22)',
  borderRadius: '12px',
  color: '#f8fafc',
  fontSize: '12px',
  padding: '8px 12px',
  boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.35)',
};

function ChartEmptyState({ label }: { label: string }) {
  return (
    <div className="h-full flex flex-col items-center justify-center rounded-xl border border-dashed border-slate-200/90 bg-slate-50/70 text-center px-4">
      <BarChart3 className="w-7 h-7 text-slate-300 mb-1.5" />
      <p className="text-xs font-medium text-slate-500">{label}</p>
    </div>
  );
}

function mapSectionToReportKey(sec: ReportsSubTab): string {
  const map: Record<ReportsSubTab, string> = {
    rpt_dashboard: 'dashboard',
    rpt_daily_sales: 'daily_sales',
    rpt_monthly_sales: 'monthly_sales',
    rpt_product_sales: 'product_sales',
    rpt_customer_sales: 'customer_sales',
    rpt_inventory: 'inventory',
    rpt_b2b_purchases: 'b2b_purchases',
    rpt_b2c_orders: 'b2c_orders',
    rpt_credit_outstanding: 'credit_outstanding',
    rpt_credit_collection: 'credit_collection',
    rpt_commission: 'commission',
    rpt_payout: 'payouts',
    rpt_profit_loss: 'profit_loss',
    rpt_custom: 'sales',
    rpt_scheduled: 'sales',
    rpt_export_history: 'sales',
    rpt_settings: 'sales',
  };
  return map[sec] || 'dashboard';
}

export function RetailerReportsModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const tr = (en: string, hi: string) => (isHindi ? hi : en);

  const [preset, setPreset] = useState('last_30_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [dailyDate, setDailyDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [monthlyYear, setMonthlyYear] = useState(() => new Date().getFullYear());
  const [monthlyMonth, setMonthlyMonth] = useState(() => new Date().getMonth() + 1);
  const [search, setSearch] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [sortBy, setSortBy] = useState('revenue');
  const [invView, setInvView] = useState('all');
  const [creditLedgerType, setCreditLedgerType] = useState('all');
  const [ageingBucket, setAgeingBucket] = useState('all');
  const [page, setPage] = useState(1);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);

  // Custom report state
  const [customCategory, setCustomCategory] = useState('product_sales');
  const [customFields, setCustomFields] = useState<string[]>([]);
  const [customGroupBy, setCustomGroupBy] = useState('none');
  const [customTemplateName, setCustomTemplateName] = useState('');
  const [customResult, setCustomResult] = useState<Record<string, unknown> | null>(null);

  // Scheduled report state
  const [schedName, setSchedName] = useState('');
  const [schedReportKey, setSchedReportKey] = useState('daily_sales');
  const [schedFormat, setSchedFormat] = useState<'csv' | 'xlsx' | 'pdf'>('xlsx');
  const [schedCadence, setSchedCadence] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [schedEmail, setSchedEmail] = useState('');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown>>({});

  useEffect(() => {
    setPage(1);
    setStatusFilter('all');
  }, [activeSection]);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({
        predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-rpt-'),
      });
    };
    window.addEventListener('rh:retailer-reports-event', handler);
    return () => window.removeEventListener('rh:retailer-reports-event', handler);
  }, [qc]);

  const commonParams = {
    preset,
    ...(preset === 'custom' && startDate ? { startDate } : {}),
    ...(preset === 'custom' && endDate ? { endDate } : {}),
  };

  const dashQuery = useQuery({
    queryKey: ['retailer-rpt-dashboard', preset, startDate, endDate],
    queryFn: async () => (await api.get('/retailer/reports/dashboard', { params: commonParams })).data.data,
    enabled: activeSection === 'rpt_dashboard',
  });

  const dailyQuery = useQuery({
    queryKey: ['retailer-rpt-daily', dailyDate, paymentMethod, statusFilter],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/daily-sales', {
          params: { date: dailyDate, paymentMethod, orderStatus: statusFilter },
        })
      ).data.data,
    enabled: activeSection === 'rpt_daily_sales',
  });

  const monthlyQuery = useQuery({
    queryKey: ['retailer-rpt-monthly', monthlyYear, monthlyMonth, paymentMethod],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/monthly-sales', {
          params: { year: monthlyYear, month: monthlyMonth, paymentMethod },
        })
      ).data.data,
    enabled: activeSection === 'rpt_monthly_sales',
  });

  const productQuery = useQuery({
    queryKey: ['retailer-rpt-products', preset, startDate, endDate, search, sortBy, page],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/product-sales', {
          params: { ...commonParams, search, sortBy, page, limit: 20 },
        })
      ).data.data,
    enabled: activeSection === 'rpt_product_sales',
  });

  const customerQuery = useQuery({
    queryKey: ['retailer-rpt-customers', preset, startDate, endDate, statusFilter, search, page],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/customer-sales', {
          params: { ...commonParams, segment: statusFilter, search, page, limit: 20 },
        })
      ).data.data,
    enabled: activeSection === 'rpt_customer_sales',
  });

  const inventoryQuery = useQuery({
    queryKey: ['retailer-rpt-inventory', invView, search, page],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/inventory', {
          params: { view: invView, search, page, limit: 20 },
        })
      ).data.data,
    enabled: activeSection === 'rpt_inventory',
  });

  const b2bQuery = useQuery({
    queryKey: ['retailer-rpt-b2b', preset, startDate, endDate, statusFilter, search, page],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/b2b-purchases', {
          params: { ...commonParams, status: statusFilter, search, page, limit: 20 },
        })
      ).data.data,
    enabled: activeSection === 'rpt_b2b_purchases',
  });

  const b2cQuery = useQuery({
    queryKey: ['retailer-rpt-b2c', preset, startDate, endDate, statusFilter, paymentMethod, search, page],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/b2c-orders', {
          params: {
            ...commonParams,
            status: statusFilter,
            paymentMode: paymentMethod,
            search,
            page,
            limit: 20,
          },
        })
      ).data.data,
    enabled: activeSection === 'rpt_b2c_orders',
  });

  const creditOutQuery = useQuery({
    queryKey: ['retailer-rpt-credit-out', creditLedgerType, ageingBucket, search],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/credit-outstanding', {
          params: { ledgerType: creditLedgerType, ageingBucket, search },
        })
      ).data.data,
    enabled: activeSection === 'rpt_credit_outstanding',
  });

  const creditCollQuery = useQuery({
    queryKey: ['retailer-rpt-credit-coll', preset, startDate, endDate, statusFilter],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/credit-collection', {
          params: { ...commonParams, status: statusFilter },
        })
      ).data.data,
    enabled: activeSection === 'rpt_credit_collection',
  });

  const commissionQuery = useQuery({
    queryKey: ['retailer-rpt-commission', preset, startDate, endDate],
    queryFn: async () =>
      (await api.get('/retailer/reports/commission', { params: commonParams })).data.data,
    enabled: activeSection === 'rpt_commission',
  });

  const payoutQuery = useQuery({
    queryKey: ['retailer-rpt-payout', preset, startDate, endDate, statusFilter],
    queryFn: async () =>
      (
        await api.get('/retailer/reports/payout', {
          params: { ...commonParams, status: statusFilter },
        })
      ).data.data,
    enabled: activeSection === 'rpt_payout',
  });

  const pnlQuery = useQuery({
    queryKey: ['retailer-rpt-pnl', preset, startDate, endDate],
    queryFn: async () =>
      (await api.get('/retailer/reports/profit-loss', { params: commonParams })).data.data,
    enabled: activeSection === 'rpt_profit_loss',
  });

  const templatesQuery = useQuery({
    queryKey: ['retailer-rpt-templates'],
    queryFn: async () => (await api.get('/retailer/reports/custom/templates')).data.data,
    enabled: activeSection === 'rpt_custom',
  });

  const schedulesQuery = useQuery({
    queryKey: ['retailer-rpt-schedules'],
    queryFn: async () => (await api.get('/retailer/reports/scheduled')).data.data,
    enabled: activeSection === 'rpt_scheduled',
  });

  const exportsQuery = useQuery({
    queryKey: ['retailer-rpt-exports'],
    queryFn: async () => (await api.get('/retailer/reports/exports')).data.data,
    enabled: activeSection === 'rpt_export_history',
  });

  const settingsQuery = useQuery({
    queryKey: ['retailer-rpt-settings'],
    queryFn: async () => (await api.get('/retailer/reports/settings')).data.data,
    enabled: activeSection === 'rpt_settings',
  });

  useEffect(() => {
    if (settingsQuery.data?.settings) {
      setSettingsDraft(settingsQuery.data.settings);
    }
  }, [settingsQuery.data]);

  const handleExport = async (format: 'csv' | 'xlsx' | 'pdf') => {
    try {
      setExportingFormat(format);
      const reportKey = activeSection === 'rpt_custom' ? customCategory : mapSectionToReportKey(activeSection);
      const filters: Record<string, unknown> = {
        ...commonParams,
        date: dailyDate,
        year: monthlyYear,
        month: monthlyMonth,
        paymentMethod,
        paymentMode: paymentMethod,
        status: statusFilter,
        orderStatus: statusFilter,
        segment: statusFilter,
        view: invView,
        ledgerType: creditLedgerType,
        ageingBucket,
        search,
      };
      const response = await api.post(
        '/retailer/reports/export',
        {
          reportKey,
          format,
          language: isHindi ? 'hi' : 'en',
          filters,
          selectedFields: activeSection === 'rpt_custom' && customFields.length ? customFields : undefined,
        },
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `${reportKey}_${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      qc.invalidateQueries({ queryKey: ['retailer-rpt-exports'] });
      onNotifySuccess(tr(`${format.toUpperCase()} report downloaded`, `${format.toUpperCase()} रिपोर्ट डाउनलोड हो गई`));
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setExportingFormat(null);
    }
  };

  const handleDownloadSavedExport = async (exportId: string, fileName: string) => {
    try {
      const response = await api.get(`/retailer/reports/exports/${exportId}/download`, { responseType: 'blob' });
      const url = window.URL.createObjectURL(new Blob([response.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const showExportControls = !['rpt_scheduled', 'rpt_export_history', 'rpt_settings'].includes(activeSection);
  const showPresetBar = [
    'rpt_dashboard',
    'rpt_product_sales',
    'rpt_customer_sales',
    'rpt_b2b_purchases',
    'rpt_b2c_orders',
    'rpt_credit_collection',
    'rpt_commission',
    'rpt_payout',
    'rpt_profit_loss',
  ].includes(activeSection);

  return (
    <div className="space-y-5">
      {/* Enterprise Hero Header & Unified Export Actions */}
      <div className="space-y-0">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2A6B] via-[#1D4ED8] to-[#0284C7] p-5 sm:p-6 text-white shadow-xl">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-300/15 blur-2xl" />

          <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-xs">
                  <BarChart3 className="w-3.5 h-3.5" />
                  {tr('MODULE 15 • ANALYTICS', 'मॉड्यूल 15 • रिपोर्ट और विश्लेषण')}
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-100">
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                  {tr('Real-Time MongoDB Ledger', 'रियल-टाइम डेटाबेस रिपोर्ट')}
                </span>
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-2">
                {tr('Retailer Reports & Business Intelligence', 'रिटेलर रिपोर्ट और बिजनेस एनालिटिक्स')}
              </h2>
              <p className="text-xs sm:text-sm text-sky-100/85 mt-1">
                {tr(
                  'Live B2C Store Sales, B2B Wholesale Purchases, Khata Recovery, Inventory Valuation & GST Insights',
                  'लाइव B2C स्टोर बिक्री, B2B थोक खरीद, उधार वसूली, इन्वेंटरी मूल्य और GST विश्लेषण'
                )}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {showExportControls && (
                <>
                  <button
                    type="button"
                    disabled={Boolean(exportingFormat)}
                    onClick={() => handleExport('csv')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer disabled:opacity-50"
                  >
                    <Download className="w-3.5 h-3.5" />
                    {exportingFormat === 'csv' ? '...' : 'CSV'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(exportingFormat)}
                    onClick={() => handleExport('xlsx')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500/90 hover:bg-emerald-400 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-all cursor-pointer disabled:opacity-50"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    {exportingFormat === 'xlsx' ? '...' : 'Excel'}
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(exportingFormat)}
                    onClick={() => handleExport('pdf')}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-blue-900 shadow-sm transition-all cursor-pointer disabled:opacity-50"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    {exportingFormat === 'pdf' ? '...' : 'PDF'}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() =>
                  qc.invalidateQueries({
                    predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-rpt-'),
                  })
                }
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {tr('Refresh', 'रीफ्रेश')}
              </button>
            </div>
          </div>
        </div>

        {/* Attached Floating Light Preset Filter Dock */}
        {showPresetBar && (
          <Card className="-mt-3 mx-1 sm:mx-2 p-3 sm:p-4 bg-white/95 backdrop-blur-md border-sky-100/90 shadow-lg relative z-10">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold uppercase tracking-wider text-slate-500 mr-1.5">
                <Calendar className="w-3.5 h-3.5 text-blue-600" />
                {tr('Window', 'अवधि')}
              </span>
              {DATE_PRESETS.map((p) => {
                const active = preset === p.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setPreset(p.id);
                      setPage(1);
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      active
                        ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-sm'
                        : 'bg-slate-100/90 text-slate-600 hover:bg-sky-50 hover:text-blue-700'
                    }`}
                  >
                    {tr(p.en, p.hi)}
                  </button>
                );
              })}
              {preset === 'custom' && (
                <div className="flex flex-wrap items-center gap-2 ml-auto pt-1 sm:pt-0">
                  <input
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                  <span className="text-xs font-semibold text-slate-400">{tr('to', 'से')}</span>
                  <input
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-900 text-xs font-semibold focus:outline-none focus:ring-2 focus:ring-blue-500/30"
                  />
                </div>
              )}
            </div>
          </Card>
        )}
      </div>

      {/* 1. REPORTS DASHBOARD (19 KPIs + 11 Charts) */}
      {activeSection === 'rpt_dashboard' && dashQuery.data && (
        <div className="space-y-6">
          {(() => {
            const c = dashQuery.data.summaryCards;
            const kpis = [
              { label: tr('1. Total Sales Revenue', '1. कुल बिक्री राजस्व'), val: formatINR(c.totalSalesRevenuePaise), sub: tr('B2C Online + POS', 'ऑनलाइन + POS'), go: 'rpt_daily_sales' as ReportsSubTab, bar: 'from-blue-600 to-sky-400', iconBg: 'bg-blue-50 text-blue-600', Icon: IndianRupee },
              { label: tr('2. Net Sales Revenue', '2. शुद्ध बिक्री राजस्व'), val: formatINR(c.netSalesRevenuePaise), sub: tr('After Refunds', 'रिफंड के बाद'), go: 'rpt_monthly_sales' as ReportsSubTab, bar: 'from-emerald-600 to-teal-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: TrendingUp },
              { label: tr('3. Today Sales', '3. आज की बिक्री'), val: formatINR(c.todaySalesPaise), sub: tr('Current Day IST', 'आज का दिन'), go: 'rpt_daily_sales' as ReportsSubTab, bar: 'from-sky-600 to-cyan-400', iconBg: 'bg-sky-50 text-sky-600', Icon: TrendingUp },
              { label: tr('4. Monthly Sales', '4. मासिक बिक्री'), val: formatINR(c.monthlySalesPaise), sub: tr('Current Month', 'चालू माह'), go: 'rpt_monthly_sales' as ReportsSubTab, bar: 'from-indigo-600 to-blue-400', iconBg: 'bg-indigo-50 text-indigo-600', Icon: Calendar },
              { label: tr('5. Total B2C Orders', '5. कुल B2C ऑर्डर'), val: String(c.totalB2cOrders), sub: tr('Online + POS', 'कुल ऑर्डर'), go: 'rpt_b2c_orders' as ReportsSubTab, bar: 'from-blue-600 to-indigo-400', iconBg: 'bg-blue-50 text-blue-600', Icon: ShoppingBag },
              { label: tr('6. Completed Orders', '6. पूर्ण ऑर्डर'), val: String(c.completedB2cOrders), sub: tr('Delivered / Walk-in', 'डिलीवर हुए'), go: 'rpt_b2c_orders' as ReportsSubTab, bar: 'from-emerald-600 to-green-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: ShoppingBag },
              { label: tr('7. Cancelled Orders', '7. रद्द ऑर्डर'), val: String(c.cancelledB2cOrders), sub: tr('Excluded from sales', 'बिक्री से बाहर'), go: 'rpt_b2c_orders' as ReportsSubTab, bar: 'from-rose-500 to-orange-400', iconBg: 'bg-rose-50 text-rose-600', Icon: AlertTriangle },
              { label: tr('8. Average Order Value', '8. औसत ऑर्डर मूल्य'), val: formatINR(c.averageOrderValuePaise), sub: tr('Per Eligible Order', 'प्रति ऑर्डर'), go: 'rpt_b2c_orders' as ReportsSubTab, bar: 'from-violet-600 to-purple-400', iconBg: 'bg-violet-50 text-violet-600', Icon: IndianRupee },
              { label: tr('9. B2B Purchases (Stock)', '9. B2B थोक खरीद'), val: formatINR(c.totalB2bPurchasesPaise), sub: tr('Not counted in revenue', 'राजस्व से अलग'), go: 'rpt_b2b_purchases' as ReportsSubTab, bar: 'from-purple-600 to-indigo-400', iconBg: 'bg-purple-50 text-purple-600', Icon: Package },
              { label: tr('10. Products Sold Qty', '10. बिके उत्पाद मात्रा'), val: String(c.totalProductsSoldQty), sub: tr('Net units sold', 'शुद्ध इकाइयां'), go: 'rpt_product_sales' as ReportsSubTab, bar: 'from-cyan-600 to-sky-400', iconBg: 'bg-cyan-50 text-cyan-600', Icon: Package },
              { label: tr('11. Inventory Stock Value', '11. स्टॉक लागत मूल्य'), val: formatINR(c.inventoryStockValuePaise), sub: c.inventoryValuationComplete ? tr('Verified cost basis', 'सत्यापित लागत') : tr(`Partial (${c.missingCostSkus} cost missing)`, `आंशिक (${c.missingCostSkus} लागत शेष)`), go: 'rpt_inventory' as ReportsSubTab, bar: 'from-amber-500 to-yellow-400', iconBg: 'bg-amber-50 text-amber-600', Icon: Package },
              { label: tr('12. Low / Out-of-Stock SKUs', '12. कम / स्टॉक आउट'), val: String(c.lowStockOutOfStockCount), sub: `${c.lowStockCount} Low • ${c.outOfStockCount} Out`, go: 'rpt_inventory' as ReportsSubTab, bar: c.lowStockOutOfStockCount > 0 ? 'from-rose-600 to-amber-400' : 'from-emerald-600 to-teal-400', iconBg: c.lowStockOutOfStockCount > 0 ? 'bg-rose-50 text-rose-600' : 'bg-emerald-50 text-emerald-600', Icon: AlertTriangle },
              { label: tr('13. Customer Khata Receivable', '13. ग्राहक बकाया (उधार)'), val: formatINR(c.customerCreditOutstandingPaise), sub: tr('Collectible balance', 'लेने योग्य राशि'), go: 'rpt_credit_outstanding' as ReportsSubTab, bar: 'from-amber-600 to-orange-400', iconBg: 'bg-amber-50 text-amber-600', Icon: Wallet },
              { label: tr('14. Wholesaler Credit Payable', '14. होलसेलर देय उधार'), val: formatINR(c.wholesalerCreditPayablePaise), sub: tr('B2B payable', 'देय राशि'), go: 'rpt_credit_outstanding' as ReportsSubTab, bar: 'from-orange-600 to-amber-400', iconBg: 'bg-orange-50 text-orange-600', Icon: Wallet },
              { label: tr('15. Verified Credit Collected', '15. सत्यापित उधार वसूली'), val: formatINR(c.creditCollectedPaise), sub: tr('Verified only', 'केवल सत्यापित'), go: 'rpt_credit_collection' as ReportsSubTab, bar: 'from-emerald-600 to-teal-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: IndianRupee },
              { label: tr('16. Net Platform Commission', '16. शुद्ध प्लेटफॉर्म कमीशन'), val: formatINR(c.platformCommissionPaise), sub: tr('Reconciled Finance', 'फाइनेंस से मिलान'), go: 'rpt_commission' as ReportsSubTab, bar: 'from-slate-600 to-slate-400', iconBg: 'bg-slate-100 text-slate-700', Icon: IndianRupee },
              { label: tr('17. Payouts Received', '17. प्राप्त पेआउट'), val: formatINR(c.payoutsReceivedPaise), sub: tr('Settled to bank', 'बैंक में जमा'), go: 'rpt_payout' as ReportsSubTab, bar: 'from-emerald-600 to-green-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: Wallet },
              { label: tr('18. Pending Payouts', '18. लंबित पेआउट'), val: formatINR(c.pendingPayoutsPaise), sub: tr('In settlement queue', 'प्रक्रियाधीन'), go: 'rpt_payout' as ReportsSubTab, bar: 'from-amber-500 to-orange-400', iconBg: 'bg-amber-50 text-amber-600', Icon: Wallet },
              { label: tr('19. Estimated Gross Profit', '19. अनुमानित सकल लाभ'), val: formatINR(c.estimatedGrossProfitPaise), sub: c.profitDataComplete ? tr('Full cost coverage', 'पूर्ण लागत डेटा') : tr('Cost data incomplete', 'लागत डेटा अधूरा'), go: 'rpt_profit_loss' as ReportsSubTab, bar: 'from-blue-700 to-emerald-400', iconBg: 'bg-blue-50 text-blue-700', Icon: TrendingUp },
            ];
            return (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <span className="h-4 w-1 rounded-full bg-gradient-to-b from-blue-600 to-sky-400" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      {tr('Business Performance KPIs', 'व्यापार प्रदर्शन सूचकांक')}
                    </h3>
                  </div>
                  <Badge tone="blue">{tr('19 Live Metrics', '19 लाइव आंकड़े')}</Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3">
                  {kpis.map((k) => {
                    const Icon = k.Icon;
                    return (
                      <button
                        key={k.label}
                        type="button"
                        onClick={() => onNavigateSection(k.go)}
                        className="group relative overflow-hidden text-left p-4 rounded-2xl bg-gradient-to-br from-white via-white to-sky-50/35 border border-sky-100/90 shadow-card hover:shadow-hover hover:-translate-y-0.5 hover:border-blue-300/80 transition-all duration-200 cursor-pointer"
                      >
                        <div className={`h-[3px] w-full bg-gradient-to-r ${k.bar} rounded-full mb-3 opacity-85 group-hover:opacity-100 transition-opacity`} />
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide leading-tight line-clamp-2">
                            {k.label}
                          </span>
                          <span className={`shrink-0 inline-flex items-center justify-center w-7 h-7 rounded-xl ${k.iconBg}`}>
                            <Icon className="w-3.5 h-3.5" />
                          </span>
                        </div>
                        <p className="text-xl font-black text-slate-900 tabular-nums mt-2 tracking-tight">{k.val}</p>
                        <div className="flex items-center justify-between gap-1 mt-1.5">
                          <span className="text-[11px] font-medium text-slate-500 truncate">{k.sub}</span>
                          <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-600 transition-colors shrink-0" />
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })()}

          {/* 11 Analytical Charts */}
          {(() => {
            const ch = dashQuery.data.charts;
            const rs = (v: number) => Math.round(Number(v || 0) / 100);
            const noData = tr('No recorded transactions in selected period', 'चयनित अवधि में कोई लेन-देन नहीं');
            const dailyData = (ch.dailySalesTrend || []).map((x: Record<string, unknown>) => ({ ...x, online: rs(Number(x.onlinePaise)), pos: rs(Number(x.posPaise)), total: rs(Number(x.totalPaise)) }));
            const monthlyCompData = (ch.monthlyRevenueComparison || []).map((x: Record<string, unknown>) => ({ ...x, curr: rs(Number(x.currentYearPaise)), prev: rs(Number(x.previousYearPaise)) }));
            const topProdData = (ch.topSellingProducts || []).map((x: Record<string, unknown>) => ({ ...x, rev: rs(Number(x.netSalesPaise)) }));
            const catPieData = (ch.categoryWiseSales || []).map((x: Record<string, unknown>) => ({ ...x, value: rs(Number(x.salesPaise)) })).filter((x: { value: number }) => x.value > 0);
            const b2bVsB2cData = (ch.b2bPurchasesVsB2cSales || []).map((x: Record<string, unknown>) => ({ ...x, b2c: rs(Number(x.b2cSalesPaise)), b2b: rs(Number(x.b2bPurchasesPaise)) }));
            const payDistData = (ch.paymentMethodDistribution || []).map((x: Record<string, unknown>) => ({ ...x, value: rs(Number(x.amountPaise)) })).filter((x: { value: number }) => x.value > 0);
            const orderStatData = ch.orderStatusDistribution || [];
            const creditTrendData = (ch.customerCreditVsCollection || []).map((x: Record<string, unknown>) => ({ ...x, issued: rs(Number(x.creditIssuedPaise)), collected: rs(Number(x.collectedPaise)) }));
            const wsCreditData = (ch.wholesalerCreditUtilization || []).map((x: Record<string, unknown>) => ({ ...x, used: rs(Number(x.usedPaise)), avail: rs(Number(x.availablePaise)) }));
            const invHealthData = ch.inventoryHealthBreakdown || [];
            const profitTrendData = (ch.profitVsExpensesTrend || []).map((x: Record<string, unknown>) => ({ ...x, rev: rs(Number(x.revenuePaise)), cogs: rs(Number(x.cogsPaise)), profit: rs(Number(x.grossProfitPaise)) }));

            return (
              <div className="space-y-3">
                <div className="flex items-center justify-between px-0.5">
                  <div className="flex items-center gap-2">
                    <span className="h-4 w-1 rounded-full bg-gradient-to-b from-indigo-600 to-cyan-400" />
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">
                      {tr('Analytical Charts & Visual Intelligence', 'विश्लेषणात्मक चार्ट व ग्राफ़')}
                    </h3>
                  </div>
                  <Badge tone="slate">{tr('11 Real-Time Charts', '11 लाइव चार्ट')}</Badge>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('1. Daily Sales Trend (Online vs POS ₹)', '1. दैनिक बिक्री ट्रेंड (ऑनलाइन बनाम POS ₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">₹ INR</span>
                    </div>
                    <div className="h-56">
                      {dailyData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={dailyData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Line type="monotone" dataKey="total" name={tr('Total ₹', 'कुल ₹')} stroke="#2563eb" strokeWidth={2.5} dot={{ r: 2.5 }} />
                            <Line type="monotone" dataKey="online" name="Online ₹" stroke="#16a34a" strokeWidth={2} dot={{ r: 2 }} />
                            <Line type="monotone" dataKey="pos" name="POS ₹" stroke="#d97706" strokeWidth={2} dot={{ r: 2 }} />
                          </LineChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('2. Monthly Revenue Comparison (Current vs Prev Year ₹)', '2. मासिक राजस्व तुलना (चालू बनाम पिछला वर्ष ₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">YoY</span>
                    </div>
                    <div className="h-56">
                      {monthlyCompData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={monthlyCompData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="monthLabel" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar dataKey="curr" name={tr('This Year ₹', 'इस वर्ष ₹')} fill="#2563eb" radius={[6, 6, 0, 0]} />
                            <Bar dataKey="prev" name={tr('Last Year ₹', 'पिछले वर्ष ₹')} fill="#cbd5e1" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('3. Top Selling Products (₹)', '3. सर्वाधिक बिकने वाले उत्पाद (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">SKUs</span>
                    </div>
                    <div className="h-56">
                      {topProdData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={topProdData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="name" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Bar dataKey="rev" name={tr('Net Sales ₹', 'शुद्ध बिक्री ₹')} fill="#16a34a" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('4. Category-Wise Sales (₹)', '4. श्रेणी-वार बिक्री (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700">Mix</span>
                    </div>
                    <div className="h-56">
                      {catPieData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={catPieData} dataKey="value" nameKey="category" innerRadius={42} outerRadius={76} paddingAngle={2} label>
                              {catPieData.map((_: unknown, idx: number) => (
                                <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                          </PieChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('5. B2B Purchases vs B2C Sales (₹)', '5. B2B खरीद बनाम B2C बिक्री (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700">B2B vs B2C</span>
                    </div>
                    <div className="h-56">
                      {b2bVsB2cData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={b2bVsB2cData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="period" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar dataKey="b2c" name={tr('B2C Sales ₹', 'B2C बिक्री ₹')} fill="#2563eb" radius={[6, 6, 0, 0]} />
                            <Bar dataKey="b2b" name={tr('B2B Purchases ₹', 'B2B खरीद ₹')} fill="#7c3aed" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('6. Payment Method Distribution (₹)', '6. भुगतान माध्यम वितरण (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">Tender</span>
                    </div>
                    <div className="h-56">
                      {payDistData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <PieChart>
                            <Pie data={payDistData} dataKey="value" nameKey="method" innerRadius={42} outerRadius={76} paddingAngle={2} label>
                              {payDistData.map((_: unknown, idx: number) => (
                                <Cell key={idx} fill={PIE_COLORS[idx % PIE_COLORS.length]} />
                              ))}
                            </Pie>
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                          </PieChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('7. Order Status Distribution', '7. ऑर्डर स्थिति वितरण')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-cyan-50 text-cyan-700">Fulfillment</span>
                    </div>
                    <div className="h-56">
                      {orderStatData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={orderStatData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="status" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Bar dataKey="count" name={tr('Orders', 'ऑर्डर')} fill="#0891b2" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('8. Customer Credit Issued vs Collected (₹)', '8. ग्राहक उधार बनाम वसूली (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-50 text-rose-700">Khata</span>
                    </div>
                    <div className="h-56">
                      {creditTrendData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={creditTrendData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="period" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Line type="monotone" dataKey="issued" name={tr('Issued ₹', 'जारी उधार ₹')} stroke="#dc2626" strokeWidth={2} dot={{ r: 2.5 }} />
                            <Line type="monotone" dataKey="collected" name={tr('Verified Collected ₹', 'वसूली ₹')} stroke="#16a34a" strokeWidth={2} dot={{ r: 2.5 }} />
                          </LineChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('9. Wholesaler Credit Utilization (₹)', '9. होलसेलर उधार उपयोग (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">B2B Credit</span>
                    </div>
                    <div className="h-56">
                      {wsCreditData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={wsCreditData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="wholesalerName" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Bar dataKey="used" name={tr('Used ₹', 'उपयोग ₹')} fill="#d97706" radius={[6, 6, 0, 0]} />
                            <Bar dataKey="avail" name={tr('Available ₹', 'उपलब्ध ₹')} fill="#16a34a" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('10. Inventory Health Breakdown', '10. इन्वेंटरी स्थिति विश्लेषण')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700">Stock</span>
                    </div>
                    <div className="h-56">
                      {invHealthData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={invHealthData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="label" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Bar dataKey="count" name={tr('SKU Count', 'SKU संख्या')} fill="#4f46e5" radius={[6, 6, 0, 0]} />
                          </BarChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>

                  <Card className="p-4 sm:p-5 lg:col-span-2">
                    <div className="flex items-center justify-between mb-3">
                      <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700">
                        {tr('11. Revenue vs Verified COGS & Commission Trend (₹)', '11. राजस्व बनाम सत्यापित लागत और कमीशन (₹)')}
                      </h4>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">Margin Trend</span>
                    </div>
                    <div className="h-60">
                      {profitTrendData.length === 0 ? <ChartEmptyState label={noData} /> : (
                        <ResponsiveContainer width="100%" height="100%">
                          <LineChart data={profitTrendData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                            <XAxis dataKey="period" tick={{ fontSize: 10, fill: '#64748b' }} />
                            <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                            <Tooltip contentStyle={CHART_TOOLTIP_STYLE} />
                            <Legend wrapperStyle={{ fontSize: '11px' }} />
                            <Line type="monotone" dataKey="rev" name={tr('Revenue ₹', 'राजस्व ₹')} stroke="#2563eb" strokeWidth={2.5} dot={{ r: 2.5 }} />
                            <Line type="monotone" dataKey="cogs" name={tr('Verified COGS ₹', 'लागत ₹')} stroke="#d97706" strokeWidth={2} dot={{ r: 2 }} />
                            <Line type="monotone" dataKey="profit" name={tr('Est. Gross Profit ₹', 'अनुमानित लाभ ₹')} stroke="#16a34a" strokeWidth={2.5} dot={{ r: 2.5 }} />
                          </LineChart>
                        </ResponsiveContainer>
                      )}
                    </div>
                  </Card>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* 2. DAILY SALES REPORT */}
      {activeSection === 'rpt_daily_sales' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-xs font-semibold text-slate-600">{tr('Business Date (IST):', 'तिथि:')}</label>
            <input type="date" value={dailyDate} onChange={(e) => setDailyDate(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs" />
            <select value={paymentMethod} onChange={(e) => setPaymentMethod(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Payment Modes', 'सभी भुगतान')}</option>
              <option value="cash">Cash</option>
              <option value="upi">UPI</option>
              <option value="online">Online / Gateway</option>
              <option value="shopkeeper_credit">Customer Khata</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Statuses', 'सभी स्थितियां')}</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          {dailyQuery.data && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Gross Sales', 'सकल बिक्री')}</p><p className="text-base font-black">{formatINR(dailyQuery.data.summary.grossSalesPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Net Sales', 'शुद्ध बिक्री')}</p><p className="text-base font-black">{formatINR(dailyQuery.data.summary.netSalesPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Orders / POS', 'ऑर्डर संख्या')}</p><p className="text-base font-black">{dailyQuery.data.summary.orderCount}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('AOV', 'औसत बिल')}</p><p className="text-base font-black">{formatINR(dailyQuery.data.summary.averageOrderValuePaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('vs Previous Day', 'कल से तुलना')}</p><p className="text-base font-black">{dailyQuery.data.summary.vsPreviousDayPct}%</p></div>
              </div>
              <div className="h-48">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(dailyQuery.data.hourlyBreakdown || []).map((h: Record<string, unknown>) => ({ ...h, rs: Math.round(Number(h.salesPaise || 0) / 100) }))}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="rs" name={tr('Hourly Sales ₹', 'प्रति घंटा बिक्री ₹')} fill="#2563eb" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-slate-500">
                      <th className="py-2 pr-3">{tr('Reference', 'रेफरेंस')}</th>
                      <th className="py-2 pr-3">{tr('Channel', 'माध्यम')}</th>
                      <th className="py-2 pr-3">{tr('Customer', 'ग्राहक')}</th>
                      <th className="py-2 pr-3">{tr('Payment', 'भुगतान')}</th>
                      <th className="py-2 pr-3">{tr('Status', 'स्थिति')}</th>
                      <th className="py-2 text-right">{tr('Total', 'कुल')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(dailyQuery.data.transactions || []).map((t: Record<string, unknown>) => (
                      <tr key={String(t.id)} className="border-b">
                        <td className="py-2 pr-3 font-semibold">{String(t.reference)}</td>
                        <td className="py-2 pr-3">{String(t.channel)}</td>
                        <td className="py-2 pr-3">{String(t.customerName)} ({String(t.customerMobile)})</td>
                        <td className="py-2 pr-3">{String(t.paymentMode)}</td>
                        <td className="py-2 pr-3"><StatusPill status={String(t.status)} /></td>
                        <td className="py-2 text-right font-bold">{formatINR(Number(t.totalPaise))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {/* 3. MONTHLY SALES REPORT */}
      {activeSection === 'rpt_monthly_sales' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input type="number" value={monthlyYear} onChange={(e) => setMonthlyYear(Number(e.target.value))} className="border rounded-lg px-2.5 py-1.5 text-xs w-24" />
            <select value={monthlyMonth} onChange={(e) => setMonthlyMonth(Number(e.target.value))} className="border rounded-lg px-2.5 py-1.5 text-xs">
              {Array.from({ length: 12 }, (_, idx) => (
                <option key={idx + 1} value={idx + 1}>{`Month ${idx + 1}`}</option>
              ))}
            </select>
            <Badge tone="blue">{tr('B2B wholesale purchases strictly separated from sales revenue', 'B2B खरीद को बिक्री राजस्व से अलग रखा गया है')}</Badge>
          </div>
          {monthlyQuery.data && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Month Gross', 'मासिक सकल बिक्री')}</p><p className="text-base font-black">{formatINR(monthlyQuery.data.summary.grossSalesPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Month Net', 'मासिक शुद्ध बिक्री')}</p><p className="text-base font-black">{formatINR(monthlyQuery.data.summary.netSalesPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('MoM Growth %', 'माह-दर-माह वृद्धि')}</p><p className="text-base font-black">{monthlyQuery.data.summary.momGrowthPct}%</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('Best Month', 'सर्वश्रेष्ठ माह')}</p><p className="text-base font-black">{monthlyQuery.data.summary.bestMonth?.label || '—'}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-[11px] text-slate-500">{tr('B2B Excluded', 'B2B अलग रखी राशि')}</p><p className="text-base font-black">{formatINR(monthlyQuery.data.summary.b2bPurchasesExcludedPaise)}</p></div>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={(monthlyQuery.data.dailyBreakdown || []).map((d: Record<string, unknown>) => ({ ...d, rs: Math.round(Number(d.grossSalesPaise || 0) / 100) }))}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="rs" name={tr('Daily Revenue ₹', 'दैनिक बिक्री ₹')} fill="#16a34a" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </>
          )}
        </Card>
      )}

      {/* 4. PRODUCT SALES REPORT */}
      {activeSection === 'rpt_product_sales' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={tr('Search SKU / product...', 'उत्पाद या SKU खोजें...')} className="w-full pl-8 pr-3 py-1.5 border rounded-lg text-xs" />
            </div>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="revenue">{tr('Highest Revenue', 'सर्वाधिक राजस्व')}</option>
              <option value="units_sold">{tr('Highest Units Sold', 'सर्वाधिक मात्रा')}</option>
              <option value="highest_returned">{tr('Highest Returned', 'सर्वाधिक रिटर्न')}</option>
              <option value="profit_margin">{tr('Highest Margin %', 'सर्वाधिक मार्जिन %')}</option>
            </select>
          </div>
          {productQuery.data && (
            <>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-emerald-50 rounded-lg"><p className="text-slate-500">{tr('Best Selling', 'शीर्ष उत्पाद')}</p><p className="font-bold mt-0.5">{productQuery.data.highlights.bestSelling?.name || '—'}</p></div>
                <div className="p-3 bg-amber-50 rounded-lg"><p className="text-slate-500">{tr('Zero-Sales SKUs', 'बिना बिक्री वाले SKU')}</p><p className="font-bold mt-0.5">{productQuery.data.highlights.noSalesCount}</p></div>
                <div className="p-3 bg-rose-50 rounded-lg"><p className="text-slate-500">{tr('Declining SKUs', 'गिरती बिक्री वाले')}</p><p className="font-bold mt-0.5">{productQuery.data.highlights.decliningCount}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Most Returned', 'अधिकतम रिटर्न')}</p><p className="font-bold mt-0.5">{productQuery.data.highlights.mostReturned?.name || '—'}</p></div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-slate-500">
                      <th className="py-2 pr-3">{tr('Product', 'उत्पाद')}</th>
                      <th className="py-2 pr-3">SKU</th>
                      <th className="py-2 pr-3">{tr('Net Units', 'शुद्ध मात्रा')}</th>
                      <th className="py-2 pr-3">{tr('Returned', 'रिटर्न')}</th>
                      <th className="py-2 pr-3">{tr('Hist. Unit Price', 'ऐतिहासिक दर')}</th>
                      <th className="py-2 pr-3">{tr('Net Sales', 'शुद्ध बिक्री')}</th>
                      <th className="py-2 text-right">{tr('Margin %', 'मार्जिन %')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(productQuery.data.rows || []).map((r: Record<string, unknown>) => (
                      <tr key={String(r.productId)} className="border-b">
                        <td className="py-2 pr-3 font-semibold">{String(r.name)}</td>
                        <td className="py-2 pr-3 text-slate-500">{String(r.sku)}</td>
                        <td className="py-2 pr-3">{String(r.netUnitsSold)}</td>
                        <td className="py-2 pr-3">{String(r.returnedQty)}</td>
                        <td className="py-2 pr-3">{formatINR(Number(r.avgHistoricalUnitPricePaise))}</td>
                        <td className="py-2 pr-3 font-bold">{formatINR(Number(r.netSalesPaise))}</td>
                        <td className="py-2 text-right">{r.marginPct === null ? tr('Cost Missing', 'लागत अनुपलब्ध') : `${r.marginPct}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {/* 5. CUSTOMER SALES REPORT */}
      {activeSection === 'rpt_customer_sales' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={tr('Search customer...', 'ग्राहक खोजें...')} className="border rounded-lg px-3 py-1.5 text-xs flex-1 min-w-[200px]" />
            <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Segments', 'सभी वर्ग')}</option>
              <option value="high_value">{tr('High Value (≥₹5,000)', 'उच्च मूल्य')}</option>
              <option value="repeat">{tr('Repeat Buyers', 'दोहराने वाले ग्राहक')}</option>
              <option value="new">{tr('New Customers', 'नए ग्राहक')}</option>
              <option value="dormant">{tr('Dormant (>30d)', 'निष्क्रिय (>30 दिन)')}</option>
            </select>
          </div>
          {customerQuery.data && (
            <>
              {customerQuery.data.summary.piiMasked && (
                <Badge tone="amber">{tr('Customer mobile & email masked per role privacy settings', 'भूमिका गोपनीयता नियम के अनुसार संपर्क छिपाया गया है')}</Badge>
              )}
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b text-left text-slate-500">
                      <th className="py-2 pr-3">{tr('Customer', 'ग्राहक')}</th>
                      <th className="py-2 pr-3">{tr('Contact', 'संपर्क')}</th>
                      <th className="py-2 pr-3">{tr('Segment', 'वर्ग')}</th>
                      <th className="py-2 pr-3">{tr('Window Orders', 'ऑर्डर')}</th>
                      <th className="py-2 pr-3">{tr('Window Spend', 'अवधि खर्च')}</th>
                      <th className="py-2 text-right">{tr('Khata Outstanding', 'उधार बकाया')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(customerQuery.data.rows || []).map((r: Record<string, unknown>) => (
                      <tr key={String(r.customerId)} className="border-b">
                        <td className="py-2 pr-3 font-semibold">{String(r.name)}</td>
                        <td className="py-2 pr-3 text-slate-500">{String(r.mobile)}</td>
                        <td className="py-2 pr-3"><StatusPill status={String(r.segment)} /></td>
                        <td className="py-2 pr-3">{String(r.ordersInWindow)}</td>
                        <td className="py-2 pr-3 font-bold">{formatINR(Number(r.spendInWindowPaise))}</td>
                        <td className="py-2 text-right">{formatINR(Number(r.creditOutstandingPaise))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </Card>
      )}

      {/* 6. INVENTORY REPORT */}
      {activeSection === 'rpt_inventory' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(['all', 'low_stock', 'out_of_stock', 'dead_stock', 'fast_moving', 'ageing', 'movements'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => { setInvView(v); setPage(1); }}
                className={`px-3 py-1 rounded-lg text-xs font-semibold ${invView === v ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
              >
                {v.replace(/_/g, ' ').toUpperCase()}
              </button>
            ))}
          </div>
          {inventoryQuery.data && (
            <>
              {!inventoryQuery.data.summary.valuationComplete && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex items-center gap-2 text-xs text-amber-900">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>
                    {tr(
                      `Cost Valuation Incomplete: ${inventoryQuery.data.summary.missingCostSkus} stocked SKU(s) lack verified purchase/GRN cost data. Verified Cost Value strictly excludes unpriced items (never falls back to selling price).`,
                      `लागत मूल्यांकन अधूरा: ${inventoryQuery.data.summary.missingCostSkus} SKU में सत्यापित खरीद लागत उपलब्ध नहीं है।`
                    )}
                  </span>
                </div>
              )}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Verified Cost Valuation', 'सत्यापित लागत मूल्य')}</p><p className="text-base font-black">{formatINR(inventoryQuery.data.summary.verifiedCostValuationPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Retail Selling Value', 'खुदरा विक्रय मूल्य')}</p><p className="text-base font-black">{formatINR(inventoryQuery.data.summary.retailSalesValuePaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Low / Out Stock', 'कम / समाप्त स्टॉक')}</p><p className="text-base font-black">{`${inventoryQuery.data.summary.lowStockCount} / ${inventoryQuery.data.summary.outOfStockCount}`}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Ageing (>90d units)', 'पुराना स्टॉक (>90 दिन)')}</p><p className="text-base font-black">{inventoryQuery.data.summary.ageingBuckets.age_90_plus_units}</p></div>
              </div>
              {invView === 'movements' ? (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Entry</th><th className="py-2 pr-3">Product</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Delta</th><th className="py-2">Reason</th></tr></thead>
                    <tbody>
                      {(inventoryQuery.data.movements || []).map((m: Record<string, unknown>) => (
                        <tr key={String(m.id)} className="border-b">
                          <td className="py-2 pr-3 font-mono">{String(m.ledgerEntryId || '—')}</td>
                          <td className="py-2 pr-3">{String(m.productName)}</td>
                          <td className="py-2 pr-3"><StatusPill status={String(m.type)} /></td>
                          <td className="py-2 pr-3 font-bold">{String(m.deltaQty)}</td>
                          <td className="py-2 text-slate-500">{String(m.reason || '—')}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Product</th><th className="py-2 pr-3">SKU</th><th className="py-2 pr-3">Avail / Total</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Unit Cost</th><th className="py-2 text-right">30d Sold</th></tr></thead>
                    <tbody>
                      {(inventoryQuery.data.rows || []).map((r: Record<string, unknown>) => (
                        <tr key={String(r.inventoryId)} className="border-b">
                          <td className="py-2 pr-3 font-semibold">{String(r.name)}</td>
                          <td className="py-2 pr-3">{String(r.sku)}</td>
                          <td className="py-2 pr-3">{`${r.availableStock} / ${r.totalStock}`}</td>
                          <td className="py-2 pr-3"><StatusPill status={String(r.stockStatus)} /></td>
                          <td className="py-2 pr-3">{r.verifiedUnitCostPaise !== null ? formatINR(Number(r.verifiedUnitCostPaise)) : tr('Cost Missing', 'लागत अनुपलब्ध')}</td>
                          <td className="py-2 text-right">{String(r.soldLast30d)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </Card>
      )}

      {/* 7. B2B PURCHASES REPORT */}
      {activeSection === 'rpt_b2b_purchases' && b2bQuery.data && (
        <Card className="p-4 space-y-4">
          <Badge tone="blue">{tr('B2B Supplier Purchase Orders (Separated from Customer Sales Revenue)', 'B2B थोक खरीद ऑर्डर (ग्राहक बिक्री राजस्व से अलग)')}</Badge>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Total Purchase Spend', 'कुल खरीद खर्च')}</p><p className="text-base font-black">{formatINR(b2bQuery.data.summary.totalPurchaseSpendPaise)}</p></div>
            <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Ordered Qty', 'मंगाई मात्रा')}</p><p className="text-base font-black">{b2bQuery.data.summary.totalOrderedQty}</p></div>
            <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Dispatched Qty', 'भेजी गई मात्रा')}</p><p className="text-base font-black">{b2bQuery.data.summary.totalDispatchedQty}</p></div>
            <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Verified GRN Received', 'प्राप्त (GRN) मात्रा')}</p><p className="text-base font-black">{b2bQuery.data.summary.totalReceivedGrnQty}</p></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">PO #</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Ordered / Dispatched / Received</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Amount</th></tr></thead>
              <tbody>
                {(b2bQuery.data.rows || []).map((r: Record<string, unknown>) => (
                  <tr key={String(r.orderId)} className="border-b">
                    <td className="py-2 pr-3 font-semibold">{String(r.orderNumber)}</td>
                    <td className="py-2 pr-3">{String(r.wholesalerName)}</td>
                    <td className="py-2 pr-3">{`${r.orderedQty} / ${r.dispatchedQty} / ${r.receivedQty}`}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(r.status)} /></td>
                    <td className="py-2 text-right font-bold">{formatINR(Number(r.totalPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 8. B2C ORDERS REPORT */}
      {activeSection === 'rpt_b2c_orders' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={tr('Search Order # / Customer...', 'ऑर्डर नंबर या ग्राहक खोजें...')} className="border rounded-lg px-3 py-1.5 text-xs flex-1 min-w-[200px]" />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Statuses', 'सभी स्थितियां')}</option>
              <option value="pending">Pending</option>
              <option value="confirmed">Confirmed</option>
              <option value="packed">Packed</option>
              <option value="out_for_delivery">Out for Delivery</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </div>
          {b2cQuery.data && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Order #</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Payment</th><th className="py-2 pr-3">Rider / Partner</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Total</th></tr></thead>
                <tbody>
                  {(b2cQuery.data.rows || []).map((r: Record<string, unknown>) => (
                    <tr key={String(r.orderId)} className="border-b">
                      <td className="py-2 pr-3 font-semibold">{String(r.orderNumber)}</td>
                      <td className="py-2 pr-3">{String(r.customerName)}</td>
                      <td className="py-2 pr-3">{String(r.paymentMode)} ({String(r.paymentStatus)})</td>
                      <td className="py-2 pr-3">{String(r.deliveryPartner)}</td>
                      <td className="py-2 pr-3"><StatusPill status={String(r.status)} /></td>
                      <td className="py-2 text-right font-bold">{formatINR(Number(r.totalPaise))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 9. CREDIT OUTSTANDING REPORT */}
      {activeSection === 'rpt_credit_outstanding' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select value={creditLedgerType} onChange={(e) => setCreditLedgerType(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('Customer Receivables + Wholesaler Payables', 'ग्राहक प्राप्य + होलसेलर देय')}</option>
              <option value="customer">{tr('Customer Khata Receivables Only', 'केवल ग्राहक उधार')}</option>
              <option value="wholesaler">{tr('Wholesaler Credit Payables Only', 'केवल होलसेलर देय')}</option>
            </select>
            <select value={ageingBucket} onChange={(e) => setAgeingBucket(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Ageing Buckets', 'सभी आयु वर्ग')}</option>
              <option value="not_yet_due">Not Yet Due</option>
              <option value="1_30_days">1–30 Days Overdue</option>
              <option value="31_60_days">31–60 Days Overdue</option>
              <option value="61_90_days">61–90 Days Overdue</option>
              <option value="over_90_days">&gt;90 Days Overdue</option>
            </select>
          </div>
          {creditOutQuery.data && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                <div className="p-3 bg-emerald-50 rounded-lg"><p className="text-slate-600">{tr('Customer Receivables', 'ग्राहक से प्राप्य')}</p><p className="text-base font-black">{formatINR(creditOutQuery.data.summary.customerReceivableTotalPaise)}</p></div>
                <div className="p-3 bg-rose-50 rounded-lg"><p className="text-slate-600">{tr('Customer Overdue', 'ग्राहक अतिदेय')}</p><p className="text-base font-black">{formatINR(creditOutQuery.data.summary.customerOverduePaise)}</p></div>
                <div className="p-3 bg-amber-50 rounded-lg"><p className="text-slate-600">{tr('Wholesaler Payables', 'होलसेलर को देय')}</p><p className="text-base font-black">{formatINR(creditOutQuery.data.summary.wholesalerPayableTotalPaise)}</p></div>
                <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-600">{tr('Wholesaler Overdue', 'होलसेलर अतिदेय')}</p><p className="text-base font-black">{formatINR(creditOutQuery.data.summary.wholesalerOverduePaise)}</p></div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Ledger</th><th className="py-2 pr-3">Party</th><th className="py-2 pr-3">Ageing</th><th className="py-2 pr-3">Overdue</th><th className="py-2 text-right">Outstanding</th></tr></thead>
                  <tbody>
                    {[...(creditOutQuery.data.customerReceivables || []), ...(creditOutQuery.data.wholesalerPayables || [])].map((r: Record<string, unknown>) => (
                      <tr key={String(r.accountId)} className="border-b">
                        <td className="py-2 pr-3"><Badge tone={r.ledgerType === 'customer_receivable' ? 'blue' : 'amber'}>{r.ledgerType === 'customer_receivable' ? 'Customer Receivable' : 'Wholesaler Payable'}</Badge></td>
                        <td className="py-2 pr-3 font-semibold">{String(r.partyName)}</td>
                        <td className="py-2 pr-3">{String(r.ageingBucket)}</td>
                        <td className="py-2 pr-3 text-rose-600 font-semibold">{formatINR(Number(r.overduePaise))}</td>
                        <td className="py-2 text-right font-bold">{formatINR(Number(r.outstandingPaise))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 10. CREDIT COLLECTION REPORT */}
      {activeSection === 'rpt_credit_collection' && creditCollQuery.data && (
        <Card className="p-4 space-y-4">
          <Badge tone="green">{tr('Only verified repayments count toward Collected Total', 'केवल सत्यापित भुगतान ही कुल वसूली में गिने जाते हैं')}</Badge>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-emerald-50 rounded-lg"><p className="text-slate-600">{tr('Verified Collected', 'सत्यापित वसूली')}</p><p className="text-base font-black">{formatINR(creditCollQuery.data.summary.verifiedCollectedPaise)}</p></div>
            <div className="p-3 bg-amber-50 rounded-lg"><p className="text-slate-600">{tr('Pending Verification (Excluded)', 'लंबित सत्यापन (बाहर)')}</p><p className="text-base font-black">{formatINR(creditCollQuery.data.summary.pendingVerificationPaise)}</p></div>
            <div className="p-3 bg-rose-50 rounded-lg"><p className="text-slate-600">{tr('Rejected / Reversed (Excluded)', 'अस्वीकृत / उलटे (बाहर)')}</p><p className="text-base font-black">{formatINR(creditCollQuery.data.summary.failedOrReversedPaise)}</p></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Ref</th><th className="py-2 pr-3">Customer</th><th className="py-2 pr-3">Method</th><th className="py-2 pr-3">Verification</th><th className="py-2 text-right">Amount</th></tr></thead>
              <tbody>
                {(creditCollQuery.data.rows || []).map((r: Record<string, unknown>) => (
                  <tr key={String(r.transactionId)} className="border-b">
                    <td className="py-2 pr-3 font-mono">{String(r.transactionRef)}</td>
                    <td className="py-2 pr-3 font-semibold">{String(r.customerName)}</td>
                    <td className="py-2 pr-3">{String(r.paymentMethod)}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(r.verificationStatus)} /></td>
                    <td className="py-2 text-right font-bold">{formatINR(Number(r.amountPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 11. COMMISSION REPORT */}
      {activeSection === 'rpt_commission' && commissionQuery.data && (
        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <div className="p-3 bg-slate-50 rounded-lg"><p className="text-slate-500">{tr('Gross Commission', 'कुल कमीशन')}</p><p className="text-base font-black">{formatINR(commissionQuery.data.summary.grossCommissionPaise)}</p></div>
            <div className="p-3 bg-emerald-50 rounded-lg"><p className="text-slate-500">{tr('Approved Reversals', 'कमीशन वापसी')}</p><p className="text-base font-black">{formatINR(commissionQuery.data.summary.reversedCommissionPaise)}</p></div>
            <div className="p-3 bg-blue-50 rounded-lg"><p className="text-slate-500">{tr('Net Commission', 'शुद्ध कमीशन')}</p><p className="text-base font-black">{formatINR(commissionQuery.data.summary.netCommissionPaise)}</p></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Order #</th><th className="py-2 pr-3">Base Amount</th><th className="py-2 pr-3">Rate %</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Commission</th></tr></thead>
              <tbody>
                {(commissionQuery.data.rows || []).map((r: Record<string, unknown>) => (
                  <tr key={String(r.transactionId)} className="border-b">
                    <td className="py-2 pr-3 font-semibold">{String(r.orderNumber)}</td>
                    <td className="py-2 pr-3">{formatINR(Number(r.commissionableBasePaise))}</td>
                    <td className="py-2 pr-3">{`${r.commissionRatePct}%`}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(r.status)} /></td>
                    <td className="py-2 text-right font-bold">{formatINR(Number(r.commissionAmountPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 12. PAYOUT REPORT */}
      {activeSection === 'rpt_payout' && payoutQuery.data && (
        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3 text-xs">
            <div className="p-3 bg-emerald-50 rounded-lg"><p className="text-slate-600">{tr('Settled / Paid', 'जमा हुए पेआउट')}</p><p className="text-base font-black">{formatINR(payoutQuery.data.summary.totalSettledPaidPaise)}</p></div>
            <div className="p-3 bg-amber-50 rounded-lg"><p className="text-slate-600">{tr('Pending Payouts', 'लंबित पेआउट')}</p><p className="text-base font-black">{formatINR(payoutQuery.data.summary.pendingPayoutsPaise)}</p></div>
            <div className="p-3 bg-blue-50 rounded-lg"><p className="text-slate-600">{tr('Available Balance', 'निकासी योग्य शेष')}</p><p className="text-base font-black">{formatINR(payoutQuery.data.summary.availableToWithdrawPaise)}</p></div>
            <div className="p-3 bg-rose-50 rounded-lg"><p className="text-slate-600">{tr('Failed Payouts', 'विफल पेआउट')}</p><p className="text-base font-black">{formatINR(payoutQuery.data.summary.failedPayoutsPaise)}</p></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Payout Ref</th><th className="py-2 pr-3">Bank (Masked)</th><th className="py-2 pr-3">UTR</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Net Payout</th></tr></thead>
              <tbody>
                {(payoutQuery.data.rows || []).map((r: Record<string, unknown>) => (
                  <tr key={String(r.payoutId)} className="border-b">
                    <td className="py-2 pr-3 font-semibold">{String(r.payoutRef)}</td>
                    <td className="py-2 pr-3">{`${r.bankName} (${r.maskedAccountNumber})`}</td>
                    <td className="py-2 pr-3 font-mono">{String(r.utrReference)}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(r.status)} /></td>
                    <td className="py-2 text-right font-bold">{formatINR(Number(r.amountPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 13. PROFIT & LOSS REPORT */}
      {activeSection === 'rpt_profit_loss' && pnlQuery.data && (
        <Card className="p-4 space-y-4">
          <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            <p className="font-bold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4" />
              {tr('Accounting Disclosure & Completeness Notice', 'लेखा पद्धति और डेटा पूर्णता सूचना')}
            </p>
            <p>{pnlQuery.data.methodology.revenueScope}</p>
            <p>
              {tr(
                `COGS Coverage: ${pnlQuery.data.methodology.cogsCoveragePct}% (${pnlQuery.data.methodology.costDataIncomplete ? 'Incomplete Cost Data — Estimated Gross Profit' : 'Full Cost Coverage'}). Store OpEx (Rent/Salaries/Electricity) is not recorded in ERP yet.`,
                `लागत कवरेज: ${pnlQuery.data.methodology.cogsCoveragePct}%। किराया/वेतन/बिजली जैसे स्टोर खर्च अलग लेजर में न होने से यह अनुमानित योगदान है।`
              )}
            </p>
            <p className="text-[11px] text-amber-800">{pnlQuery.data.methodology.excludedNonOpExItems.note}</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">{tr('Particulars', 'विवरण')}</th><th className="py-2 pr-3">{tr('Classification', 'श्रेणी')}</th><th className="py-2 text-right">{tr('Amount (INR)', 'राशि (INR)')}</th></tr></thead>
              <tbody>
                {(pnlQuery.data.statement || []).map((row: Record<string, unknown>) => (
                  <tr key={String(row.lineKey)} className={`border-b ${row.category === 'total' || row.category === 'subtotal' ? 'bg-slate-50 font-black' : ''}`}>
                    <td className="py-2.5 pr-3">{String(row.label)}</td>
                    <td className="py-2.5 pr-3 text-slate-500">{String(row.category)}</td>
                    <td className="py-2.5 text-right">{formatINR(Number(row.amountPaise))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 14. CUSTOM REPORTS */}
      {activeSection === 'rpt_custom' && (
        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <select value={customCategory} onChange={(e) => { setCustomCategory(e.target.value); setCustomFields([]); }} className="border rounded-lg px-3 py-2 text-xs">
              <option value="product_sales">Product Sales</option>
              <option value="daily_sales">Daily Sales</option>
              <option value="customer_sales">Customer Sales</option>
              <option value="inventory">Inventory Valuation</option>
              <option value="b2b_purchases">B2B Purchases</option>
              <option value="b2c_orders">B2C Orders</option>
              <option value="credit_outstanding">Credit Outstanding</option>
              <option value="profit_loss">Profit & Loss</option>
            </select>
            <input value={customGroupBy} onChange={(e) => setCustomGroupBy(e.target.value)} placeholder={tr('Group By field (optional)', 'ग्रुप फ़ील्ड')} className="border rounded-lg px-3 py-2 text-xs" />
            <input value={customTemplateName} onChange={(e) => setCustomTemplateName(e.target.value)} placeholder={tr('Template name to save...', 'टेम्पलेट नाम...')} className="border rounded-lg px-3 py-2 text-xs" />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const res = await api.post('/retailer/reports/custom/run', {
                      reportKey: customCategory,
                      selectedFields: customFields.length ? customFields : undefined,
                      filters: commonParams,
                      groupBy: customGroupBy || 'none',
                    });
                    setCustomResult(res.data.data);
                  } catch (err) { onNotifyError(getApiError(err)); }
                }}
              >
                <Play className="w-3.5 h-3.5 mr-1" /> {tr('Run', 'चलाएं')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await api.post('/retailer/reports/custom/templates', {
                      name: customTemplateName || `Custom ${customCategory}`,
                      category: customCategory,
                      selectedFields: customFields,
                      groupBy: customGroupBy || 'none',
                    });
                    setCustomTemplateName('');
                    qc.invalidateQueries({ queryKey: ['retailer-rpt-templates'] });
                    onNotifySuccess(tr('Template saved', 'टेम्पलेट सहेजा गया'));
                  } catch (err) { onNotifyError(getApiError(err)); }
                }}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> {tr('Save', 'सहेजें')}
              </Button>
            </div>
          </div>

          {Array.isArray(templatesQuery.data?.templates) && templatesQuery.data.templates.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {templatesQuery.data.templates.map((tpl: Record<string, unknown>) => (
                <div key={String(tpl._id)} className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 rounded-lg text-xs">
                  <button type="button" className="font-semibold text-blue-700" onClick={() => setCustomCategory(String(tpl.category))}>
                    {String(tpl.name)}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.delete(`/retailer/reports/custom/templates/${tpl._id}`);
                      qc.invalidateQueries({ queryKey: ['retailer-rpt-templates'] });
                    }}
                    className="text-rose-600"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          )}

          {customResult && Array.isArray(customResult.rows) && (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b text-left text-slate-500">
                    {(customResult.selectedFields as string[]).slice(0, 7).map((f) => (
                      <th key={f} className="py-2 pr-3">{f}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(customResult.rows as Array<Record<string, unknown>>).slice(0, 50).map((row, idx) => (
                    <tr key={idx} className="border-b">
                      {(customResult.selectedFields as string[]).slice(0, 7).map((f) => (
                        <td key={f} className="py-2 pr-3">{String(row[f] ?? '—')}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 15. SCHEDULED REPORTS */}
      {activeSection === 'rpt_scheduled' && (
        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-5 gap-2">
            <input value={schedName} onChange={(e) => setSchedName(e.target.value)} placeholder={tr('Schedule Title', 'शेड्यूल नाम')} className="border rounded-lg px-3 py-1.5 text-xs" />
            <select value={schedReportKey} onChange={(e) => setSchedReportKey(e.target.value)} className="border rounded-lg px-2 py-1.5 text-xs">
              <option value="daily_sales">Daily Sales</option>
              <option value="product_sales">Product Sales</option>
              <option value="inventory">Inventory</option>
              <option value="credit_outstanding">Credit Outstanding</option>
              <option value="profit_loss">Profit & Loss</option>
            </select>
            <select value={schedCadence} onChange={(e) => setSchedCadence(e.target.value as 'daily')} className="border rounded-lg px-2 py-1.5 text-xs">
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="monthly">Monthly</option>
            </select>
            <select value={schedFormat} onChange={(e) => setSchedFormat(e.target.value as 'xlsx')} className="border rounded-lg px-2 py-1.5 text-xs">
              <option value="csv">CSV</option>
              <option value="xlsx">Excel (.xlsx)</option>
              <option value="pdf">PDF</option>
            </select>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.post('/retailer/reports/scheduled', {
                    name: schedName || `${schedCadence} ${schedReportKey}`,
                    reportKey: schedReportKey,
                    format: schedFormat,
                    cadence: schedCadence,
                    recipientEmails: schedEmail ? [schedEmail] : [],
                  });
                  setSchedName('');
                  qc.invalidateQueries({ queryKey: ['retailer-rpt-schedules'] });
                  onNotifySuccess(tr('Schedule created', 'शेड्यूल बन गया'));
                } catch (err) { onNotifyError(getApiError(err)); }
              }}
            >
              <Plus className="w-3.5 h-3.5 mr-1" /> {tr('Create Schedule', 'शेड्यूल बनाएं')}
            </Button>
          </div>
          <input value={schedEmail} onChange={(e) => setSchedEmail(e.target.value)} placeholder={tr('Optional recipient email (in-app delivery if SMTP absent)', 'वैकल्पिक ईमेल पता')} className="border rounded-lg px-3 py-1.5 text-xs w-full md:w-80" />

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Report</th><th className="py-2 pr-3">Cadence</th><th className="py-2 pr-3">Last Delivery</th><th className="py-2 text-right">Actions</th></tr></thead>
              <tbody>
                {(schedulesQuery.data?.schedules || []).map((s: Record<string, unknown>) => (
                  <tr key={String(s._id)} className="border-b">
                    <td className="py-2 pr-3 font-semibold">{String(s.name)}</td>
                    <td className="py-2 pr-3">{`${s.reportKey} (${String(s.format).toUpperCase()})`}</td>
                    <td className="py-2 pr-3">{String(s.cadence)}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(s.lastDeliveryStatus)} /></td>
                    <td className="py-2 text-right flex justify-end gap-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const r = await api.post(`/retailer/reports/scheduled/${s._id}/run`, { force: true });
                          qc.invalidateQueries({ queryKey: ['retailer-rpt-schedules'] });
                          qc.invalidateQueries({ queryKey: ['retailer-rpt-exports'] });
                          onNotifySuccess(r.data.message || 'Executed');
                        }}
                      >
                        Run Now
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.delete(`/retailer/reports/scheduled/${s._id}`);
                          qc.invalidateQueries({ queryKey: ['retailer-rpt-schedules'] });
                        }}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 16. EXPORT HISTORY */}
      {activeSection === 'rpt_export_history' && exportsQuery.data && (
        <Card className="p-4 space-y-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Export Ref</th><th className="py-2 pr-3">Report</th><th className="py-2 pr-3">Format</th><th className="py-2 pr-3">Rows</th><th className="py-2 pr-3">Generated</th><th className="py-2 text-right">Download</th></tr></thead>
              <tbody>
                {(exportsQuery.data.exports || []).map((ex: Record<string, unknown>) => (
                  <tr key={String(ex._id)} className="border-b">
                    <td className="py-2 pr-3 font-mono">{String(ex.exportRef)}</td>
                    <td className="py-2 pr-3 font-semibold">{String(ex.reportName)}</td>
                    <td className="py-2 pr-3"><Badge tone="blue">{String(ex.format).toUpperCase()}</Badge></td>
                    <td className="py-2 pr-3">{String(ex.rowCount)}</td>
                    <td className="py-2 pr-3">{ex.createdAt ? formatDateIST(String(ex.createdAt)) : '—'}</td>
                    <td className="py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => handleDownloadSavedExport(String(ex._id), String(ex.fileName))}>
                        <Download className="w-3.5 h-3.5 mr-1" /> Download
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 17. REPORT SETTINGS */}
      {activeSection === 'rpt_settings' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black flex items-center gap-2"><Settings className="w-4 h-4" /> {tr('Report Preferences & Governance', 'रिपोर्ट प्राथमिकताएं और सेटिंग्स')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-semibold">{tr('Default Date Range', 'डिफ़ॉल्ट अवधि')}</span>
              <select
                value={String(settingsDraft.defaultDateRange || 'last_30_days')}
                onChange={(e) => setSettingsDraft((s) => ({ ...s, defaultDateRange: e.target.value }))}
                className="w-full border rounded-lg px-3 py-2"
              >
                {DATE_PRESETS.filter((p) => p.id !== 'custom').map((p) => (
                  <option key={p.id} value={p.id}>{tr(p.en, p.hi)}</option>
                ))}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-semibold">{tr('Default Page Size', 'डिफ़ॉल्ट पेज आकार')}</span>
              <input
                type="number"
                min={10}
                max={100}
                value={Number(settingsDraft.defaultPageSize || 25)}
                onChange={(e) => setSettingsDraft((s) => ({ ...s, defaultPageSize: Number(e.target.value) }))}
                className="w-full border rounded-lg px-3 py-2"
              />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">{tr('Export Retention (Days)', 'एक्सपोर्ट संग्रहण (दिन)')}</span>
              <input
                type="number"
                min={1}
                max={90}
                value={Number(settingsDraft.exportRetentionDays || 14)}
                onChange={(e) => setSettingsDraft((s) => ({ ...s, exportRetentionDays: Number(e.target.value) }))}
                className="w-full border rounded-lg px-3 py-2"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-6 text-xs">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.includePosInSales ?? true)}
                onChange={(e) => setSettingsDraft((s) => ({ ...s, includePosInSales: e.target.checked }))}
              />
              {tr('Include Walk-in POS Bills in Sales Reports', 'बिक्री रिपोर्ट में POS बिल शामिल करें')}
            </label>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.maskCustomerPii ?? false)}
                onChange={(e) => setSettingsDraft((s) => ({ ...s, maskCustomerPii: e.target.checked }))}
              />
              {tr('Mask Customer Mobile/Email in Reports', 'रिपोर्ट में ग्राहक संपर्क छिपाएं')}
            </label>
          </div>
          <Button
            size="sm"
            onClick={async () => {
              try {
                await api.put('/retailer/reports/settings', {
                  defaultDateRange: settingsDraft.defaultDateRange,
                  defaultPageSize: Number(settingsDraft.defaultPageSize || 25),
                  exportRetentionDays: Number(settingsDraft.exportRetentionDays || 14),
                  includePosInSales: Boolean(settingsDraft.includePosInSales),
                  maskCustomerPii: Boolean(settingsDraft.maskCustomerPii),
                });
                qc.invalidateQueries({ queryKey: ['retailer-rpt-settings'] });
                onNotifySuccess(tr('Report settings saved', 'रिपोर्ट सेटिंग्स सहेजी गईं'));
              } catch (err) { onNotifyError(getApiError(err)); }
            }}
          >
            {tr('Save Settings', 'सेटिंग्स सहेजें')}
          </Button>
        </Card>
      )}
    </div>
  );
}
