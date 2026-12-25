import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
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
import {
  AlertTriangle,
  BarChart3,
  CalendarClock,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings2,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { useLanguage } from '../../../hooks/useLanguage';

export type ReportSubmenuMode =
  | 'reports_dashboard'
  | 'reports_sales'
  | 'reports_retailers'
  | 'reports_products'
  | 'reports_orders'
  | 'reports_inventory'
  | 'reports_credit'
  | 'reports_outstanding'
  | 'reports_collections'
  | 'reports_commission'
  | 'reports_settlements'
  | 'reports_gst'
  | 'reports_custom'
  | 'reports_scheduled'
  | 'reports_exports'
  | 'reports_settings';

type ReportApiType =
  | 'sales'
  | 'retailer_sales'
  | 'product_sales'
  | 'purchase_orders'
  | 'inventory'
  | 'credit'
  | 'outstanding'
  | 'collections'
  | 'commission'
  | 'settlements'
  | 'gst';

const SUBMENU_TABS: Array<{ id: ReportSubmenuMode; apiType?: ReportApiType; en: string; hi: string }> = [
  { id: 'reports_dashboard', en: 'Reports Dashboard', hi: 'रिपोर्ट डैशबोर्ड' },
  { id: 'reports_sales', apiType: 'sales', en: 'Sales Reports', hi: 'बिक्री रिपोर्ट' },
  { id: 'reports_retailers', apiType: 'retailer_sales', en: 'Retailer-Wise Sales', hi: 'खुदरा-वार बिक्री' },
  { id: 'reports_products', apiType: 'product_sales', en: 'Product-Wise Sales', hi: 'उत्पाद-वार बिक्री' },
  { id: 'reports_orders', apiType: 'purchase_orders', en: 'Purchase Orders', hi: 'परचेज़ ऑर्डर' },
  { id: 'reports_inventory', apiType: 'inventory', en: 'Inventory Reports', hi: 'इन्वेंट्री रिपोर्ट' },
  { id: 'reports_credit', apiType: 'credit', en: 'Credit Reports', hi: 'क्रेडिट रिपोर्ट' },
  { id: 'reports_outstanding', apiType: 'outstanding', en: 'Outstanding', hi: 'बकाया रिपोर्ट' },
  { id: 'reports_collections', apiType: 'collections', en: 'Collections', hi: 'वसूली रिपोर्ट' },
  { id: 'reports_commission', apiType: 'commission', en: 'Commission', hi: 'कमीशन रिपोर्ट' },
  { id: 'reports_settlements', apiType: 'settlements', en: 'Settlements', hi: 'सेटलमेंट रिपोर्ट' },
  { id: 'reports_gst', apiType: 'gst', en: 'GST Reports', hi: 'जीएसटी रिपोर्ट' },
  { id: 'reports_custom', en: 'Custom Reports', hi: 'कस्टम रिपोर्ट' },
  { id: 'reports_scheduled', en: 'Scheduled Reports', hi: 'शेड्यूल्ड रिपोर्ट' },
  { id: 'reports_exports', en: 'Export History', hi: 'निर्यात इतिहास' },
  { id: 'reports_settings', en: 'Report Settings', hi: 'रिपोर्ट सेटिंग्स' },
];

const MODE_TO_API: Partial<Record<ReportSubmenuMode, ReportApiType>> = {
  reports_sales: 'sales',
  reports_retailers: 'retailer_sales',
  reports_products: 'product_sales',
  reports_orders: 'purchase_orders',
  reports_inventory: 'inventory',
  reports_credit: 'credit',
  reports_outstanding: 'outstanding',
  reports_collections: 'collections',
  reports_commission: 'commission',
  reports_settlements: 'settlements',
  reports_gst: 'gst',
};

const SUB_VIEWS: Partial<Record<ReportApiType, Array<{ id: string; en: string; hi: string }>>> = {
  purchase_orders: [
    { id: 'all', en: 'All POs', hi: 'सभी ऑर्डर' },
    { id: 'pending_acceptance', en: 'Pending Acceptance', hi: 'लंबित स्वीकृति' },
    { id: 'accepted', en: 'Accepted', hi: 'स्वीकृत' },
    { id: 'processing', en: 'Processing', hi: 'प्रोसेसिंग' },
    { id: 'packed', en: 'Packed', hi: 'पैक्ड' },
    { id: 'dispatched', en: 'Dispatched', hi: 'डिस्पैच्ड' },
    { id: 'delivered', en: 'Delivered', hi: 'डिलीवर' },
    { id: 'partially_delivered', en: 'Partially Delivered', hi: 'आंशिक डिलीवरी' },
    { id: 'cancelled', en: 'Cancelled', hi: 'रद्द' },
    { id: 'returns', en: 'Return Orders', hi: 'वापसी ऑर्डर' },
  ],
  inventory: [
    { id: 'current_stock', en: 'Current Stock', hi: 'वर्तमान स्टॉक' },
    { id: 'warehouse_wise', en: 'Warehouse-Wise', hi: 'गोदाम-वार' },
    { id: 'stock_in', en: 'Stock In', hi: 'स्टॉक इन' },
    { id: 'stock_out', en: 'Stock Out', hi: 'स्टॉक आउट' },
    { id: 'stock_adjustments', en: 'Adjustments', hi: 'समायोजन' },
    { id: 'stock_transfers', en: 'Transfers', hi: 'स्थानांतरण' },
    { id: 'low_stock', en: 'Low Stock', hi: 'कम स्टॉक' },
    { id: 'out_of_stock', en: 'Out of Stock', hi: 'स्टॉक समाप्त' },
    { id: 'expiring', en: 'Expiring Soon', hi: 'शीघ्र समाप्त' },
    { id: 'expired', en: 'Expired', hi: 'समाप्त' },
    { id: 'movement_history', en: 'Movement Ledger', hi: 'मूवमेंट बही' },
  ],
  credit: [
    { id: 'retailer_wise', en: 'Retailer-Wise Credit', hi: 'खुदरा-वार क्रेडिट' },
    { id: 'credit_issued', en: 'Credit Issued', hi: 'जारी क्रेडिट' },
    { id: 'repayments', en: 'All Repayments', hi: 'सभी चुकौती' },
    { id: 'partial_repayments', en: 'Partial Repayments', hi: 'आंशिक चुकौती' },
    { id: 'full_repayments', en: 'Full Repayments', hi: 'पूर्ण चुकौती' },
    { id: 'adjustments', en: 'Adjustments', hi: 'समायोजन' },
  ],
  gst: [
    { id: 'sales_register', en: 'Sales & Invoice Register', hi: 'बिक्री और चालान रजिस्टर' },
    { id: 'credit_notes', en: 'Credit Note Register', hi: 'क्रेडिट नोट रजिस्टर' },
    { id: 'debit_notes', en: 'Debit Note Register', hi: 'डेबिट नोट रजिस्टर' },
    { id: 'hsn_summary', en: 'HSN / SAC Summary', hi: 'HSN / SAC सारांश' },
    { id: 'tax_rate_wise', en: 'Tax Rate-Wise Sales', hi: 'कर दर-वार बिक्री' },
    { id: 'place_of_supply', en: 'Place-of-Supply Summary', hi: 'आपूर्ति स्थान सारांश' },
  ],
};

const CHART_COLORS = ['#1d4ed8', '#059669', '#d97706', '#7c3aed', '#0284c7', '#dc2626', '#0d9488'];

function fmtInr(paise?: unknown): string {
  const n = Number(paise || 0);
  return `₹${(n / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: unknown): string {
  if (!d) return '—';
  const dt = new Date(String(d));
  return Number.isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

interface FilterState {
  range: string;
  from: string;
  to: string;
  retailerId: string;
  retailerScope: string;
  pincode: string;
  city: string;
  state: string;
  warehouseId: string;
  categoryId: string;
  brand: string;
  productId: string;
  sku: string;
  paymentStatus: string;
  paymentMethod: string;
  orderStatus: string;
  invoiceStatus: string;
  settlementStatus: string;
  commissionStatus: string;
  creditStatus: string;
  promotionType: string;
  subReport: string;
  search: string;
  page: number;
  limit: number;
  sortBy: string;
  sortDir: 'asc' | 'desc';
}

const DEFAULT_FILTERS: FilterState = {
  range: 'last_30_days',
  from: '',
  to: '',
  retailerId: '',
  retailerScope: '',
  pincode: '',
  city: '',
  state: '',
  warehouseId: '',
  categoryId: '',
  brand: '',
  productId: '',
  sku: '',
  paymentStatus: '',
  paymentMethod: '',
  orderStatus: '',
  invoiceStatus: '',
  settlementStatus: '',
  commissionStatus: '',
  creditStatus: '',
  promotionType: '',
  subReport: '',
  search: '',
  page: 1,
  limit: 25,
  sortBy: '',
  sortDir: 'desc',
};

export function WholesalerReportsModule({
  mode,
  onNavigateTab,
  notify,
}: {
  mode: ReportSubmenuMode;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [exportingFmt, setExportingFmt] = useState<string>('');
  const [drillModal, setDrillModal] = useState<{
    targetType: 'order' | 'retailer' | 'product' | 'invoice' | 'settlement' | 'credit';
    targetId: string;
  } | null>(null);

  // Custom report builder state
  const [customForm, setCustomForm] = useState({
    id: '',
    name: '',
    description: '',
    reportType: 'sales' as ReportApiType,
    selectedFields: ['orderId', 'orderDate', 'retailerName', 'finalInvoiceAmountPaise', 'paymentReceivedPaise', 'orderStatus'],
    groupBy: 'none',
    sortBy: '',
    sortDir: 'desc' as 'asc' | 'desc',
  });
  const [customRunResult, setCustomRunResult] = useState<Record<string, unknown> | null>(null);

  // Schedule form state
  const [schedForm, setSchedForm] = useState({
    name: '',
    reportKey: 'sales' as ReportApiType,
    format: 'pdf' as 'pdf' | 'csv' | 'xlsx',
    cadence: 'weekly' as 'daily' | 'weekly' | 'monthly' | 'financial_year',
    deliveryTime: '08:00',
    timezone: 'Asia/Kolkata',
    recipientEmails: '',
  });

  // Settings draft state
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown> | null>(null);

  const queryParams = useMemo(() => {
    const obj: Record<string, string> = {};
    Object.entries(filters).forEach(([k, v]) => {
      if (v !== '' && v !== undefined && v !== null) obj[k] = String(v);
    });
    return new URLSearchParams(obj).toString();
  }, [filters]);

  const activeApiType = MODE_TO_API[mode];

  const { data: filterOpts } = useQuery({
    queryKey: ['ws-reports', 'filter-options'],
    queryFn: async () => (await api.get('/wholesalers/reports/filter-options')).data.data,
  });

  const { data: dashboardData, isFetching: dashLoading } = useQuery({
    queryKey: ['ws-reports', 'dashboard', queryParams],
    enabled: mode === 'reports_dashboard',
    queryFn: async () => (await api.get(`/wholesalers/reports/dashboard?${queryParams}`)).data.data,
  });

  const apiEndpointMap: Record<ReportApiType, string> = {
    sales: 'sales',
    retailer_sales: 'retailer-sales',
    product_sales: 'product-sales',
    purchase_orders: 'purchase-orders',
    inventory: 'inventory',
    credit: 'credit',
    outstanding: 'outstanding',
    collections: 'collections',
    commission: 'commission',
    settlements: 'settlements',
    gst: 'gst',
  };

  const { data: reportData, isFetching: repLoading, error: repError } = useQuery({
    queryKey: ['ws-reports', activeApiType, queryParams],
    enabled: Boolean(activeApiType),
    queryFn: async () =>
      (await api.get(`/wholesalers/reports/${apiEndpointMap[activeApiType!]}?${queryParams}`)).data.data,
  });

  const { data: drillData, isFetching: drillLoading } = useQuery({
    queryKey: ['ws-reports', 'drilldown', drillModal?.targetType, drillModal?.targetId],
    enabled: Boolean(drillModal),
    queryFn: async () =>
      (
        await api.get(
          `/wholesalers/reports/drilldown?targetType=${drillModal!.targetType}&targetId=${encodeURIComponent(
            drillModal!.targetId
          )}`
        )
      ).data.data,
  });

  const { data: customTemplates = [] } = useQuery({
    queryKey: ['ws-reports', 'custom'],
    enabled: mode === 'reports_custom',
    queryFn: async () => (await api.get('/wholesalers/reports/custom')).data.data,
  });

  const { data: scheduledList = [] } = useQuery({
    queryKey: ['ws-reports', 'schedule'],
    enabled: mode === 'reports_scheduled',
    queryFn: async () => (await api.get('/wholesalers/reports/schedule')).data.data,
  });

  const { data: exportsRes } = useQuery({
    queryKey: ['ws-reports', 'exports'],
    enabled: mode === 'reports_exports',
    queryFn: async () => (await api.get('/wholesalers/reports/exports?limit=30')).data.data,
  });

  const { data: settingsRes } = useQuery({
    queryKey: ['ws-reports', 'settings'],
    enabled: mode === 'reports_settings',
    queryFn: async () => (await api.get('/wholesalers/reports/settings')).data.data,
  });

  const effectiveSettings = settingsDraft || settingsRes?.settings || {};

  const handleDirectDownload = async (rType: ReportApiType, format: 'pdf' | 'csv' | 'xlsx') => {
    try {
      setExportingFmt(format);
      const endpoint = apiEndpointMap[rType];
      const qs = new URLSearchParams({
        ...Object.fromEntries(new URLSearchParams(queryParams)),
        format,
        lang: isHindi ? 'hi' : 'en',
      }).toString();
      const resp = await fetch(`${api.defaults.baseURL}/wholesalers/reports/${endpoint}?${qs}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.message || `Export failed (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-${rType}.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      await qc.invalidateQueries({ queryKey: ['ws-reports', 'exports'] });
      notify(isHindi ? `${format.toUpperCase()} रिपोर्ट डाउनलोड हुई` : `${format.toUpperCase()} report downloaded`);
    } catch (err) {
      notify(err instanceof Error ? err.message : getApiError(err));
    } finally {
      setExportingFmt('');
    }
  };

  const handleQueueExport = async (rType: ReportApiType, format: 'pdf' | 'csv' | 'xlsx') => {
    try {
      await api.post('/wholesalers/reports/export', {
        reportType: rType,
        format,
        language: isHindi ? 'hi' : 'en',
        filters: Object.fromEntries(new URLSearchParams(queryParams)),
      });
      await qc.invalidateQueries({ queryKey: ['ws-reports', 'exports'] });
      notify(isHindi ? 'निर्यात जॉब सफलतापूर्वक कतार में जोड़ी गई' : 'Background export generated and saved to Export History');
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleDownloadJob = async (exportId: string, fileName: string) => {
    try {
      const resp = await fetch(`${api.defaults.baseURL}/wholesalers/reports/exports/${exportId}/download`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!resp.ok) {
        const errJson = await resp.json().catch(() => ({}));
        throw new Error(errJson.message || `Download blocked (${resp.status})`);
      }
      const blob = await resp.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = fileName || `export-${exportId}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : getApiError(err));
    }
  };

  const navigateWithFilter = (nextTab: ReportSubmenuMode, patch: Partial<FilterState>) => {
    setFilters((prev) => ({ ...prev, ...patch, page: 1 }));
    onNavigateTab(nextTab);
  };

  const openRowDrilldown = (row: Record<string, unknown>, rType: ReportApiType) => {
    const id = String(row._id || '');
    if (!id) return;
    if (rType === 'sales' || rType === 'purchase_orders' || rType === 'commission') {
      setDrillModal({ targetType: 'order', targetId: String(row.orderId || id) });
    } else if (rType === 'retailer_sales') {
      setDrillModal({ targetType: 'retailer', targetId: String(row.retailerId || id) });
    } else if (rType === 'product_sales' || rType === 'inventory') {
      setDrillModal({ targetType: 'product', targetId: String(row.productId || id.split(':')[0]) });
    } else if (rType === 'credit') {
      setDrillModal({ targetType: 'credit', targetId: String(row.retailerId || id) });
    } else if (rType === 'settlements') {
      setDrillModal({ targetType: 'settlement', targetId: id });
    } else if (rType === 'gst' || rType === 'outstanding') {
      if (row.receivableType === 'credit_ledger') {
        setDrillModal({ targetType: 'credit', targetId: String(row.retailerId || id.replace('cr:', '')) });
      } else {
        setDrillModal({ targetType: 'invoice', targetId: id });
      }
    }
  };

  const formatCellDisplay = (val: unknown, colType?: string) => {
    if (val === undefined || val === null || val === '') return '—';
    if (colType === 'currency_paise') return fmtInr(val);
    if (colType === 'date') return fmtDate(val);
    if (colType === 'status') {
      const s = String(val).replace(/_/g, ' ');
      const good = ['paid', 'delivered', 'completed', 'settled', 'verified', 'healthy', 'active', 'approved', 'posted'].includes(String(val).toLowerCase());
      const bad = ['cancelled', 'rejected', 'overdue', 'out_of_stock', 'failed', 'blocked'].includes(String(val).toLowerCase());
      return (
        <span
          className={`inline-flex px-2 py-0.5 rounded-full text-[11px] font-bold capitalize border ${
            good
              ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
              : bad
                ? 'bg-rose-50 text-rose-700 border-rose-200'
                : 'bg-amber-50 text-amber-800 border-amber-200'
          }`}
        >
          {s}
        </span>
      );
    }
    return String(val);
  };

  // ==================== REUSABLE SUBMENU NAVIGATION CHIPS + FILTER BAR ====================
  const renderFilterBar = (showSubReportChips = true) => {
    const subChips = activeApiType ? SUB_VIEWS[activeApiType] : undefined;
    return (
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Filter className="w-4 h-4 text-blue-600" />
            <select
              aria-label="Date Range"
              value={filters.range}
              onChange={(e) => setFilters((p) => ({ ...p, range: e.target.value, page: 1 }))}
              className="h-9 px-3 rounded-xl border border-slate-200 bg-slate-50 font-semibold"
            >
              <option value="today">{isHindi ? 'आज' : 'Today'}</option>
              <option value="yesterday">{isHindi ? 'कल' : 'Yesterday'}</option>
              <option value="last_7_days">{isHindi ? 'पिछले 7 दिन' : 'Last 7 Days'}</option>
              <option value="last_30_days">{isHindi ? 'पिछले 30 दिन' : 'Last 30 Days'}</option>
              <option value="this_month">{isHindi ? 'इस महीने' : 'This Month'}</option>
              <option value="previous_month">{isHindi ? 'पिछला महीना' : 'Previous Month'}</option>
              <option value="current_fy">{isHindi ? 'चालू वित्त वर्ष' : 'Current Financial Year'}</option>
              <option value="previous_fy">{isHindi ? 'पिछला वित्त वर्ष' : 'Previous Financial Year'}</option>
              <option value="custom">{isHindi ? 'कस्टम तिथि' : 'Custom Date Range'}</option>
              <option value="all">{isHindi ? 'सभी अवधि' : 'All Time'}</option>
            </select>
            {filters.range === 'custom' && (
              <>
                <input
                  type="date"
                  value={filters.from}
                  onChange={(e) => setFilters((p) => ({ ...p, from: e.target.value, page: 1 }))}
                  className="h-9 px-2.5 rounded-xl border border-slate-200"
                />
                <input
                  type="date"
                  value={filters.to}
                  onChange={(e) => setFilters((p) => ({ ...p, to: e.target.value, page: 1 }))}
                  className="h-9 px-2.5 rounded-xl border border-slate-200"
                />
              </>
            )}
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
              <input
                placeholder={isHindi ? 'खोजें (ऑर्डर, चालान, SKU, खुदरा)...' : 'Search order, invoice, SKU, retailer...'}
                value={filters.search}
                onChange={(e) => setFilters((p) => ({ ...p, search: e.target.value, page: 1 }))}
                className="h-9 pl-8 pr-3 rounded-xl border border-slate-200 w-56"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 font-bold text-slate-700 hover:bg-slate-50"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-600" />
              {isHindi ? (showAdvanced ? 'फ़िल्टर छुपाएँ' : 'उन्नत फ़िल्टर') : showAdvanced ? 'Hide Filters' : 'More Filters'}
            </button>
            <button
              type="button"
              onClick={() => setFilters(DEFAULT_FILTERS)}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl border border-slate-200 font-bold text-slate-600 hover:bg-slate-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {isHindi ? 'रीसेट' : 'Clear Filters'}
            </button>
            <button
              type="button"
              onClick={() => {
                setFilters((p) => ({ ...p, fresh: true }));
                qc.invalidateQueries({ queryKey: ['ws-reports'] });
              }}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {isHindi ? 'लाइव रीफ़्रेश' : 'Refresh'}
            </button>
          </div>
        </div>

        {showAdvanced && (
          <div className="grid sm:grid-cols-3 lg:grid-cols-6 gap-2 pt-2 border-t border-slate-100 text-xs">
            <select
              value={filters.retailerId}
              onChange={(e) => setFilters((p) => ({ ...p, retailerId: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी खुदरा विक्रेता' : 'All Retailers'}</option>
              {(filterOpts?.retailers || []).map((r: { id: string; businessName: string }) => (
                <option key={r.id} value={r.id}>{r.businessName}</option>
              ))}
            </select>
            <select
              value={filters.retailerScope}
              onChange={(e) => setFilters((p) => ({ ...p, retailerScope: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'खुदरा स्थिति' : 'Retailer Status'}</option>
              <option value="active">{isHindi ? 'सक्रिय' : 'Active Retailers'}</option>
              <option value="inactive">{isHindi ? 'निष्क्रिय' : 'Inactive Retailers'}</option>
              <option value="approved">{isHindi ? 'स्वीकृत' : 'Approved Retailers'}</option>
            </select>
            <select
              value={filters.warehouseId}
              onChange={(e) => setFilters((p) => ({ ...p, warehouseId: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी गोदाम' : 'All Warehouses'}</option>
              {(filterOpts?.warehouses || []).map((w: { id: string; name: string }) => (
                <option key={w.id} value={w.id}>{w.name}</option>
              ))}
            </select>
            <select
              value={filters.categoryId}
              onChange={(e) => setFilters((p) => ({ ...p, categoryId: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
              {(filterOpts?.categories || []).map((c: { id: string; name: string }) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
            <select
              value={filters.brand}
              onChange={(e) => setFilters((p) => ({ ...p, brand: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
              {(filterOpts?.brands || []).map((b: string) => (
                <option key={b} value={b}>{b}</option>
              ))}
            </select>
            <select
              value={filters.productId}
              onChange={(e) => setFilters((p) => ({ ...p, productId: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी उत्पाद' : 'All Products'}</option>
              {(filterOpts?.products || []).map((p: { id: string; name: string; sku: string }) => (
                <option key={p.id} value={p.id}>{p.name} ({p.sku})</option>
              ))}
            </select>
            <input
              placeholder={isHindi ? 'शहर (City)' : 'City'}
              value={filters.city}
              onChange={(e) => setFilters((p) => ({ ...p, city: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200"
            />
            <input
              maxLength={6}
              placeholder={isHindi ? 'पिन कोड (PIN)' : 'PIN Code'}
              value={filters.pincode}
              onChange={(e) => setFilters((p) => ({ ...p, pincode: e.target.value.replace(/\D/g, ''), page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 font-mono"
            />
            <select
              value={filters.paymentStatus}
              onChange={(e) => setFilters((p) => ({ ...p, paymentStatus: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी भुगतान स्थिति' : 'All Payment Status'}</option>
              <option value="paid">Paid</option>
              <option value="unpaid">Unpaid</option>
              <option value="partially_paid">Partially Paid</option>
              <option value="overdue">Overdue</option>
              <option value="pending_verification">Pending Verification</option>
              <option value="refunded">Refunded</option>
            </select>
            <select
              value={filters.orderStatus}
              onChange={(e) => setFilters((p) => ({ ...p, orderStatus: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी ऑर्डर स्थिति' : 'All Order Status'}</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="processing">Processing</option>
              <option value="packed">Packed</option>
              <option value="dispatched">Dispatched</option>
              <option value="delivered">Delivered</option>
              <option value="partially_delivered">Partially Delivered</option>
              <option value="cancelled">Cancelled</option>
            </select>
            <select
              value={filters.paymentMethod}
              onChange={(e) => setFilters((p) => ({ ...p, paymentMethod: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी भुगतान माध्यम' : 'All Payment Methods'}</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="netbanking">Bank Transfer / Netbanking</option>
              <option value="cash">Cash</option>
              <option value="gateway">Online Gateway</option>
              <option value="supplier_credit">Supplier Credit</option>
            </select>
            <select
              value={filters.promotionType}
              onChange={(e) => setFilters((p) => ({ ...p, promotionType: e.target.value, page: 1 }))}
              className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white"
            >
              <option value="">{isHindi ? 'सभी प्रमोशन प्रकार' : 'All Promotion Types'}</option>
              <option value="any">{isHindi ? 'कोई भी प्रमोशन' : 'Any Promotion'}</option>
              <option value="coupon">Coupon</option>
              <option value="bulk_offer">Bulk Offer</option>
              <option value="flash_sale">Flash Sale</option>
              <option value="category_offer">Category Offer</option>
            </select>
          </div>
        )}

        {showSubReportChips && subChips && (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
            {subChips.map((sc) => {
              const active = (filters.subReport || subChips[0].id) === sc.id;
              return (
                <button
                  key={sc.id}
                  type="button"
                  onClick={() => setFilters((p) => ({ ...p, subReport: sc.id, page: 1 }))}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                    active ? 'bg-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {isHindi ? sc.hi : sc.en}
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  };

  // ==================== MAIN MODULE SHELL ====================
  return (
    <div className="space-y-5">
      {/* Horizontal Quick Submenu Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2.5 flex flex-wrap gap-1.5">
        {SUBMENU_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setFilters((p) => ({ ...p, subReport: '', page: 1 }));
              onNavigateTab(t.id);
            }}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              mode === t.id
                ? 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isHindi ? t.hi : t.en}
          </button>
        ))}
      </div>

      {/* ==================== 1. REPORTS DASHBOARD (21 KPIs + 12 CHARTS) ==================== */}
      {mode === 'reports_dashboard' && (
        <div className="space-y-5">
          {renderFilterBar(false)}

          {dashboardData && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 px-1">
              <span>{isHindi ? 'लागू फ़िल्टर:' : 'Applied Filters:'} <b className="text-slate-700">{dashboardData.appliedFiltersSummary}</b></span>
              <span>{isHindi ? 'अपडेट समय:' : 'Generated At:'} <b className="text-slate-700">{fmtDate(dashboardData.generatedAt)}</b></span>
            </div>
          )}

          {/* 21 Live KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            {[
              { l: isHindi ? 'कुल बिक्री' : 'Total Sales', v: fmtInr(dashboardData?.kpis?.totalSalesPaise), tab: 'reports_sales' as ReportSubmenuMode },
              { l: isHindi ? 'आज की बिक्री' : "Today's Sales", v: fmtInr(dashboardData?.kpis?.todaySalesPaise), tab: 'reports_sales' as ReportSubmenuMode, patch: { range: 'today' } },
              { l: isHindi ? 'मासिक बिक्री' : 'Monthly Sales', v: fmtInr(dashboardData?.kpis?.monthlySalesPaise), tab: 'reports_sales' as ReportSubmenuMode, patch: { range: 'this_month' } },
              { l: isHindi ? 'कुल ऑर्डर' : 'Total Orders', v: dashboardData?.kpis?.totalOrders ?? 0, tab: 'reports_orders' as ReportSubmenuMode },
              { l: isHindi ? 'पूर्ण ऑर्डर' : 'Completed Orders', v: dashboardData?.kpis?.completedOrders ?? 0, tab: 'reports_orders' as ReportSubmenuMode, patch: { subReport: 'delivered' } },
              { l: isHindi ? 'लंबित ऑर्डर' : 'Pending Orders', v: dashboardData?.kpis?.pendingOrders ?? 0, tab: 'reports_orders' as ReportSubmenuMode, patch: { subReport: 'pending_acceptance' } },
              { l: isHindi ? 'रद्द ऑर्डर' : 'Cancelled Orders', v: dashboardData?.kpis?.cancelledOrders ?? 0, tab: 'reports_orders' as ReportSubmenuMode, patch: { subReport: 'cancelled' } },
              { l: isHindi ? 'कुल खुदरा विक्रेता' : 'Total Retailers', v: dashboardData?.kpis?.totalRetailers ?? 0, tab: 'reports_retailers' as ReportSubmenuMode },
              { l: isHindi ? 'सक्रिय खुदरा विक्रेता' : 'Active Retailers', v: dashboardData?.kpis?.activeRetailers ?? 0, tab: 'reports_retailers' as ReportSubmenuMode, patch: { retailerScope: 'active' } },
              { l: isHindi ? 'स्वीकृत उत्पाद' : 'Total Products', v: dashboardData?.kpis?.totalProducts ?? 0, tab: 'reports_products' as ReportSubmenuMode },
              { l: isHindi ? 'कुल इन्वेंट्री मूल्य' : 'Inventory Value', v: fmtInr(dashboardData?.kpis?.totalInventoryValuePaise), tab: 'reports_inventory' as ReportSubmenuMode },
              { l: isHindi ? 'कम स्टॉक उत्पाद' : 'Low Stock Products', v: dashboardData?.kpis?.lowStockProducts ?? 0, tab: 'reports_inventory' as ReportSubmenuMode, patch: { subReport: 'low_stock' } },
              { l: isHindi ? 'स्टॉक समाप्त' : 'Out-of-Stock Products', v: dashboardData?.kpis?.outOfStockProducts ?? 0, tab: 'reports_inventory' as ReportSubmenuMode, patch: { subReport: 'out_of_stock' } },
              { l: isHindi ? 'जारी क्रेडिट' : 'Total Credit Issued', v: fmtInr(dashboardData?.kpis?.totalCreditIssuedPaise), tab: 'reports_credit' as ReportSubmenuMode },
              { l: isHindi ? 'कुल बकाया' : 'Total Outstanding', v: fmtInr(dashboardData?.kpis?.totalOutstandingPaise), tab: 'reports_outstanding' as ReportSubmenuMode },
              { l: isHindi ? 'अतिदेय राशि' : 'Overdue Amount', v: fmtInr(dashboardData?.kpis?.overdueAmountPaise), tab: 'reports_outstanding' as ReportSubmenuMode },
              { l: isHindi ? 'सत्यापित वसूली' : 'Total Collections', v: fmtInr(dashboardData?.kpis?.totalCollectionsPaise), tab: 'reports_collections' as ReportSubmenuMode },
              { l: isHindi ? 'प्लेटफ़ॉर्म कमीशन' : 'Platform Commission', v: fmtInr(dashboardData?.kpis?.platformCommissionPaise), tab: 'reports_commission' as ReportSubmenuMode },
              { l: isHindi ? 'लंबित सेटलमेंट' : 'Pending Settlement', v: fmtInr(dashboardData?.kpis?.pendingSettlementPaise), tab: 'reports_settlements' as ReportSubmenuMode },
              { l: isHindi ? 'पूर्ण सेटलमेंट' : 'Completed Settlement', v: fmtInr(dashboardData?.kpis?.completedSettlementPaise), tab: 'reports_settlements' as ReportSubmenuMode },
              { l: isHindi ? 'शुद्ध जीएसटी सारांश' : 'Applicable GST Net', v: fmtInr(dashboardData?.kpis?.applicableGstSummary?.netGstPaise), tab: 'reports_gst' as ReportSubmenuMode },
            ].map((card) => (
              <button
                key={card.l}
                type="button"
                onClick={() => navigateWithFilter(card.tab, card.patch || {})}
                className="text-left p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-xs hover:border-blue-400 hover:shadow-md transition group"
              >
                <div className="text-[11px] font-bold text-slate-500 flex items-center justify-between gap-1">
                  <span className="truncate">{card.l}</span>
                  <ExternalLink className="w-3 h-3 text-slate-300 group-hover:text-blue-600 shrink-0" />
                </div>
                <div className="text-base font-black text-slate-900 mt-1">{dashLoading ? '…' : card.v}</div>
              </button>
            ))}
          </div>

          {/* 12 Interactive Recharts Analytics Cards */}
          <div className="grid lg:grid-cols-2 gap-4">
            {/* 1. Daily Sales Trend */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '1. दैनिक बिक्री रुझान' : '1. Daily Sales Trend'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_sales', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'रिपोर्ट खोलें →' : 'Open Sales →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dashboardData?.charts?.dailySalesTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Area type="monotone" dataKey="salesPaise" name={isHindi ? 'बिक्री' : 'Sales'} stroke="#1d4ed8" fill="#bfdbfe" />
                    <Area type="monotone" dataKey="collectionsPaise" name={isHindi ? 'वसूली' : 'Collections'} stroke="#059669" fill="#bbf7d0" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 2. Monthly Sales Trend */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '2. मासिक बिक्री रुझान' : '2. Monthly Sales Trend'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_sales', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'रिपोर्ट खोलें →' : 'Drilldown →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.monthlySalesTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Bar dataKey="salesPaise" name={isHindi ? 'मासिक बिक्री' : 'Monthly Sales'} fill="#1d4ed8" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 3. Retailer-Wise Revenue */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '3. खुदरा-वार राजस्व' : '3. Retailer-Wise Revenue'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_retailers', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'सभी खुदरा →' : 'All Retailers →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.retailerWiseRevenue || []} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Bar
                      dataKey="revenuePaise"
                      name={isHindi ? 'राजस्व' : 'Revenue'}
                      fill="#0284c7"
                      radius={[0, 6, 6, 0]}
                      onClick={(entry) => {
                        const rId = (entry as { retailerId?: string })?.retailerId;
                        if (rId) navigateWithFilter('reports_sales', { retailerId: rId });
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 4. Product-Wise Sales */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '4. उत्पाद-वार बिक्री' : '4. Product-Wise Sales'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_products', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'सभी उत्पाद →' : 'Product Report →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.productWiseSales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Bar
                      dataKey="revenuePaise"
                      name={isHindi ? 'बिक्री' : 'Revenue'}
                      fill="#7c3aed"
                      radius={[6, 6, 0, 0]}
                      onClick={(entry) => {
                        const pid = (entry as { productId?: string })?.productId;
                        if (pid) navigateWithFilter('reports_products', { productId: pid });
                      }}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 5. Category-Wise Sales */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '5. श्रेणी-वार बिक्री' : '5. Category-Wise Sales'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_products', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'विवरण →' : 'Breakdown →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={dashboardData?.charts?.categoryWiseSales || []}
                      dataKey="revenuePaise"
                      nameKey="category"
                      outerRadius={78}
                      onClick={(entry) => {
                        const cid = (entry as { categoryId?: string })?.categoryId;
                        if (cid && cid !== 'uncategorized') navigateWithFilter('reports_products', { categoryId: cid });
                      }}
                    >
                      {(dashboardData?.charts?.categoryWiseSales || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 6. Purchase Order Trends */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '6. परचेज़ ऑर्डर रुझान' : '6. Purchase Order Trends'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_orders', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'ऑर्डर रिपोर्ट →' : 'PO Report →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.purchaseOrderTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="completedOrders" name={isHindi ? 'पूर्ण' : 'Completed'} fill="#059669" />
                    <Bar dataKey="totalOrders" name={isHindi ? 'कुल' : 'Total'} fill="#1d4ed8" />
                    <Bar dataKey="cancelledOrders" name={isHindi ? 'रद्द' : 'Cancelled'} fill="#dc2626" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 7. Inventory Movement */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '7. इन्वेंट्री मूवमेंट' : '7. Inventory Movement'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_inventory', { subReport: 'movement_history' })} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'स्टॉक बही →' : 'Stock Ledger →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.inventoryMovement || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="stockInQty" name={isHindi ? 'स्टॉक इन' : 'Stock In'} fill="#059669" />
                    <Bar dataKey="stockOutQty" name={isHindi ? 'स्टॉक आउट' : 'Stock Out'} fill="#d97706" />
                    <Bar dataKey="adjustmentsQty" name={isHindi ? 'समायोजन' : 'Adjustments'} fill="#64748b" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 8. Credit Utilization */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '8. क्रेडिट उपयोग (%)' : '8. Credit Utilization'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_credit', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'क्रेडिट रिपोर्ट →' : 'Credit Report →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.creditUtilization || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis unit="%" tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => `${v}%`} />
                    <Bar dataKey="utilizationPct" name={isHindi ? 'उपयोग %' : 'Utilization %'} fill="#d97706" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 9. Outstanding Ageing Trend */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '9. बकाया आयु विश्लेषण' : '9. Outstanding Amount Ageing'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_outstanding', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'बकाया रिपोर्ट →' : 'Outstanding →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.outstandingAmountTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Bar dataKey="amountPaise" name={isHindi ? 'बकाया राशि' : 'Outstanding'} fill="#dc2626" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 10. Payment Collection Trend */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '10. भुगतान वसूली रुझान' : '10. Payment Collection Trend'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_collections', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'वसूली रिपोर्ट →' : 'Collections →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={dashboardData?.charts?.paymentCollectionTrend || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Line type="monotone" dataKey="collectedPaise" name={isHindi ? 'सत्यापित वसूली' : 'Verified Collected'} stroke="#059669" strokeWidth={2} />
                    <Line type="monotone" dataKey="pendingPaise" name={isHindi ? 'लंबित सत्यापन' : 'Pending Verification'} stroke="#d97706" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 11. Commission Analysis */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '11. कमीशन विश्लेषण' : '11. Commission Analysis'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_commission', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'कमीशन रिपोर्ट →' : 'Commission →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.commissionAnalysis || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="commissionPaise" name={isHindi ? 'कमीशन' : 'Commission'} fill="#1d4ed8" />
                    <Bar dataKey="commissionTaxPaise" name={isHindi ? 'कमीशन कर' : 'Commission Tax'} fill="#7c3aed" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* 12. Settlement Analysis */}
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs">
              <div className="flex justify-between items-center mb-3">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? '12. सेटलमेंट विश्लेषण' : '12. Settlement Analysis'}</h3>
                <button type="button" onClick={() => navigateWithFilter('reports_settlements', {})} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'सेटलमेंट →' : 'Settlements →'}
                </button>
              </div>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashboardData?.charts?.settlementAnalysis || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="status" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(Number(v) / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: unknown) => fmtInr(v)} />
                    <Bar dataKey="netPayablePaise" name={isHindi ? 'शुद्ध देय' : 'Net Payable'} fill="#059669" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 2-12. STANDARD REPORT TABLE SUBMENUS ==================== */}
      {activeApiType && (
        <div className="space-y-4">
          {renderFilterBar(true)}

          {repError && (
            <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{getApiError(repError)}</span>
            </div>
          )}

          {reportData?.disclaimer && (
            <div className="p-3 rounded-xl bg-amber-50/90 border border-amber-200 text-amber-900 text-xs font-semibold flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{reportData.disclaimer}</span>
            </div>
          )}

          {/* Header & Export Toolbar */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
                <BarChart3 className="w-5 h-5 text-blue-600" />
                {isHindi ? reportData?.titleHi || SUBMENU_TABS.find((t) => t.id === mode)?.hi : reportData?.title || SUBMENU_TABS.find((t) => t.id === mode)?.en}
              </h2>
              {reportData && (
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {reportData.appliedFiltersSummary} · {isHindi ? 'अपडेट:' : 'Generated:'} {fmtDate(reportData.generatedAt)}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <button
                type="button"
                disabled={Boolean(exportingFmt)}
                onClick={() => handleDirectDownload(activeApiType, 'pdf')}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-bold hover:bg-rose-100"
              >
                <FileText className="w-3.5 h-3.5" /> PDF
              </button>
              <button
                type="button"
                disabled={Boolean(exportingFmt)}
                onClick={() => handleDirectDownload(activeApiType, 'csv')}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold hover:bg-emerald-100"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                disabled={Boolean(exportingFmt)}
                onClick={() => handleDirectDownload(activeApiType, 'xlsx')}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-bold hover:bg-blue-100"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
              </button>
              <button
                type="button"
                onClick={() => handleQueueExport(activeApiType, 'xlsx')}
                className="inline-flex items-center gap-1.5 h-9 px-3 rounded-xl bg-slate-900 text-white font-bold hover:bg-slate-800"
              >
                <Plus className="w-3.5 h-3.5" /> {isHindi ? 'इतिहास में सहेजें' : 'Save Export'}
              </button>
            </div>
          </div>

          {/* Summary Reconciliation Metrics */}
          {reportData?.summary && (
            <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-6 gap-3">
              {Object.entries(reportData.summary)
                .filter(([, v]) => typeof v !== 'object' && typeof v !== 'boolean')
                .map(([k, v]) => (
                  <div key={k} className="p-3 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                      {k.replace(/Paise$/, '').replace(/([A-Z])/g, ' $1')}
                    </div>
                    <div className="text-sm font-black text-slate-900 mt-0.5">
                      {k.endsWith('Paise') ? fmtInr(v) : String(v)}
                    </div>
                  </div>
                ))}
            </div>
          )}

          {/* Data Table */}
          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-hidden">
            {repLoading ? (
              <div className="p-10 text-center text-xs font-bold text-slate-500">{isHindi ? 'रिपोर्ट लोड हो रही है...' : 'Loading live report from database...'}</div>
            ) : !reportData?.rows?.length ? (
              <div className="p-10 text-center text-xs font-bold text-slate-500">
                {isHindi ? 'चयनित फ़िल्टर के लिए कोई रिकॉर्ड नहीं मिला।' : 'No records found for the selected filters.'}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase text-[10px] font-black">
                    <tr>
                      {(reportData.columns || []).map((col: { key: string; label: string; labelHi: string }) => (
                        <th
                          key={col.key}
                          onClick={() =>
                            setFilters((p) => ({
                              ...p,
                              sortBy: col.key,
                              sortDir: p.sortBy === col.key && p.sortDir === 'desc' ? 'asc' : 'desc',
                            }))
                          }
                          className="px-3 py-2.5 cursor-pointer hover:text-blue-700 whitespace-nowrap"
                        >
                          {isHindi ? col.labelHi : col.label}
                          {filters.sortBy === col.key ? (filters.sortDir === 'asc' ? ' ▲' : ' ▼') : ''}
                        </th>
                      ))}
                      <th className="px-3 py-2.5 text-right">{isHindi ? 'विवरण' : 'Trace'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(reportData.rows || []).map((row: Record<string, unknown>, idx: number) => (
                      <tr key={String(row._id || idx)} className="hover:bg-blue-50/40 transition">
                        {(reportData.columns || []).map((col: { key: string; type?: string }) => (
                          <td key={col.key} className="px-3 py-2.5 whitespace-nowrap font-medium text-slate-800">
                            {formatCellDisplay(row[col.key], col.type)}
                          </td>
                        ))}
                        <td className="px-3 py-2.5 text-right whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => openRowDrilldown(row, activeApiType)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 font-bold hover:bg-blue-100"
                          >
                            {isHindi ? 'खोलें' : 'Inspect'} <ExternalLink className="w-3 h-3" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {/* Pagination Footer */}
            {reportData?.pagination && (
              <div className="px-4 py-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {isHindi ? 'पृष्ठ' : 'Page'} <b>{reportData.pagination.page}</b> / <b>{reportData.pagination.totalPages}</b> ·{' '}
                  {isHindi ? 'कुल रिकॉर्ड:' : 'Total:'} <b>{reportData.pagination.total}</b>
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={filters.page <= 1}
                    onClick={() => setFilters((p) => ({ ...p, page: Math.max(1, p.page - 1) }))}
                    className="px-3 py-1 rounded-lg border font-bold disabled:opacity-40"
                  >
                    {isHindi ? 'पिछला' : 'Prev'}
                  </button>
                  <button
                    type="button"
                    disabled={filters.page >= reportData.pagination.totalPages}
                    onClick={() => setFilters((p) => ({ ...p, page: p.page + 1 }))}
                    className="px-3 py-1 rounded-lg border font-bold disabled:opacity-40"
                  >
                    {isHindi ? 'अगला' : 'Next'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== 13. CUSTOM REPORTS BUILDER ==================== */}
      {mode === 'reports_custom' && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <h2 className="text-base font-black text-slate-900">
              {isHindi ? 'कस्टम रिपोर्ट बिल्डर (संपादित करें / चलाएँ / सहेजें)' : 'Custom Reports Builder (Save, Duplicate & Execute)'}
            </h2>
            <div className="grid sm:grid-cols-3 gap-3 text-xs">
              <input
                placeholder={isHindi ? 'रिपोर्ट नाम' : 'Report Configuration Name'}
                value={customForm.name}
                onChange={(e) => setCustomForm({ ...customForm, name: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <select
                value={customForm.reportType}
                onChange={(e) => setCustomForm({ ...customForm, reportType: e.target.value as ReportApiType })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="sales">Sales Reports</option>
                <option value="retailer_sales">Retailer-Wise Sales</option>
                <option value="product_sales">Product-Wise Sales</option>
                <option value="purchase_orders">Purchase Orders</option>
                <option value="inventory">Inventory</option>
                <option value="credit">Credit / Udhaar</option>
                <option value="outstanding">Outstanding</option>
                <option value="collections">Collections</option>
                <option value="commission">Commission</option>
                <option value="settlements">Settlements</option>
                <option value="gst">GST Register</option>
              </select>
              <input
                placeholder={isHindi ? 'कॉलम (कॉमा से अलग करें, खाली = सभी)' : 'Columns (comma-separated, blank = all)'}
                value={customForm.selectedFields.join(',')}
                onChange={(e) =>
                  setCustomForm({
                    ...customForm,
                    selectedFields: e.target.value.split(',').map((s) => s.trim()).filter(Boolean),
                  })
                }
                className="h-9 px-3 border rounded-xl font-mono"
              />
              <input
                placeholder={isHindi ? 'ग्रुप बाय फ़ील्ड (जैसे orderStatus)' : 'Group By Field (optional, e.g. orderStatus)'}
                value={customForm.groupBy}
                onChange={(e) => setCustomForm({ ...customForm, groupBy: e.target.value })}
                className="h-9 px-3 border rounded-xl font-mono"
              />
              <select
                value={customForm.sortDir}
                onChange={(e) => setCustomForm({ ...customForm, sortDir: e.target.value as 'asc' | 'desc' })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="desc">{isHindi ? 'अवरोही (DESC)' : 'Sort Descending'}</option>
                <option value="asc">{isHindi ? 'आरोही (ASC)' : 'Sort Ascending'}</option>
              </select>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      if (customForm.id) {
                        await api.patch(`/wholesalers/reports/custom/${customForm.id}`, customForm);
                        notify(isHindi ? 'कस्टम रिपोर्ट अपडेट की गई' : 'Custom report updated');
                      } else {
                        await api.post('/wholesalers/reports/custom', {
                          ...customForm,
                          filters: Object.fromEntries(new URLSearchParams(queryParams)),
                        });
                        notify(isHindi ? 'कस्टम रिपोर्ट सहेजी गई' : 'Custom report saved');
                      }
                      setCustomForm({ ...customForm, id: '', name: '' });
                      await qc.invalidateQueries({ queryKey: ['ws-reports', 'custom'] });
                    } catch (err) {
                      notify(getApiError(err));
                    }
                  }}
                  className="h-9 px-3 rounded-xl bg-blue-600 text-white font-bold"
                >
                  {customForm.id ? (isHindi ? 'अपडेट करें' : 'Update Config') : isHindi ? 'कॉन्फ़िग सहेजें' : 'Save Custom Report'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const res = await api.post('/wholesalers/reports/custom/run', {
                        reportType: customForm.reportType,
                        selectedFields: customForm.selectedFields,
                        groupBy: customForm.groupBy,
                        sortBy: customForm.sortBy,
                        sortDir: customForm.sortDir,
                        filters: Object.fromEntries(new URLSearchParams(queryParams)),
                      });
                      setCustomRunResult(res.data.data);
                    } catch (err) {
                      notify(getApiError(err));
                    }
                  }}
                  className="h-9 px-3 rounded-xl bg-slate-900 text-white font-bold"
                >
                  {isHindi ? 'रिपोर्ट चलाएँ' : 'Run Report'}
                </button>
              </div>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-2.5 text-xs">
            <h3 className="font-black text-slate-900">{isHindi ? 'सहेजे गए कस्टम कॉन्फ़िगरेशन' : 'Saved Custom Report Configurations'}</h3>
            {customTemplates.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'अभी तक कोई सहेजा गया कस्टम रिपोर्ट नहीं।' : 'No saved custom configurations yet.'}</p>
            ) : (
              customTemplates.map((tpl: { _id: string; name: string; category: string; templateRef: string; selectedFields: string[]; groupBy: string }) => (
                <div key={tpl._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700">{tpl.templateRef}</span>{' '}
                    <b className="ml-1">{tpl.name}</b> · <span className="uppercase text-slate-500">{tpl.category}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        const r = await api.post('/wholesalers/reports/custom/run', { templateId: tpl._id });
                        setCustomRunResult(r.data.data);
                      }}
                      className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold"
                    >
                      {isHindi ? 'चलाएँ' : 'Run'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setCustomForm({
                          id: tpl._id,
                          name: tpl.name,
                          description: '',
                          reportType: tpl.category as ReportApiType,
                          selectedFields: tpl.selectedFields || [],
                          groupBy: tpl.groupBy || 'none',
                          sortBy: '',
                          sortDir: 'desc',
                        })
                      }
                      className="px-2.5 py-1 rounded-lg border font-bold"
                    >
                      {isHindi ? 'संपादित करें' : 'Edit'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.post(`/wholesalers/reports/custom/${tpl._id}/duplicate`);
                        await qc.invalidateQueries({ queryKey: ['ws-reports', 'custom'] });
                      }}
                      className="px-2.5 py-1 rounded-lg border font-bold inline-flex items-center gap-1"
                    >
                      <Copy className="w-3 h-3" /> {isHindi ? 'कॉपी' : 'Duplicate'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/wholesalers/reports/custom/${tpl._id}`);
                        await qc.invalidateQueries({ queryKey: ['ws-reports', 'custom'] });
                      }}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-bold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {customRunResult && (
            <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs overflow-x-auto">
              <div className="flex justify-between items-center mb-2 text-xs">
                <b>{(customRunResult as { title?: string }).title}</b>
                <span className="text-slate-500">Rows: {((customRunResult as { rows?: unknown[] }).rows || []).length}</span>
              </div>
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b">
                  <tr>
                    {(((customRunResult as { columns?: Array<{ key: string; label: string }> }).columns) || []).map((c) => (
                      <th key={c.key} className="px-3 py-2">{c.label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(((customRunResult as { rows?: Array<Record<string, unknown>> }).rows) || []).slice(0, 50).map((r, i) => (
                    <tr key={i}>
                      {(((customRunResult as { columns?: Array<{ key: string; type?: string }> }).columns) || []).map((c) => (
                        <td key={c.key} className="px-3 py-2">{formatCellDisplay(r[c.key], c.type)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== 14. SCHEDULED REPORTS ==================== */}
      {mode === 'reports_scheduled' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/reports/schedule', {
                  ...schedForm,
                  recipientEmails: schedForm.recipientEmails.split(',').map((s) => s.trim()).filter(Boolean),
                });
                setSchedForm({ ...schedForm, name: '', recipientEmails: '' });
                await qc.invalidateQueries({ queryKey: ['ws-reports', 'schedule'] });
                notify(isHindi ? 'शेड्यूल रिपोर्ट बनाई गई' : 'Scheduled report created');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3 text-xs"
          >
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <CalendarClock className="w-5 h-5 text-blue-600" />
              {isHindi ? 'स्वचालित शेड्यूल्ड रिपोर्ट कॉन्फ़िगर करें' : 'Configure Automated Backend Scheduled Report'}
            </h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                required
                placeholder={isHindi ? 'शेड्यूल नाम' : 'Schedule Name'}
                value={schedForm.name}
                onChange={(e) => setSchedForm({ ...schedForm, name: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <select
                value={schedForm.reportKey}
                onChange={(e) => setSchedForm({ ...schedForm, reportKey: e.target.value as ReportApiType })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="sales">Sales Report</option>
                <option value="retailer_sales">Retailer Sales</option>
                <option value="product_sales">Product Sales</option>
                <option value="purchase_orders">Purchase Orders</option>
                <option value="inventory">Inventory</option>
                <option value="credit">Credit Report</option>
                <option value="outstanding">Outstanding Report</option>
                <option value="collections">Collections</option>
                <option value="commission">Commission</option>
                <option value="settlements">Settlements</option>
                <option value="gst">GST Register</option>
              </select>
              <select
                value={schedForm.cadence}
                onChange={(e) => setSchedForm({ ...schedForm, cadence: e.target.value as 'daily' | 'weekly' | 'monthly' | 'financial_year' })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="daily">{isHindi ? 'दैनिक' : 'Daily'}</option>
                <option value="weekly">{isHindi ? 'साप्ताहिक' : 'Weekly'}</option>
                <option value="monthly">{isHindi ? 'मासिक' : 'Monthly'}</option>
                <option value="financial_year">{isHindi ? 'वित्त वर्ष' : 'Financial Year'}</option>
              </select>
              <select
                value={schedForm.format}
                onChange={(e) => setSchedForm({ ...schedForm, format: e.target.value as 'pdf' | 'csv' | 'xlsx' })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="pdf">PDF</option>
                <option value="csv">CSV</option>
                <option value="xlsx">Excel (.xlsx)</option>
              </select>
              <input
                type="time"
                value={schedForm.deliveryTime}
                onChange={(e) => setSchedForm({ ...schedForm, deliveryTime: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <input
                placeholder={isHindi ? 'प्राप्तकर्ता ईमेल (कॉमा अलग)' : 'Authorized Recipient Emails (comma-separated)'}
                value={schedForm.recipientEmails}
                onChange={(e) => setSchedForm({ ...schedForm, recipientEmails: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
            </div>
            <button type="submit" className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold">
              {isHindi ? '+ शेड्यूल बनाएँ' : '+ Create Schedule'}
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-2.5 text-xs">
            {scheduledList.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'कोई सक्रिय शेड्यूल नहीं।' : 'No scheduled reports configured yet.'}</p>
            ) : (
              scheduledList.map((s: { _id: string; scheduleRef: string; name: string; reportKey: string; cadence: string; format: string; isEnabled: boolean; lastDeliveryStatus: string; nextRunAt?: string; executionHistory?: unknown[] }) => (
                <div key={s._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700">{s.scheduleRef}</span> <b className="ml-1">{s.name}</b> ·{' '}
                    <span className="uppercase">{s.reportKey} ({s.format})</span> · {s.cadence} ·{' '}
                    <span className={s.isEnabled ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                      {s.isEnabled ? 'ACTIVE' : 'PAUSED'}
                    </span>{' '}
                    · Next: {fmtDate(s.nextRunAt)} · Runs: {(s.executionHistory || []).length}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={async () => {
                        await api.post(`/wholesalers/reports/schedule/${s._id}/run`);
                        await qc.invalidateQueries({ queryKey: ['ws-reports'] });
                        notify(isHindi ? 'शेड्यूल रिपोर्ट अभी निष्पादित हुई' : 'Scheduled report executed now');
                      }}
                      className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold"
                    >
                      {isHindi ? 'अभी चलाएँ' : 'Run Now'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.patch(`/wholesalers/reports/schedule/${s._id}`, { isEnabled: !s.isEnabled });
                        await qc.invalidateQueries({ queryKey: ['ws-reports', 'schedule'] });
                      }}
                      className="px-2.5 py-1 rounded-lg border font-bold inline-flex items-center gap-1"
                    >
                      {s.isEnabled ? <PauseCircle className="w-3.5 h-3.5" /> : <PlayCircle className="w-3.5 h-3.5" />}
                      {s.isEnabled ? (isHindi ? 'रोकें' : 'Pause') : isHindi ? 'चालू करें' : 'Resume'}
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/wholesalers/reports/schedule/${s._id}`);
                        await qc.invalidateQueries({ queryKey: ['ws-reports', 'schedule'] });
                      }}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-bold"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== 15. EXPORT HISTORY ==================== */}
      {mode === 'reports_exports' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'निर्यात इतिहास और सुरक्षित डाउनलोड' : 'Export History & Protected Downloads'}</h2>
            <button
              type="button"
              onClick={() => qc.invalidateQueries({ queryKey: ['ws-reports', 'exports'] })}
              className="h-8 px-3 rounded-xl border font-bold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {isHindi ? 'रीफ़्रेश' : 'Refresh'}
            </button>
          </div>
          {!(exportsRes?.items || []).length ? (
            <p className="text-slate-500">{isHindi ? 'अभी तक कोई निर्यात इतिहास नहीं।' : 'No export jobs recorded yet.'}</p>
          ) : (
            <div className="space-y-2">
              {(exportsRes.items as Array<{ _id: string; exportRef: string; reportKey: string; format: string; status: string; rowCount: number; fileSizeBytes: number; fileName: string; requestedAt: string; expiresAt: string }>).map((job) => (
                <div key={job._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700">{job.exportRef}</span> ·{' '}
                    <b className="uppercase">{job.reportKey} ({job.format})</b> · {job.rowCount} rows ·{' '}
                    {Math.max(1, Math.round(job.fileSizeBytes / 1024))} KB · Status:{' '}
                    <b className={job.status === 'completed' ? 'text-emerald-700' : 'text-rose-700'}>{job.status}</b>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Requested: {fmtDate(job.requestedAt)} · Expires: {fmtDate(job.expiresAt)}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleDownloadJob(job._id, job.fileName)}
                    className="h-8 px-3 rounded-xl bg-blue-600 text-white font-bold inline-flex items-center gap-1.5"
                  >
                    <Download className="w-3.5 h-3.5" /> {isHindi ? 'डाउनलोड' : 'Download'}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== 16. REPORT SETTINGS & AUDIT LOGS ==================== */}
      {mode === 'reports_settings' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Settings2 className="w-5 h-5 text-blue-600" />
              {isHindi ? 'रिपोर्टिंग और सुरक्षा सेटिंग्स' : 'Report Preferences, Retention & Access Security Settings'}
            </h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isHindi ? 'डिफ़ॉल्ट पृष्ठ आकार' : 'Default Page Size'}</span>
                <input
                  type="number"
                  min={10}
                  max={100}
                  value={Number(effectiveSettings.defaultPageSize || 25)}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, defaultPageSize: Number(e.target.value) })}
                  className="w-full h-9 px-3 border rounded-xl font-normal"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isHindi ? 'निर्यात प्रतिधारण (दिन)' : 'Export Retention (Days)'}</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={Number(effectiveSettings.exportRetentionDays || 7)}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, exportRetentionDays: Number(e.target.value) })}
                  className="w-full h-9 px-3 border rounded-xl font-normal"
                />
              </label>
              <label className="space-y-1 font-bold text-slate-700">
                <span>{isHindi ? 'अधिकतम निर्यात पंक्तियाँ' : 'Max Export Rows'}</span>
                <input
                  type="number"
                  min={100}
                  max={50000}
                  value={Number(effectiveSettings.maxExportRows || 10000)}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, maxExportRows: Number(e.target.value) })}
                  className="w-full h-9 px-3 border rounded-xl font-normal"
                />
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 pt-2">
                <input
                  type="checkbox"
                  checked={Boolean(effectiveSettings.maskRetailerPiiForStaff)}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, maskRetailerPiiForStaff: e.target.checked })}
                />
                {isHindi ? 'गैर-वित्त स्टाफ़ के लिए खुदरा मोबाइल/GSTIN छुपाएँ' : 'Mask Retailer Mobile/GSTIN for Non-Finance Staff'}
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 pt-2">
                <input
                  type="checkbox"
                  checked={effectiveSettings.enableDashboardCache !== false}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, enableDashboardCache: e.target.checked })}
                />
                {isHindi ? 'ऑटो-अमान्य डैशबोर्ड कैश सक्षम करें' : 'Enable Real-Time Auto-Invalidated Summary Cache'}
              </label>
              <label className="flex items-center gap-2 font-bold text-slate-700 pt-2">
                <input
                  type="checkbox"
                  checked={effectiveSettings.notifyOnScheduledReport !== false}
                  onChange={(e) => setSettingsDraft({ ...effectiveSettings, notifyOnScheduledReport: e.target.checked })}
                />
                {isHindi ? 'शेड्यूल रिपोर्ट पूर्ण होने पर सूचित करें' : 'Notify on Scheduled Report Delivery'}
              </label>
            </div>
            <button
              type="button"
              onClick={async () => {
                try {
                  await api.patch('/wholesalers/reports/settings', {
                    defaultPageSize: Number(effectiveSettings.defaultPageSize || 25),
                    exportRetentionDays: Number(effectiveSettings.exportRetentionDays || 7),
                    maxExportRows: Number(effectiveSettings.maxExportRows || 10000),
                    maskRetailerPiiForStaff: Boolean(effectiveSettings.maskRetailerPiiForStaff),
                    enableDashboardCache: effectiveSettings.enableDashboardCache !== false,
                    notifyOnScheduledReport: effectiveSettings.notifyOnScheduledReport !== false,
                  });
                  await qc.invalidateQueries({ queryKey: ['ws-reports', 'settings'] });
                  notify(isHindi ? 'रिपोर्ट सेटिंग्स सहेजी गईं' : 'Report settings saved');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold inline-flex items-center gap-1.5"
            >
              <CheckCircle2 className="w-4 h-4" /> {isHindi ? 'सेटिंग्स सहेजें' : 'Save Settings'}
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-2.5">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'संवेदनशील रिपोर्ट एक्सेस और निर्यात ऑडिट लॉग' : 'Sensitive Report Access & Export Audit Log'}</h3>
            {!(settingsRes?.auditLogs || []).length ? (
              <p className="text-slate-500">{isHindi ? 'कोई ऑडिट लॉग प्रविष्टि नहीं।' : 'No audit log entries yet.'}</p>
            ) : (
              (settingsRes.auditLogs as Array<{ _id: string; action: string; reportKey: string; actorName: string; summary: string; createdAt: string }>).map((a) => (
                <div key={a._id} className="p-2.5 rounded-xl bg-slate-50 border flex flex-wrap justify-between gap-2">
                  <span>
                    <b className="text-blue-700">{a.action}</b> · {a.reportKey} · {a.actorName} — {a.summary}
                  </span>
                  <span className="text-slate-400">{fmtDate(a.createdAt)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== DRILL-DOWN MODAL ==================== */}
      {drillModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-3xl w-full max-h-[85vh] flex flex-col overflow-hidden">
            <div className="px-5 py-3.5 border-b flex items-center justify-between">
              <h3 className="text-sm font-black text-slate-900 uppercase">
                {isHindi ? 'रिकॉर्ड विवरण और मिलान ट्रेस:' : 'Source Ledger Drill-Down:'} {drillModal.targetType} ({drillModal.targetId})
              </h3>
              <button type="button" onClick={() => setDrillModal(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 overflow-y-auto text-xs space-y-3">
              {drillLoading ? (
                <p className="text-slate-500">{isHindi ? 'डेटा लोड हो रहा है...' : 'Tracing underlying records...'}</p>
              ) : (
                <pre className="p-3 rounded-xl bg-slate-50 border overflow-x-auto text-[11px] font-mono text-slate-800">
                  {JSON.stringify(drillData, null, 2)}
                </pre>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
