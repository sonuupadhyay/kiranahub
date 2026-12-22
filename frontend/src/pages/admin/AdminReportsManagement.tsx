import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  Building2,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  CreditCard,
  Download,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  Filter,
  History,
  Landmark,
  MapPin,
  Package,
  Percent,
  Play,
  Plus,
  RefreshCcw,
  RotateCcw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Store,
  Trash2,
  TrendingUp,
  Users,
  Wallet,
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
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const REPORTS_SIDEBAR_TABS = new Set([
  'rep-dashboard',
  'rep-customers',
  'rep-retailers',
  'rep-wholesalers',
  'rep-financial',
  'rep-sales',
  'rep-orders',
  'rep-payments',
  'rep-commissions',
  'rep-payouts',
  'rep-inventory',
  'rep-credit',
  'rep-geographic',
  'rep-custom-builder',
  'rep-scheduled',
  'rep-export-history',
  'rep-settings',
]);

interface FilterState {
  range: string;
  from: string;
  to: string;
  granularity: 'daily' | 'weekly' | 'monthly';
  city: string;
  pincode: string;
  channel: 'all' | 'b2c' | 'b2b';
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string;
  search: string;
  page: number;
  limit: number;
}

const DEFAULT_FILTERS: FilterState = {
  range: 'all',
  from: '',
  to: '',
  granularity: 'daily',
  city: '',
  pincode: '',
  channel: 'all',
  orderStatus: '',
  paymentStatus: '',
  paymentMethod: '',
  search: '',
  page: 1,
  limit: 25,
};

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#06b6d4'];

const CUSTOMER_SUBREPORTS = [
  { key: 'cust_registrations', en: 'Registrations', hi: 'पंजीकरण' },
  { key: 'cust_orders', en: 'Orders', hi: 'ऑर्डर' },
  { key: 'cust_sales', en: 'Sales Value', hi: 'बिक्री मूल्य' },
  { key: 'cust_credit', en: 'Credit (Khata)', hi: 'क्रेडिट (खाता)' },
  { key: 'cust_payments', en: 'Payments', hi: 'भुगतान' },
];

const RETAILER_SUBREPORTS = [
  { key: 'ret_sales', en: 'Sales', hi: 'बिक्री' },
  { key: 'ret_orders', en: 'Orders', hi: 'ऑर्डर' },
  { key: 'ret_commissions', en: 'Commissions', hi: 'कमीशन' },
  { key: 'ret_payouts', en: 'Payouts', hi: 'पेआउट' },
  { key: 'ret_inventory', en: 'Inventory', hi: 'इन्वेंटरी' },
  { key: 'ret_credit', en: 'Credit Issued', hi: 'जारी क्रेडिट' },
];

const WHOLESALER_SUBREPORTS = [
  { key: 'ws_revenue', en: 'B2B Revenue', hi: 'B2B राजस्व' },
  { key: 'ws_orders', en: 'PO / Orders', hi: 'परचेज़ ऑर्डर' },
  { key: 'ws_commissions', en: 'Commissions', hi: 'कमीशन' },
  { key: 'ws_payouts', en: 'Payouts', hi: 'पेआउट' },
  { key: 'ws_inventory', en: 'Inventory', hi: 'इन्वेंटरी' },
  { key: 'ws_credit', en: 'Credit Issued', hi: 'जारी क्रेडिट' },
];

const FINANCIAL_SUBREPORTS = [
  { key: 'fin_gmv', en: 'GMV Breakdown', hi: 'GMV विवरण' },
  { key: 'fin_revenue', en: 'Platform Revenue', hi: 'प्लेटफ़ॉर्म राजस्व' },
  { key: 'fin_commission', en: 'Commission', hi: 'कमीशन' },
  { key: 'fin_tax', en: 'Tax & GST', hi: 'कर व GST' },
  { key: 'fin_refunds', en: 'Refunds', hi: 'रिफंड' },
  { key: 'fin_settlements', en: 'Settlements', hi: 'सेटलमेंट' },
  { key: 'fin_credit_exposure', en: 'Credit Exposure', hi: 'क्रेडिट एक्सपोज़र' },
  { key: 'fin_outstanding', en: 'Outstanding & Ageing', hi: 'बकाया व आयु' },
];

const SINGLE_TAB_REPORT_MAP: Record<string, string> = {
  'rep-sales': 'sales_analytics',
  'rep-orders': 'order_analytics',
  'rep-payments': 'payment_analytics',
  'rep-commissions': 'commission_analytics',
  'rep-payouts': 'payout_analytics',
  'rep-inventory': 'inventory_analytics',
  'rep-credit': 'credit_analytics',
  'rep-geographic': 'geographic_analytics',
};

const ALL_REPORT_OPTIONS = [
  ...CUSTOMER_SUBREPORTS.map((r) => ({ ...r, category: 'customer' })),
  ...RETAILER_SUBREPORTS.map((r) => ({ ...r, category: 'retailer' })),
  ...WHOLESALER_SUBREPORTS.map((r) => ({ ...r, category: 'wholesaler' })),
  ...FINANCIAL_SUBREPORTS.map((r) => ({ ...r, category: 'financial' })),
  { key: 'sales_analytics', en: 'Sales Analytics', hi: 'बिक्री एनालिटिक्स', category: 'orders' },
  { key: 'order_analytics', en: 'Order Analytics', hi: 'ऑर्डर एनालिटिक्स', category: 'orders' },
  { key: 'payment_analytics', en: 'Payment Analytics', hi: 'भुगतान एनालिटिक्स', category: 'payments' },
  { key: 'commission_analytics', en: 'Commission Analytics', hi: 'कमीशन एनालिटिक्स', category: 'commissions' },
  { key: 'payout_analytics', en: 'Payout Analytics', hi: 'पेआउट एनालिटिक्स', category: 'payouts' },
  { key: 'inventory_analytics', en: 'Inventory Analytics', hi: 'इन्वेंटरी एनालिटिक्स', category: 'inventory' },
  { key: 'credit_analytics', en: 'Credit Analytics', hi: 'क्रेडिट एनालिटिक्स', category: 'credit' },
  { key: 'geographic_analytics', en: 'Geographic Analytics', hi: 'भौगोलिक एनालिटिक्स', category: 'geographic' },
];

function buildFilterQuery(f: FilterState): Record<string, string | number> {
  const q: Record<string, string | number> = {
    range: f.range,
    granularity: f.granularity,
    channel: f.channel,
    page: f.page,
    limit: f.limit,
  };
  if (f.from) q.from = f.from;
  if (f.to) q.to = f.to;
  if (f.city) q.city = f.city;
  if (f.pincode) q.pincode = f.pincode;
  if (f.orderStatus) q.orderStatus = f.orderStatus;
  if (f.paymentStatus) q.paymentStatus = f.paymentStatus;
  if (f.paymentMethod) q.paymentMethod = f.paymentMethod;
  if (f.search.trim()) q.search = f.search.trim();
  return q;
}

export function AdminReportsManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab: (nextTab: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const queryClient = useQueryClient();

  const [draftFilters, setDraftFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [exportingFormat, setExportingFormat] = useState<string | null>(null);
  const [forceRefreshToken, setForceRefreshToken] = useState(0);

  const [custSub, setCustSub] = useState('cust_registrations');
  const [retSub, setRetSub] = useState('ret_sales');
  const [wsSub, setWsSub] = useState('ws_revenue');
  const [finSub, setFinSub] = useState('fin_gmv');

  // Custom builder state
  const [customCategory, setCustomCategory] = useState('orders');
  const [customFields, setCustomFields] = useState<string[]>(['orderNumber', 'channel', 'customerName', 'totalPaise', 'status']);
  const [customSortBy, setCustomSortBy] = useState('totalPaise');
  const [customSortDir, setCustomSortDir] = useState<'asc' | 'desc'>('desc');
  const [templateName, setTemplateName] = useState('');
  const [templateDesc, setTemplateDesc] = useState('');
  const [customPreviewData, setCustomPreviewData] = useState<any>(null);
  const [customBusy, setCustomBusy] = useState(false);

  // Schedule form state
  const [schedName, setSchedName] = useState('');
  const [schedReportKey, setSchedReportKey] = useState('fin_gmv');
  const [schedFormat, setSchedFormat] = useState<'csv' | 'xlsx' | 'pdf'>('xlsx');
  const [schedCadence, setSchedCadence] = useState<'daily' | 'weekly' | 'monthly'>('weekly');
  const [schedEmail, setSchedEmail] = useState('');
  const [schedBusy, setSchedBusy] = useState<string | null>(null);

  // Export history filter
  const [histFormat, setHistFormat] = useState('all');
  const [histStatus, setHistStatus] = useState('all');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<any>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  const activeReportKey = useMemo(() => {
    if (tab === 'rep-customers') return custSub;
    if (tab === 'rep-retailers') return retSub;
    if (tab === 'rep-wholesalers') return wsSub;
    if (tab === 'rep-financial') return finSub;
    return SINGLE_TAB_REPORT_MAP[tab] || 'fin_gmv';
  }, [tab, custSub, retSub, wsSub, finSub]);

  const dateValidationError = useMemo(() => {
    if (draftFilters.from && draftFilters.to && new Date(draftFilters.from) > new Date(draftFilters.to)) {
      return t('admin:reportsMgmt.errors.invalidDateRange');
    }
    return '';
  }, [draftFilters.from, draftFilters.to, t]);

  const filtersMetaQ = useQuery({
    queryKey: ['admin-rep', 'filters-meta'],
    queryFn: async () => (await api.get('/admin/reports-management/filters-meta')).data.data,
    staleTime: 60000,
  });

  const dashboardQ = useQuery({
    queryKey: ['admin-rep', 'dashboard', appliedFilters, forceRefreshToken],
    enabled: tab === 'rep-dashboard' || Boolean(SINGLE_TAB_REPORT_MAP[tab]),
    queryFn: async () => {
      const params = {
        ...buildFilterQuery(appliedFilters),
        ...(forceRefreshToken > 0 ? { forceRefresh: '1' } : {}),
      };
      return (await api.get('/admin/reports-management/dashboard', { params })).data.data;
    },
    staleTime: 15000,
  });

  const dynamicReportQ = useQuery({
    queryKey: ['admin-rep', 'run', activeReportKey, appliedFilters],
    enabled:
      tab === 'rep-customers' ||
      tab === 'rep-retailers' ||
      tab === 'rep-wholesalers' ||
      tab === 'rep-financial' ||
      Boolean(SINGLE_TAB_REPORT_MAP[tab]),
    queryFn: async () => {
      const params = buildFilterQuery(appliedFilters);
      return (await api.get(`/admin/reports-management/run/${activeReportKey}`, { params })).data.data;
    },
    staleTime: 10000,
  });

  const builderSchemaQ = useQuery({
    queryKey: ['admin-rep', 'custom-schema'],
    enabled: tab === 'rep-custom-builder',
    queryFn: async () => (await api.get('/admin/reports-management/custom-builder/schema')).data.data,
  });

  const scheduledQ = useQuery({
    queryKey: ['admin-rep', 'scheduled'],
    enabled: tab === 'rep-scheduled',
    queryFn: async () => (await api.get('/admin/reports-management/scheduled')).data.data,
  });

  const exportHistoryQ = useQuery({
    queryKey: ['admin-rep', 'export-history', histFormat, histStatus],
    enabled: tab === 'rep-export-history',
    queryFn: async () =>
      (
        await api.get('/admin/reports-management/export-history', {
          params: { format: histFormat, status: histStatus, limit: 30 },
        })
      ).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-rep', 'settings'],
    enabled: tab === 'rep-settings',
    queryFn: async () => {
      const data = (await api.get('/admin/reports-management/settings')).data.data;
      if (!settingsDraft && data?.settings) setSettingsDraft(data.settings);
      return data;
    },
  });

  const auditLogsQ = useQuery({
    queryKey: ['admin-rep', 'audit-logs'],
    enabled: tab === 'rep-settings',
    queryFn: async () => (await api.get('/admin/reports-management/audit-logs', { params: { limit: 20 } })).data.data,
  });

  const handleApplyFilters = () => {
    if (dateValidationError) {
      onNotify(dateValidationError);
      return;
    }
    setAppliedFilters({ ...draftFilters, page: 1 });
  };

  const handleResetFilters = () => {
    setDraftFilters(DEFAULT_FILTERS);
    setAppliedFilters(DEFAULT_FILTERS);
  };

  const triggerExportDownload = async (reportKey: string, format: 'pdf' | 'csv' | 'xlsx') => {
    try {
      setExportingFormat(format);
      const res = await api.post(
        '/admin/reports-management/export?download=1',
        {
          reportKey,
          format,
          language: isHindi ? 'hi' : 'en',
          filters: buildFilterQuery(appliedFilters),
        },
        { responseType: 'blob' }
      );
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `rasahanhub-${reportKey}-${new Date().toISOString().slice(0, 10)}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      queryClient.invalidateQueries({ queryKey: ['admin-rep', 'export-history'] });
      queryClient.invalidateQueries({ queryKey: ['admin-rep-sidebar-counts'] });
      onNotify(t('admin:reportsMgmt.messages.exportReady', { format: format.toUpperCase() }));
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setExportingFormat(null);
    }
  };

  const downloadStoredExport = async (job: any) => {
    try {
      const res = await api.get(`/admin/reports-management/export-history/${job._id}/download`, {
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = job.fileName || `export-${job.exportRef}.${job.format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(blobUrl);
      onNotify(t('admin:reportsMgmt.messages.exportReady', { format: String(job.format).toUpperCase() }));
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const retryExportJob = async (jobId: string) => {
    try {
      await api.post(`/admin/reports-management/export-history/${jobId}/retry`);
      queryClient.invalidateQueries({ queryKey: ['admin-rep', 'export-history'] });
      onNotify(t('admin:reportsMgmt.messages.exportRetried'));
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const renderFilterBar = (reportKeyForExport?: string) => (
    <Card className="p-4 space-y-3 border-slate-200/80 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
          <Filter className="w-4 h-4 text-blue-600" />
          <span>{t('admin:reportsMgmt.filters.title')}</span>
        </div>
        {reportKeyForExport && (
          <div className="flex flex-wrap items-center gap-2">
            {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
              <Button
                key={fmt}
                variant={fmt === 'pdf' ? 'primary' : 'outline'}
                size="sm"
                disabled={Boolean(exportingFormat)}
                onClick={() => triggerExportDownload(reportKeyForExport, fmt)}
                className="text-xs gap-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                {exportingFormat === fmt
                  ? t('admin:reportsMgmt.actions.exporting')
                  : `${t('admin:reportsMgmt.actions.export')} ${fmt.toUpperCase()}`}
              </Button>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-2.5">
        <select
          value={draftFilters.range}
          onChange={(e) => setDraftFilters((s) => ({ ...s, range: e.target.value, from: '', to: '' }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="all">{t('admin:reportsMgmt.filters.allTime')}</option>
          <option value="today">{t('admin:reportsMgmt.filters.today')}</option>
          <option value="7d">{t('admin:reportsMgmt.filters.last7d')}</option>
          <option value="30d">{t('admin:reportsMgmt.filters.last30d')}</option>
          <option value="90d">{t('admin:reportsMgmt.filters.last90d')}</option>
          <option value="this_month">{t('admin:reportsMgmt.filters.thisMonth')}</option>
        </select>

        <input
          type="date"
          value={draftFilters.from}
          onChange={(e) => setDraftFilters((s) => ({ ...s, range: 'custom', from: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
          title={t('admin:reportsMgmt.filters.fromDate')}
        />
        <input
          type="date"
          value={draftFilters.to}
          onChange={(e) => setDraftFilters((s) => ({ ...s, range: 'custom', to: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
          title={t('admin:reportsMgmt.filters.toDate')}
        />

        <select
          value={draftFilters.city}
          onChange={(e) => setDraftFilters((s) => ({ ...s, city: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="">{t('admin:reportsMgmt.filters.allCities')}</option>
          {(filtersMetaQ.data?.cities || []).map((c: string) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>

        <select
          value={draftFilters.pincode}
          onChange={(e) => setDraftFilters((s) => ({ ...s, pincode: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="">{t('admin:reportsMgmt.filters.allPincodes')}</option>
          {(filtersMetaQ.data?.pincodes || []).map((p: string) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          value={draftFilters.channel}
          onChange={(e) => setDraftFilters((s) => ({ ...s, channel: e.target.value as 'all' | 'b2c' | 'b2b' }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="all">{t('admin:reportsMgmt.filters.allChannels')}</option>
          <option value="b2c">B2C Retail</option>
          <option value="b2b">B2B Wholesale</option>
        </select>

        <select
          value={draftFilters.orderStatus}
          onChange={(e) => setDraftFilters((s) => ({ ...s, orderStatus: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="">{t('admin:reportsMgmt.filters.allOrderStatuses')}</option>
          {['pending', 'confirmed', 'accepted', 'processing', 'packed', 'out_for_delivery', 'delivered', 'cancelled'].map((st) => (
            <option key={st} value={st}>
              {st}
            </option>
          ))}
        </select>

        <select
          value={draftFilters.paymentMethod}
          onChange={(e) => setDraftFilters((s) => ({ ...s, paymentMethod: e.target.value }))}
          className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
        >
          <option value="">{t('admin:reportsMgmt.filters.allPaymentMethods')}</option>
          {['upi', 'card', 'cod', 'wallet', 'netbanking', 'khata', 'supplier_credit', 'lender_credit'].map((pm) => (
            <option key={pm} value={pm}>
              {pm}
            </option>
          ))}
        </select>

        <div className="relative xl:col-span-2">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
          <input
            value={draftFilters.search}
            onChange={(e) => setDraftFilters((s) => ({ ...s, search: e.target.value }))}
            placeholder={t('admin:reportsMgmt.filters.searchPlaceholder')}
            className="w-full text-xs border border-slate-200 rounded-lg pl-8 pr-2.5 py-2 bg-white"
          />
        </div>
      </div>

      {dateValidationError && <p className="text-xs text-rose-600 font-semibold">{dateValidationError}</p>}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
          {appliedFilters.city && <Badge tone="blue">City: {appliedFilters.city}</Badge>}
          {appliedFilters.pincode && <Badge tone="blue">PIN: {appliedFilters.pincode}</Badge>}
          {appliedFilters.channel !== 'all' && <Badge tone="blue">Channel: {appliedFilters.channel.toUpperCase()}</Badge>}
          {appliedFilters.orderStatus && <Badge tone="amber">Status: {appliedFilters.orderStatus}</Badge>}
          {appliedFilters.range !== 'all' && <Badge tone="slate">Range: {appliedFilters.range}</Badge>}
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" onClick={handleResetFilters} className="text-xs gap-1">
            <RotateCcw className="w-3.5 h-3.5" />
            {t('admin:reportsMgmt.actions.reset')}
          </Button>
          <Button variant="primary" size="sm" onClick={handleApplyFilters} className="text-xs gap-1">
            <Filter className="w-3.5 h-3.5" />
            {t('admin:reportsMgmt.actions.apply')}
          </Button>
        </div>
      </div>
    </Card>
  );

  const renderCellValue = (val: unknown, type?: string) => {
    if (type === 'currency_paise') return <span className="font-semibold text-slate-900">{formatINR(Number(val || 0))}</span>;
    if (type === 'number') return <span className="font-semibold text-slate-800">{Number(val || 0).toLocaleString('en-IN')}</span>;
    if (type === 'date') return <span className="text-slate-600 text-xs">{val ? formatDateIST(String(val)) : '—'}</span>;
    if (type === 'status') {
      const s = String(val || '—').toLowerCase();
      const tone: 'green' | 'amber' | 'red' | 'blue' | 'slate' =
        s === 'delivered' || s === 'active' || s === 'approved' || s === 'paid' || s === 'verified' || s === 'settled' || s === 'earned' || s === 'completed' || s === 'ok'
          ? 'green'
          : s === 'cancelled' || s === 'failed' || s === 'rejected' || s === 'blocked' || s === 'reversed' || s === 'overdue' || s === 'expired'
          ? 'red'
          : s === 'pending' || s === 'low stock' || s === 'processing' || s === 'eligible'
          ? 'amber'
          : 'slate';
      return <Badge tone={tone}>{String(val || '—')}</Badge>;
    }
    return <span className="text-slate-700">{String(val ?? '—')}</span>;
  };

  const dashboardCharts = useMemo(() => {
    const ch = dashboardQ.data?.charts;
    if (!ch) return null;
    return {
      seriesInr: (ch.series || []).map((row: any) => ({
        period: row.bucket,
        b2cInr: Number(((row.b2cSalesPaise || 0) / 100).toFixed(2)),
        b2bInr: Number(((row.b2bSalesPaise || 0) / 100).toFixed(2)),
        totalGmvInr: Number(((row.totalGmvPaise || 0) / 100).toFixed(2)),
        revenueInr: Number(((row.revenuePaise || 0) / 100).toFixed(2)),
        commissionInr: Number(((row.commissionPaise || 0) / 100).toFixed(2)),
        refundsInr: Number(((row.refundsPaise || 0) / 100).toFixed(2)),
        ordersCount: Number(row.ordersCount || 0),
        registrations: Number(row.registrations || 0),
      })),
      paymentMethods: (ch.paymentMethodDistribution || []).map((m: any) => ({
        mode: String(m.mode || 'unknown').toUpperCase(),
        count: Number(m.count || 0),
        amountInr: Number(((m.amountPaise || 0) / 100).toFixed(2)),
      })),
      geographicSales: (ch.geographicSales || []).map((g: any) => ({
        city: g.pincode ? `${g.city} (${g.pincode})` : g.city,
        orders: Number(g.orders || 0),
        salesInr: Number(((g.salesPaise || 0) / 100).toFixed(2)),
      })),
      retailerPerformance: (ch.retailerPerformance || []).map((r: any) => ({
        name: r.name,
        salesInr: Number(((r.salesPaise || 0) / 100).toFixed(2)),
      })),
      wholesalerPerformance: (ch.wholesalerPerformance || []).map((w: any) => ({
        name: w.name,
        salesInr: Number(((w.salesPaise || 0) / 100).toFixed(2)),
      })),
      creditExposureSplit: (ch.creditExposureSplit || []).map((c: any) => ({
        system: c.system,
        limitInr: Number(((c.limitPaise || 0) / 100).toFixed(2)),
        outstandingInr: Number(((c.outstandingPaise || 0) / 100).toFixed(2)),
      })),
    };
  }, [dashboardQ.data]);

  const renderAnalyticsTabHighlightChart = () => {
    if (!SINGLE_TAB_REPORT_MAP[tab] || !dashboardCharts) return null;
    if (tab === 'rep-sales' || tab === 'rep-orders') {
      return (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">
            {tab === 'rep-sales' ? t('admin:reportsMgmt.charts.salesTrend') : t('admin:reportsMgmt.charts.orderVolume')}
          </h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dashboardCharts.seriesInr}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Legend />
                {tab === 'rep-sales' ? (
                  <>
                    <Bar dataKey="b2cInr" name="B2C (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="b2bInr" name="B2B (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                  </>
                ) : (
                  <Bar dataKey="ordersCount" name={t('admin:reportsMgmt.labels.orders')} fill="#2563eb" radius={[4, 4, 0, 0]} />
                )}
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      );
    }
    if (tab === 'rep-payments') {
      return (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">{t('admin:reportsMgmt.charts.paymentMix')}</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={dashboardCharts.paymentMethods} dataKey="amountInr" nameKey="mode" cx="50%" cy="50%" outerRadius={75} label>
                  {dashboardCharts.paymentMethods.map((_: unknown, idx: number) => (
                    <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </Card>
      );
    }
    if (tab === 'rep-commissions') {
      return (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">{t('admin:reportsMgmt.charts.revenueVsCommission')}</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dashboardCharts.seriesInr}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="revenueInr" name="Platform Revenue (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                <Bar dataKey="commissionInr" name="Commission (₹)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      );
    }
    if (tab === 'rep-credit') {
      return (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">{t('admin:reportsMgmt.charts.creditExposureSplit')}</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dashboardCharts.creditExposureSplit}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="system" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Legend />
                <Bar dataKey="limitInr" name="Limit (₹)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                <Bar dataKey="outstandingInr" name="Outstanding (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      );
    }
    if (tab === 'rep-geographic') {
      return (
        <Card className="p-4 space-y-2">
          <h3 className="text-xs font-extrabold uppercase tracking-wider text-slate-600">{t('admin:reportsMgmt.charts.geoBreakdown')}</h3>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={dashboardCharts.geographicSales}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                <XAxis dataKey="city" tick={{ fontSize: 10 }} />
                <YAxis tick={{ fontSize: 10 }} />
                <Tooltip />
                <Bar dataKey="salesInr" name="GMV (₹)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      );
    }
    return null;
  };

  const renderDynamicReportSection = (
    heading: string,
    subTabs?: Array<{ key: string; en: string; hi: string }>,
    activeSub?: string,
    onSelectSub?: (k: string) => void
  ) => {
    const data = dynamicReportQ.data;
    const total = data?.total || 0;
    const limit = appliedFilters.limit || 25;
    const maxPages = Math.max(1, Math.ceil(total / limit));

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{heading}</h2>
            <p className="text-xs text-slate-500">
              {data?.lastUpdated
                ? `${t('admin:reportsMgmt.labels.lastUpdated')}: ${formatDateIST(data.lastUpdated)}`
                : t('admin:reportsMgmt.labels.realtimeSource')}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => dynamicReportQ.refetch()}
            className="text-xs gap-1.5"
          >
            <RefreshCcw className="w-3.5 h-3.5" />
            {t('admin:reportsMgmt.actions.refresh')}
          </Button>
        </div>

        {subTabs && activeSub && onSelectSub && (
          <div className="flex flex-wrap gap-2">
            {subTabs.map((st) => (
              <button
                key={st.key}
                onClick={() => {
                  onSelectSub(st.key);
                  setAppliedFilters((prev) => ({ ...prev, page: 1 }));
                }}
                className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
                  activeSub === st.key
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
                }`}
              >
                {isHindi ? st.hi : st.en}
              </button>
            ))}
          </div>
        )}

        {renderFilterBar(activeReportKey)}

        {renderAnalyticsTabHighlightChart()}

        {data?.summaryItems && data.summaryItems.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {data.summaryItems.map(([label, val]: [string, string | number]) => (
              <Card key={label} className="p-3.5 border-slate-200/80">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">{label}</p>
                <p className="text-lg font-extrabold text-slate-900 mt-1">{String(val)}</p>
              </Card>
            ))}
          </div>
        )}

        <Card className="overflow-hidden border-slate-200/80">
          {dynamicReportQ.isLoading ? (
            <div className="p-10 text-center text-xs text-slate-500">{t('admin:reportsMgmt.labels.loading')}</div>
          ) : dynamicReportQ.isError ? (
            <div className="p-8 text-center space-y-2">
              <p className="text-xs font-bold text-rose-600">{getApiError(dynamicReportQ.error)}</p>
              <Button size="sm" variant="outline" onClick={() => dynamicReportQ.refetch()}>
                {t('admin:reportsMgmt.actions.retry')}
              </Button>
            </div>
          ) : !data?.rows || data.rows.length === 0 ? (
            <div className="p-8">
              <EmptyState
                title={t('admin:reportsMgmt.empty.title')}
                description={t('admin:reportsMgmt.empty.subtitle')}
              />
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      {(data.columns || []).map((col: any) => (
                        <th key={col.key} className="px-4 py-3 text-[11px] font-bold uppercase tracking-wider text-slate-600 whitespace-nowrap">
                          {isHindi ? col.labelHi : col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {data.rows.map((row: Record<string, unknown>, idx: number) => (
                      <tr key={idx} className="hover:bg-blue-50/30 transition-colors">
                        {(data.columns || []).map((col: any) => (
                          <td key={col.key} className="px-4 py-2.5 whitespace-nowrap">
                            {renderCellValue(row[col.key], col.type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 bg-slate-50/60">
                <span>
                  {t('admin:reportsMgmt.labels.showingCount', {
                    count: data.rows.length,
                    total,
                  })}
                </span>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={appliedFilters.page <= 1}
                    onClick={() => setAppliedFilters((s) => ({ ...s, page: Math.max(1, s.page - 1) }))}
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </Button>
                  <span className="font-semibold">
                    {appliedFilters.page} / {maxPages}
                  </span>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={appliedFilters.page >= maxPages}
                    onClick={() => setAppliedFilters((s) => ({ ...s, page: Math.min(maxPages, s.page + 1) }))}
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </div>
            </>
          )}
        </Card>
      </div>
    );
  };

  if (tab === 'rep-dashboard') {
    const dash = dashboardQ.data;
    const kpis = dash?.kpis;
    const charts = dashboardCharts;

    const kpiCards = kpis
      ? [
          {
            id: 'totalCustomers',
            label: t('admin:reportsMgmt.kpis.totalCustomers'),
            value: Number(kpis.totalCustomers.value || 0).toLocaleString('en-IN'),
            pct: kpis.totalCustomers.pctChange,
            targetTab: 'rep-customers',
            tone: 'text-sky-700 bg-sky-50',
            icon: <Users className="w-4 h-4 text-sky-600" />,
          },
          {
            id: 'newCustomerRegistrations',
            label: t('admin:reportsMgmt.kpis.newRegistrations'),
            value: Number(kpis.newCustomerRegistrations.value || 0).toLocaleString('en-IN'),
            pct: kpis.newCustomerRegistrations.pctChange,
            targetTab: 'rep-customers',
            tone: 'text-cyan-700 bg-cyan-50',
            icon: <Users className="w-4 h-4 text-cyan-600" />,
          },
          {
            id: 'totalRetailers',
            label: t('admin:reportsMgmt.kpis.totalRetailers'),
            value: Number(kpis.totalRetailers.value || 0).toLocaleString('en-IN'),
            pct: kpis.totalRetailers.pctChange,
            targetTab: 'rep-retailers',
            tone: 'text-emerald-700 bg-emerald-50',
            icon: <Store className="w-4 h-4 text-emerald-600" />,
          },
          {
            id: 'totalWholesalers',
            label: t('admin:reportsMgmt.kpis.totalWholesalers'),
            value: Number(kpis.totalWholesalers.value || 0).toLocaleString('en-IN'),
            pct: kpis.totalWholesalers.pctChange,
            targetTab: 'rep-wholesalers',
            tone: 'text-purple-700 bg-purple-50',
            icon: <Building2 className="w-4 h-4 text-purple-600" />,
          },
          {
            id: 'totalB2cOrders',
            label: t('admin:reportsMgmt.kpis.totalB2cOrders'),
            value: Number(kpis.totalB2cOrders.value || 0).toLocaleString('en-IN'),
            pct: kpis.totalB2cOrders.pctChange,
            targetTab: 'rep-orders',
            tone: 'text-blue-700 bg-blue-50',
            icon: <FileCheck2 className="w-4 h-4 text-blue-600" />,
          },
          {
            id: 'totalB2bOrders',
            label: t('admin:reportsMgmt.kpis.totalB2bOrders'),
            value: Number(kpis.totalB2bOrders.value || 0).toLocaleString('en-IN'),
            pct: kpis.totalB2bOrders.pctChange,
            targetTab: 'rep-wholesalers',
            tone: 'text-indigo-700 bg-indigo-50',
            icon: <Warehouse className="w-4 h-4 text-indigo-600" />,
          },
          {
            id: 'totalSalesPaise',
            label: t('admin:reportsMgmt.kpis.totalSales'),
            value: formatINR(kpis.totalSalesPaise.value || 0),
            pct: kpis.totalSalesPaise.pctChange,
            targetTab: 'rep-sales',
            tone: 'text-emerald-700 bg-emerald-50',
            icon: <TrendingUp className="w-4 h-4 text-emerald-600" />,
          },
          {
            id: 'grossMerchandiseValuePaise',
            label: t('admin:reportsMgmt.kpis.totalGmv'),
            value: formatINR(kpis.grossMerchandiseValuePaise.value || 0),
            pct: kpis.grossMerchandiseValuePaise.pctChange,
            targetTab: 'rep-financial',
            tone: 'text-indigo-700 bg-indigo-50',
            icon: <BarChart3 className="w-4 h-4 text-indigo-600" />,
          },
          {
            id: 'grossPlatformRevenuePaise',
            label: t('admin:reportsMgmt.kpis.totalRevenue'),
            value: formatINR(kpis.grossPlatformRevenuePaise.value || 0),
            pct: kpis.grossPlatformRevenuePaise.pctChange,
            targetTab: 'rep-financial',
            tone: 'text-blue-700 bg-blue-50',
            icon: <Landmark className="w-4 h-4 text-blue-600" />,
          },
          {
            id: 'totalCommissionPaise',
            label: t('admin:reportsMgmt.kpis.commissionEarned'),
            value: formatINR(kpis.totalCommissionPaise.value || 0),
            pct: kpis.totalCommissionPaise.pctChange,
            targetTab: 'rep-commissions',
            tone: 'text-violet-700 bg-violet-50',
            icon: <Percent className="w-4 h-4 text-violet-600" />,
          },
          {
            id: 'totalPaymentsPaise',
            label: t('admin:reportsMgmt.kpis.totalPayments'),
            value: formatINR(kpis.totalPaymentsPaise.value || 0),
            pct: kpis.totalPaymentsPaise.pctChange,
            targetTab: 'rep-payments',
            tone: 'text-emerald-700 bg-emerald-50',
            icon: <CreditCard className="w-4 h-4 text-emerald-600" />,
          },
          {
            id: 'totalRefundsPaise',
            label: t('admin:reportsMgmt.kpis.totalRefunds'),
            value: formatINR(kpis.totalRefundsPaise.value || 0),
            pct: kpis.totalRefundsPaise.pctChange,
            targetTab: 'rep-financial',
            tone: 'text-rose-700 bg-rose-50',
            icon: <ShieldAlert className="w-4 h-4 text-rose-600" />,
          },
          {
            id: 'totalRetailerPayoutsPaise',
            label: t('admin:reportsMgmt.kpis.retailerPayouts'),
            value: formatINR(kpis.totalRetailerPayoutsPaise.value || 0),
            pct: kpis.totalRetailerPayoutsPaise.pctChange,
            targetTab: 'rep-payouts',
            tone: 'text-teal-700 bg-teal-50',
            icon: <Wallet className="w-4 h-4 text-teal-600" />,
          },
          {
            id: 'totalWholesalerPayoutsPaise',
            label: t('admin:reportsMgmt.kpis.wholesalerPayouts'),
            value: formatINR(kpis.totalWholesalerPayoutsPaise.value || 0),
            pct: kpis.totalWholesalerPayoutsPaise.pctChange,
            targetTab: 'rep-payouts',
            tone: 'text-blue-700 bg-blue-50',
            icon: <Warehouse className="w-4 h-4 text-blue-600" />,
          },
          {
            id: 'outstandingCreditPaise',
            label: t('admin:reportsMgmt.kpis.creditOutstanding'),
            value: formatINR(kpis.outstandingCreditPaise.value || 0),
            pct: kpis.outstandingCreditPaise.pctChange,
            targetTab: 'rep-credit',
            tone: 'text-amber-700 bg-amber-50',
            icon: <AlertTriangle className="w-4 h-4 text-amber-600" />,
          },
          {
            id: 'totalInventoryValuePaise',
            label: t('admin:reportsMgmt.kpis.inventoryValue'),
            value: formatINR(kpis.totalInventoryValuePaise.value || 0),
            pct: kpis.totalInventoryValuePaise.pctChange,
            targetTab: 'rep-inventory',
            tone: 'text-slate-700 bg-slate-100',
            icon: <Package className="w-4 h-4 text-slate-600" />,
          },
        ]
      : [];

    const b2cVsB2bData = kpis
      ? [
          {
            channel: 'B2C Retail',
            gmvInr: Number(((charts?.seriesInr.reduce((s: number, x: any) => s + x.b2cInr, 0)) || 0).toFixed(2)),
          },
          {
            channel: 'B2B Wholesale',
            gmvInr: Number(((charts?.seriesInr.reduce((s: number, x: any) => s + x.b2bInr, 0)) || 0).toFixed(2)),
          },
        ]
      : [];

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">{t('admin:reportsMgmt.dashboard.title')}</h2>
            <p className="text-xs text-slate-500">
              {dash?.lastUpdated
                ? `${t('admin:reportsMgmt.labels.lastUpdated')}: ${formatDateIST(dash.lastUpdated)}`
                : t('admin:reportsMgmt.dashboard.subtitle')}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {(['daily', 'weekly', 'monthly'] as const).map((g) => (
              <button
                key={g}
                onClick={() => {
                  setDraftFilters((s) => ({ ...s, granularity: g }));
                  setAppliedFilters((s) => ({ ...s, granularity: g }));
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold capitalize ${
                  appliedFilters.granularity === g ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {t(`admin:reportsMgmt.granularity.${g}`)}
              </button>
            ))}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setForceRefreshToken((n) => n + 1)}
              className="text-xs gap-1.5"
            >
              <RefreshCcw className="w-3.5 h-3.5" />
              {t('admin:reportsMgmt.actions.refresh')}
            </Button>
          </div>
        </div>

        {renderFilterBar('sales_analytics')}

        {dashboardQ.isLoading ? (
          <Card className="p-10 text-center text-xs text-slate-500">{t('admin:reportsMgmt.labels.loading')}</Card>
        ) : dashboardQ.isError ? (
          <Card className="p-8 text-center space-y-2">
            <p className="text-xs font-bold text-rose-600">{getApiError(dashboardQ.error)}</p>
            <Button size="sm" variant="outline" onClick={() => dashboardQ.refetch()}>
              {t('admin:reportsMgmt.actions.retry')}
            </Button>
          </Card>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {kpiCards.map((c) => (
                <Card
                  key={c.id}
                  onClick={() => onNavigateTab(c.targetTab)}
                  className="p-4 cursor-pointer hover:border-blue-300 hover:shadow-md transition-all"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{c.label}</span>
                    <span className={`p-1.5 rounded-lg ${c.tone}`}>{c.icon}</span>
                  </div>
                  <p className="text-xl font-extrabold text-slate-900 mt-2">{c.value}</p>
                  <p className="text-[11px] mt-1 font-medium text-slate-500">
                    {c.pct === null || c.pct === undefined
                      ? t('admin:reportsMgmt.labels.noPriorPeriod')
                      : `${c.pct >= 0 ? '+' : ''}${c.pct}% ${t('admin:reportsMgmt.labels.vsPrior')}`}
                  </p>
                </Card>
              ))}
            </div>

            {dash?.reconciliationNote && (
              <div className="px-4 py-2.5 rounded-xl bg-blue-50 border border-blue-100 text-xs text-blue-900 font-medium">
                {dash.reconciliationNote}
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.salesTrend')}</h3>
                <div className="h-64">
                  {charts?.seriesInr?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={charts.seriesInr}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                        <Legend />
                        <Area type="monotone" dataKey="b2cInr" name="B2C (₹)" stroke="#10b981" fill="#10b98133" />
                        <Area type="monotone" dataKey="b2bInr" name="B2B (₹)" stroke="#2563eb" fill="#2563eb33" />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.b2cVsB2b')}</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={b2cVsB2bData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="channel" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                      <Bar dataKey="gmvInr" name="GMV (₹)" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.revenueVsCommission')}</h3>
                <div className="h-64">
                  {charts?.seriesInr?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.seriesInr}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                        <Legend />
                        <Bar dataKey="revenueInr" name="Platform Revenue (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="commissionInr" name="Commission (₹)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.paymentMix')}</h3>
                <div className="h-64">
                  {charts?.paymentMethods?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={charts.paymentMethods} dataKey="amountInr" nameKey="mode" cx="50%" cy="50%" outerRadius={80} label>
                          {charts.paymentMethods.map((_: unknown, idx: number) => (
                            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.creditExposureSplit')}</h3>
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={charts?.creditExposureSplit || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="system" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                      <Legend />
                      <Bar dataKey="limitInr" name="Limit (₹)" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="outstandingInr" name="Outstanding (₹)" fill="#2563eb" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.registrations')}</h3>
                <div className="h-60">
                  {charts?.seriesInr?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.seriesInr}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="registrations" name={t('admin:reportsMgmt.labels.registrations')} fill="#06b6d4" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.retailerPerf')}</h3>
                <div className="h-60">
                  {charts?.retailerPerformance?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.retailerPerformance}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                        <Bar dataKey="salesInr" name="Sales (₹)" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.charts.geoBreakdown')}</h3>
                <div className="h-60">
                  {charts?.geographicSales?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.geographicSales}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="city" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(val: number) => `₹${Number(val || 0).toLocaleString('en-IN')}`} />
                        <Bar dataKey="salesInr" name="GMV (₹)" fill="#8b5cf6" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
                  )}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    );
  }

  if (tab === 'rep-customers') {
    return renderDynamicReportSection(t('admin:modules.rep-customers'), CUSTOMER_SUBREPORTS, custSub, setCustSub);
  }
  if (tab === 'rep-retailers') {
    return renderDynamicReportSection(t('admin:modules.rep-retailers'), RETAILER_SUBREPORTS, retSub, setRetSub);
  }
  if (tab === 'rep-wholesalers') {
    return renderDynamicReportSection(t('admin:modules.rep-wholesalers'), WHOLESALER_SUBREPORTS, wsSub, setWsSub);
  }
  if (tab === 'rep-financial') {
    return renderDynamicReportSection(t('admin:modules.rep-financial'), FINANCIAL_SUBREPORTS, finSub, setFinSub);
  }

  if (SINGLE_TAB_REPORT_MAP[tab]) {
    const title = t(`admin:modules.${tab}`);
    return renderDynamicReportSection(title);
  }

  if (tab === 'rep-custom-builder') {
    const categories = builderSchemaQ.data?.categories || [];
    const templates = builderSchemaQ.data?.templates || [];
    const currentCat = categories.find((c: any) => c.category === customCategory) || categories[0];

    const runPreview = async () => {
      try {
        setCustomBusy(true);
        const res = await api.post('/admin/reports-management/custom-builder/preview', {
          category: customCategory,
          selectedFields: customFields,
          sortBy: customSortBy,
          sortDir: customSortDir,
          filters: buildFilterQuery(appliedFilters),
        });
        setCustomPreviewData(res.data.data);
      } catch (err) {
        onNotify(getApiError(err));
      } finally {
        setCustomBusy(false);
      }
    };

    const saveTemplate = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!templateName.trim()) return;
      try {
        setCustomBusy(true);
        await api.post('/admin/reports-management/custom-builder/templates', {
          name: templateName.trim(),
          description: templateDesc.trim(),
          category: customCategory,
          selectedFields: customFields,
          sortBy: customSortBy,
          sortDir: customSortDir,
          filters: buildFilterQuery(appliedFilters),
          isShared: true,
        });
        setTemplateName('');
        setTemplateDesc('');
        queryClient.invalidateQueries({ queryKey: ['admin-rep', 'custom-schema'] });
        queryClient.invalidateQueries({ queryKey: ['admin-rep-sidebar-counts'] });
        onNotify(t('admin:reportsMgmt.messages.templateSaved'));
      } catch (err) {
        onNotify(getApiError(err));
      } finally {
        setCustomBusy(false);
      }
    };

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rep-custom-builder')}</h2>
            <p className="text-xs text-slate-500">{t('admin:reportsMgmt.builder.subtitle')}</p>
          </div>
          {currentCat?.reportKey && (
            <div className="flex gap-2">
              {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                <Button key={fmt} size="sm" variant="outline" onClick={() => triggerExportDownload(currentCat.reportKey, fmt)}>
                  <Download className="w-3.5 h-3.5 mr-1" /> {fmt.toUpperCase()}
                </Button>
              ))}
            </div>
          )}
        </div>

        <Card className="p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.builder.category')}</label>
              <select
                value={customCategory}
                onChange={(e) => {
                  const nextCat = e.target.value;
                  setCustomCategory(nextCat);
                  const found = categories.find((c: any) => c.category === nextCat);
                  if (found) setCustomFields(found.fields.slice(0, 5));
                }}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                {categories.map((c: any) => (
                  <option key={c.category} value={c.category}>
                    {c.category.toUpperCase()}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.builder.sortBy')}</label>
              <select
                value={customSortBy}
                onChange={(e) => setCustomSortBy(e.target.value)}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                {(currentCat?.fields || []).map((f: string) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.builder.sortDir')}</label>
              <select
                value={customSortDir}
                onChange={(e) => setCustomSortDir(e.target.value as 'asc' | 'desc')}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2 bg-white"
              >
                <option value="desc">DESC</option>
                <option value="asc">ASC</option>
              </select>
            </div>
          </div>

          <div>
            <p className="text-[11px] font-bold text-slate-600 mb-2">{t('admin:reportsMgmt.builder.fields')}</p>
            <div className="flex flex-wrap gap-2">
              {(currentCat?.fields || []).map((f: string) => {
                const checked = customFields.includes(f);
                return (
                  <label
                    key={f}
                    className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                      checked ? 'bg-blue-50 border-blue-300 text-blue-800 font-semibold' : 'bg-white border-slate-200 text-slate-600'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setCustomFields((prev) => (prev.includes(f) ? prev.filter((x) => x !== f) : [...prev, f]))
                      }
                    />
                    {f}
                  </label>
                );
              })}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <Button variant="primary" size="sm" disabled={customBusy} onClick={runPreview} className="gap-1.5">
              <Play className="w-3.5 h-3.5" />
              {t('admin:reportsMgmt.builder.runPreview')}
            </Button>
            <form onSubmit={saveTemplate} className="flex flex-wrap items-center gap-2">
              <input
                value={templateName}
                onChange={(e) => setTemplateName(e.target.value)}
                placeholder={t('admin:reportsMgmt.builder.templateNamePlaceholder')}
                className="text-xs border border-slate-200 rounded-lg px-3 py-1.5"
                required
              />
              <Button type="submit" size="sm" variant="outline" disabled={customBusy} className="gap-1">
                <Save className="w-3.5 h-3.5" />
                {t('admin:reportsMgmt.builder.saveTemplate')}
              </Button>
            </form>
          </div>
        </Card>

        {customPreviewData && (
          <Card className="overflow-hidden">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <h3 className="text-xs font-extrabold text-slate-800">
                {t('admin:reportsMgmt.builder.previewTitle')} ({customPreviewData.total})
              </h3>
            </div>
            {customPreviewData.rows?.length ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200">
                      {customPreviewData.columns.map((c: any) => (
                        <th key={c.key} className="px-4 py-2.5 font-bold text-slate-600">
                          {isHindi ? c.labelHi : c.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {customPreviewData.rows.map((r: any, i: number) => (
                      <tr key={i}>
                        {customPreviewData.columns.map((c: any) => (
                          <td key={c.key} className="px-4 py-2.5 whitespace-nowrap">
                            {renderCellValue(r[c.key], c.type)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="p-6">
                <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.empty.subtitle')} />
              </div>
            )}
          </Card>
        )}

        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.builder.savedTemplates')}</h3>
          {templates.length === 0 ? (
            <p className="text-xs text-slate-500">{t('admin:reportsMgmt.builder.noTemplates')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {templates.map((tpl: any) => (
                <div key={tpl._id} className="p-3 rounded-xl border border-slate-200 flex items-center justify-between gap-3">
                  <div>
                    <p className="text-xs font-extrabold text-slate-900">{tpl.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {tpl.category.toUpperCase()} • {tpl.selectedFields.join(', ')}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setCustomCategory(tpl.category);
                        setCustomFields(tpl.selectedFields || []);
                        setCustomSortBy(tpl.sortBy || '');
                        setCustomSortDir(tpl.sortDir || 'desc');
                      }}
                    >
                      {t('admin:reportsMgmt.actions.load')}
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        try {
                          await api.delete(`/admin/reports-management/custom-builder/templates/${tpl._id}`);
                          queryClient.invalidateQueries({ queryKey: ['admin-rep', 'custom-schema'] });
                          queryClient.invalidateQueries({ queryKey: ['admin-rep-sidebar-counts'] });
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (tab === 'rep-scheduled') {
    const schedules = scheduledQ.data?.items || [];

    const createSchedule = async (e: React.FormEvent) => {
      e.preventDefault();
      if (!schedName.trim()) return;
      try {
        setSchedBusy('create');
        const found = ALL_REPORT_OPTIONS.find((r) => r.key === schedReportKey);
        await api.post('/admin/reports-management/scheduled', {
          name: schedName.trim(),
          reportKey: schedReportKey,
          category: found?.category || 'financial',
          format: schedFormat,
          cadence: schedCadence,
          recipientEmails: schedEmail.trim() ? [schedEmail.trim()] : [],
          filters: buildFilterQuery(appliedFilters),
        });
        setSchedName('');
        setSchedEmail('');
        queryClient.invalidateQueries({ queryKey: ['admin-rep', 'scheduled'] });
        queryClient.invalidateQueries({ queryKey: ['admin-rep-sidebar-counts'] });
        onNotify(t('admin:reportsMgmt.messages.scheduleCreated'));
      } catch (err) {
        onNotify(getApiError(err));
      } finally {
        setSchedBusy(null);
      }
    };

    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rep-scheduled')}</h2>
          <p className="text-xs text-slate-500">{t('admin:reportsMgmt.scheduled.subtitle')}</p>
        </div>

        <Card className="p-4">
          <form onSubmit={createSchedule} className="grid grid-cols-1 md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.scheduled.name')}</label>
              <input
                value={schedName}
                onChange={(e) => setSchedName(e.target.value)}
                placeholder="Weekly GMV Summary"
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
                required
              />
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.scheduled.report')}</label>
              <select
                value={schedReportKey}
                onChange={(e) => setSchedReportKey(e.target.value)}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
              >
                {ALL_REPORT_OPTIONS.map((r) => (
                  <option key={r.key} value={r.key}>
                    {isHindi ? r.hi : r.en}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.scheduled.cadenceFormat')}</label>
              <div className="flex gap-1.5 mt-1">
                <select
                  value={schedCadence}
                  onChange={(e) => setSchedCadence(e.target.value as 'daily' | 'weekly' | 'monthly')}
                  className="w-1/2 text-xs border border-slate-200 rounded-lg px-2 py-2 bg-white"
                >
                  <option value="daily">Daily</option>
                  <option value="weekly">Weekly</option>
                  <option value="monthly">Monthly</option>
                </select>
                <select
                  value={schedFormat}
                  onChange={(e) => setSchedFormat(e.target.value as 'csv' | 'xlsx' | 'pdf')}
                  className="w-1/2 text-xs border border-slate-200 rounded-lg px-2 py-2 bg-white"
                >
                  <option value="xlsx">XLSX</option>
                  <option value="csv">CSV</option>
                  <option value="pdf">PDF</option>
                </select>
              </div>
            </div>
            <div>
              <label className="text-[11px] font-bold text-slate-600">{t('admin:reportsMgmt.scheduled.emailOptional')}</label>
              <input
                type="email"
                value={schedEmail}
                onChange={(e) => setSchedEmail(e.target.value)}
                placeholder="finance@rasahanhub.in"
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-2.5 py-2"
              />
            </div>
            <Button type="submit" variant="primary" size="sm" disabled={schedBusy === 'create'} className="gap-1.5 h-9">
              <Plus className="w-3.5 h-3.5" />
              {t('admin:reportsMgmt.scheduled.create')}
            </Button>
          </form>
        </Card>

        <Card className="overflow-hidden">
          {schedules.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.scheduled.empty')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.name')}</th>
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.report')}</th>
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.cadenceFormat')}</th>
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.deliveryStatus')}</th>
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.lastRun')}</th>
                    <th className="px-4 py-3 text-right">{t('admin:reportsMgmt.actions.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {schedules.map((s: any) => (
                    <tr key={s._id}>
                      <td className="px-4 py-3 font-bold text-slate-900">
                        {s.name}
                        <p className="text-[10px] font-normal text-slate-500">{s.scheduleRef}</p>
                      </td>
                      <td className="px-4 py-3">{s.reportKey}</td>
                      <td className="px-4 py-3 uppercase">
                        {s.cadence} • {s.format}
                      </td>
                      <td className="px-4 py-3">
                        <Badge
                          tone={
                            s.lastDeliveryStatus === 'delivered'
                              ? 'green'
                              : s.lastDeliveryStatus === 'failed'
                              ? 'red'
                              : 'amber'
                          }
                        >
                          {s.lastDeliveryStatus}
                        </Badge>
                        {s.lastError && <p className="text-[10px] text-amber-700 mt-0.5 max-w-xs">{s.lastError}</p>}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{s.lastRunAt ? formatDateIST(s.lastRunAt) : '—'}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={schedBusy === s._id}
                            onClick={async () => {
                              try {
                                setSchedBusy(s._id);
                                await api.post(`/admin/reports-management/scheduled/${s._id}/run`);
                                queryClient.invalidateQueries({ queryKey: ['admin-rep', 'scheduled'] });
                                queryClient.invalidateQueries({ queryKey: ['admin-rep', 'export-history'] });
                                onNotify(t('admin:reportsMgmt.messages.scheduleExecuted'));
                              } catch (err) {
                                onNotify(getApiError(err));
                              } finally {
                                setSchedBusy(null);
                              }
                            }}
                          >
                            <Play className="w-3 h-3 mr-1" />
                            {t('admin:reportsMgmt.scheduled.runNow')}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await api.patch(`/admin/reports-management/scheduled/${s._id}`, { isEnabled: !s.isEnabled });
                                queryClient.invalidateQueries({ queryKey: ['admin-rep', 'scheduled'] });
                              } catch (err) {
                                onNotify(getApiError(err));
                              }
                            }}
                          >
                            {s.isEnabled ? t('admin:reportsMgmt.actions.pause') : t('admin:reportsMgmt.actions.enable')}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (tab === 'rep-export-history') {
    const items = exportHistoryQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rep-export-history')}</h2>
            <p className="text-xs text-slate-500">{t('admin:reportsMgmt.history.subtitle')}</p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={histFormat}
              onChange={(e) => setHistFormat(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
            >
              <option value="all">{t('admin:reportsMgmt.history.allFormats')}</option>
              <option value="pdf">PDF</option>
              <option value="csv">CSV</option>
              <option value="xlsx">XLSX</option>
            </select>
            <select
              value={histStatus}
              onChange={(e) => setHistStatus(e.target.value)}
              className="text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 bg-white"
            >
              <option value="all">{t('admin:reportsMgmt.history.allStatuses')}</option>
              <option value="completed">completed</option>
              <option value="failed">failed</option>
              <option value="expired">expired</option>
            </select>
          </div>
        </div>

        <Card className="overflow-hidden">
          {items.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:reportsMgmt.empty.title')} description={t('admin:reportsMgmt.history.empty')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Export Ref</th>
                    <th className="px-4 py-3">{t('admin:reportsMgmt.scheduled.report')}</th>
                    <th className="px-4 py-3">Format</th>
                    <th className="px-4 py-3">Rows</th>
                    <th className="px-4 py-3">Size</th>
                    <th className="px-4 py-3">Requested By</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3 text-right">{t('admin:reportsMgmt.actions.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((job: any) => (
                    <tr key={job._id}>
                      <td className="px-4 py-3 font-mono font-bold text-slate-800">{job.exportRef}</td>
                      <td className="px-4 py-3">{job.reportName}</td>
                      <td className="px-4 py-3 uppercase font-bold">{job.format}</td>
                      <td className="px-4 py-3">{job.rowCount}</td>
                      <td className="px-4 py-3">{Math.max(1, Math.round((job.fileSizeBytes || 0) / 1024))} KB</td>
                      <td className="px-4 py-3">{job.requestedByName}</td>
                      <td className="px-4 py-3 text-slate-500">{formatDateIST(job.expiresAt)}</td>
                      <td className="px-4 py-3">
                        <Badge tone={job.isExpired ? 'red' : job.status === 'completed' ? 'green' : 'red'}>
                          {job.isExpired ? 'expired' : job.status}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1.5">
                          {job.status === 'completed' && !job.isExpired && (
                            <Button size="sm" variant="primary" onClick={() => downloadStoredExport(job)}>
                              <Download className="w-3 h-3 mr-1" />
                              {t('admin:reportsMgmt.actions.download')}
                            </Button>
                          )}
                          {(job.status === 'failed' || job.isExpired) && (
                            <Button size="sm" variant="outline" onClick={() => retryExportJob(job._id)}>
                              <RotateCcw className="w-3 h-3 mr-1" />
                              {t('admin:reportsMgmt.actions.retry')}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // rep-settings
  const currentSettings = settingsDraft || settingsQ.data?.settings;
  const auditItems = auditLogsQ.data?.items || [];

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rep-settings')}</h2>
        <p className="text-xs text-slate-500">{t('admin:reportsMgmt.settings.subtitle')}</p>
      </div>

      {currentSettings && (
        <Card className="p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-bold text-slate-700">{t('admin:reportsMgmt.settings.retentionDays')}</label>
              <input
                type="number"
                min={1}
                max={90}
                value={currentSettings.exportRetentionDays}
                onChange={(e) => setSettingsDraft({ ...currentSettings, exportRetentionDays: Number(e.target.value) })}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">{t('admin:reportsMgmt.settings.maxExportRows')}</label>
              <input
                type="number"
                min={100}
                max={50000}
                value={currentSettings.maxExportRows}
                onChange={(e) => setSettingsDraft({ ...currentSettings, maxExportRows: Number(e.target.value) })}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2"
              />
            </div>
            <div>
              <label className="text-xs font-bold text-slate-700">{t('admin:reportsMgmt.settings.cacheTtl')}</label>
              <input
                type="number"
                min={5}
                max={300}
                value={currentSettings.cacheTtlSeconds}
                onChange={(e) => setSettingsDraft({ ...currentSettings, cacheTtlSeconds: Number(e.target.value) })}
                className="w-full mt-1 text-xs border border-slate-200 rounded-lg px-3 py-2"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-5 pt-2">
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(currentSettings.enableDashboardCache)}
                onChange={(e) => setSettingsDraft({ ...currentSettings, enableDashboardCache: e.target.checked })}
              />
              {t('admin:reportsMgmt.settings.enableCache')}
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(currentSettings.maskSensitivePiiByDefault)}
                onChange={(e) => setSettingsDraft({ ...currentSettings, maskSensitivePiiByDefault: e.target.checked })}
              />
              {t('admin:reportsMgmt.settings.maskPii')}
            </label>
          </div>

          <div>
            <Button
              variant="primary"
              size="sm"
              disabled={savingSettings}
              onClick={async () => {
                try {
                  setSavingSettings(true);
                  const res = await api.put('/admin/reports-management/settings', {
                    defaultPageSize: Number(currentSettings.defaultPageSize || 25),
                    exportRetentionDays: Number(currentSettings.exportRetentionDays),
                    maxExportRows: Number(currentSettings.maxExportRows),
                    enableDashboardCache: Boolean(currentSettings.enableDashboardCache),
                    cacheTtlSeconds: Number(currentSettings.cacheTtlSeconds),
                    autoCleanupExpiredExports: Boolean(currentSettings.autoCleanupExpiredExports),
                    maskSensitivePiiByDefault: Boolean(currentSettings.maskSensitivePiiByDefault),
                  });
                  setSettingsDraft(res.data.data.settings);
                  queryClient.invalidateQueries({ queryKey: ['admin-rep', 'settings'] });
                  onNotify(t('admin:reportsMgmt.messages.settingsSaved'));
                } catch (err) {
                  onNotify(getApiError(err));
                } finally {
                  setSavingSettings(false);
                }
              }}
            >
              <Save className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:reportsMgmt.actions.saveSettings')}
            </Button>
          </div>
        </Card>
      )}

      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-extrabold text-slate-900">{t('admin:reportsMgmt.settings.auditLogs')}</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Report</th>
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Summary</th>
                <th className="px-3 py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditItems.map((a: any) => (
                <tr key={a._id}>
                  <td className="px-3 py-2 font-bold text-slate-800">{a.action}</td>
                  <td className="px-3 py-2">{a.reportKey}</td>
                  <td className="px-3 py-2">{a.actorName}</td>
                  <td className="px-3 py-2 text-slate-600">{a.summary}</td>
                  <td className="px-3 py-2 text-slate-500">{formatDateIST(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
