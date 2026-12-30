import { useEffect, useMemo, useState } from 'react';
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
  ArrowUpRight,
  Ban,
  BarChart3,
  Bell,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileText,
  Filter,
  IndianRupee,
  Package,
  PackageCheck,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShoppingBag,
  Sparkles,
  TrendingUp,
  Truck,
  UserCheck,
  Volume2,
  VolumeX,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../../utils/format';

export type B2cOrderSubTab =
  | 'b2c_order_dashboard'
  | 'b2c_new_orders'
  | 'b2c_pending_acceptance'
  | 'b2c_accepted_orders'
  | 'b2c_rejected_orders'
  | 'b2c_processing_orders'
  | 'b2c_packed_orders'
  | 'b2c_ready_for_pickup'
  | 'b2c_out_for_delivery'
  | 'b2c_delivered_orders'
  | 'b2c_cancelled_orders'
  | 'b2c_return_requests'
  | 'b2c_refund_management'
  | 'b2c_order_history'
  | 'b2c_order_reports'
  | 'b2c_order_settings';

interface Props {
  activeSection: B2cOrderSubTab;
  onNavigateSection: (tab: B2cOrderSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const TAB_TO_SECTION: Record<B2cOrderSubTab, string> = {
  b2c_order_dashboard: 'dashboard',
  b2c_new_orders: 'new',
  b2c_pending_acceptance: 'pending_acceptance',
  b2c_accepted_orders: 'accepted',
  b2c_rejected_orders: 'rejected',
  b2c_processing_orders: 'processing',
  b2c_packed_orders: 'packed',
  b2c_ready_for_pickup: 'ready_for_pickup',
  b2c_out_for_delivery: 'out_for_delivery',
  b2c_delivered_orders: 'delivered',
  b2c_cancelled_orders: 'cancelled',
  b2c_return_requests: 'returns',
  b2c_refund_management: 'refunds',
  b2c_order_history: 'all',
  b2c_order_reports: 'reports',
  b2c_order_settings: 'settings',
};

const DATE_PRESETS = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'yesterday', en: 'Yesterday', hi: 'कल' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'इस माह' },
  { id: 'last_month', en: 'Last Month', hi: 'पिछले माह' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const CHART_COLORS = ['#1d4ed8', '#0ea5e9', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#14b8a6', '#ec4899'];

function playNewOrderChime() {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(1174.66, ctx.currentTime + 0.14);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.36);
  } catch {
    // ignore browser audio restriction
  }
}

export function RetailerB2cOrdersModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const [datePreset, setDatePreset] = useState<string>('last_30_days');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [search, setSearch] = useState('');
  const [paymentModeFilter, setPaymentModeFilter] = useState('all');
  const [paymentStatusFilter, setPaymentStatusFilter] = useState('all');
  const [fulfillmentFilter, setFulfillmentFilter] = useState('all');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    try {
      return localStorage.getItem('rh_b2c_sound') !== '0';
    } catch {
      return true;
    }
  });
  const [liveAlertBanner, setLiveAlertBanner] = useState<string>('');
  const [busyKey, setBusyKey] = useState<string>('');

  // Modals
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [invoiceOrderId, setInvoiceOrderId] = useState<string | null>(null);
  const [rejectModalOrder, setRejectModalOrder] = useState<{ id: string; orderNumber: string; mode: 'reject' | 'cancel' } | null>(null);
  const [rejectReason, setRejectReason] = useState('');
  const [packModalOrder, setPackModalOrder] = useState<any | null>(null);
  const [packForm, setPackForm] = useState({ packageCount: 1, packagingType: 'Carry Crate', weightKg: '', dimensionsCm: '', notes: '' });
  const [assignModalOrder, setAssignModalOrder] = useState<any | null>(null);
  const [selectedPartnerId, setSelectedPartnerId] = useState('');
  const [completeModalOrder, setCompleteModalOrder] = useState<any | null>(null);
  const [completeForm, setCompleteForm] = useState({ otpCode: '', pickupCode: '', proofUrl: '', recipientName: '', collectedCodRupees: '', notes: '' });

  // Return Inspection Modal
  const [inspectReturn, setInspectReturn] = useState<any | null>(null);
  const [inspectRows, setInspectRows] = useState<Array<{ productId: string; name: string; quantity: number; conditionVerified: 'sealed_good' | 'opened_good' | 'damaged' | 'expired'; resalableQty: number; damagedQty: number }>>([]);
  const [inspectInitiateRefund, setInspectInitiateRefund] = useState(true);
  const [inspectNotes, setInspectNotes] = useState('');

  // Refund Action Modal
  const [manualRefundModal, setManualRefundModal] = useState<any | null>(null);
  const [manualRefCode, setManualRefCode] = useState('');
  const [refundActionNotes, setRefundActionNotes] = useState('');

  useEffect(() => {
    setPage(1);
  }, [activeSection, search, paymentModeFilter, paymentStatusFilter, fulfillmentFilter, datePreset]);

  useEffect(() => {
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ eventType?: string; payload?: { orderNumber?: string } }>).detail;
      if (!detail?.eventType) return;
      if (detail.eventType === 'b2c-order:new' || detail.eventType === 'b2c-order:created') {
        const num = detail.payload?.orderNumber || '';
        setLiveAlertBanner(
          isHindi ? `नया ग्राहक ऑर्डर प्राप्त हुआ: ${num}` : `New Customer Order received: ${num}`
        );
        if (soundEnabled) playNewOrderChime();
      }
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-b2c-') });
    };
    window.addEventListener('rh:b2c-order-event', handler);
    return () => window.removeEventListener('rh:b2c-order-event', handler);
  }, [isHindi, qc, soundEnabled]);

  const dateQueryStr = useMemo(() => {
    const p = new URLSearchParams({ datePreset });
    if (datePreset === 'custom' && startDate) p.set('startDate', startDate);
    if (datePreset === 'custom' && endDate) p.set('endDate', endDate);
    return p.toString();
  }, [datePreset, startDate, endDate]);

  const isDashboardView = activeSection === 'b2c_order_dashboard';
  const isReturnsView = activeSection === 'b2c_return_requests';
  const isRefundsView = activeSection === 'b2c_refund_management';
  const isReportsView = activeSection === 'b2c_order_reports';
  const isSettingsView = activeSection === 'b2c_order_settings';
  const listSection = TAB_TO_SECTION[activeSection];

  const { data: dashData, isLoading: dashLoading } = useQuery({
    queryKey: ['retailer-b2c-dashboard', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/b2c-orders/dashboard?${dateQueryStr}`)).data.data,
    enabled: isDashboardView || activeSection === 'b2c_new_orders',
    refetchInterval: 20_000,
  });

  const { data: ordersData, isLoading: ordersLoading } = useQuery({
    queryKey: [
      'retailer-b2c-orders',
      listSection,
      search,
      paymentModeFilter,
      paymentStatusFilter,
      fulfillmentFilter,
      sortBy,
      sortDir,
      page,
      dateQueryStr,
    ],
    queryFn: async () => {
      const q = new URLSearchParams({
        section: listSection,
        page: String(page),
        limit: '15',
        sortBy,
        sortDir,
      });
      if (search.trim()) q.set('search', search.trim());
      if (paymentModeFilter !== 'all') q.set('paymentMode', paymentModeFilter);
      if (paymentStatusFilter !== 'all') q.set('paymentStatus', paymentStatusFilter);
      if (fulfillmentFilter !== 'all') q.set('fulfillmentType', fulfillmentFilter);
      if (activeSection === 'b2c_order_history') {
        q.set('datePreset', datePreset);
        if (datePreset === 'custom' && startDate) q.set('startDate', startDate);
        if (datePreset === 'custom' && endDate) q.set('endDate', endDate);
      }
      return (await api.get(`/retailer/b2c-orders?${q.toString()}`)).data.data;
    },
    enabled: !isDashboardView && !isReturnsView && !isRefundsView && !isReportsView && !isSettingsView,
    refetchInterval: 20_000,
  });

  const { data: returnsData = [], isLoading: returnsLoading } = useQuery({
    queryKey: ['retailer-b2c-returns', search],
    queryFn: async () => {
      const q = new URLSearchParams();
      if (search.trim()) q.set('search', search.trim());
      return (await api.get(`/retailer/b2c-orders/returns?${q.toString()}`)).data.data;
    },
    enabled: isReturnsView,
    refetchInterval: 20_000,
  });

  const { data: refundsData = [], isLoading: refundsLoading } = useQuery({
    queryKey: ['retailer-b2c-refunds'],
    queryFn: async () => (await api.get('/retailer/b2c-orders/refunds')).data.data,
    enabled: isRefundsView,
    refetchInterval: 20_000,
  });

  const { data: reportsData, isLoading: reportsLoading } = useQuery({
    queryKey: ['retailer-b2c-reports', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/b2c-orders/reports?${dateQueryStr}`)).data.data,
    enabled: isReportsView,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['retailer-b2c-settings'],
    queryFn: async () => (await api.get('/retailer/b2c-orders/settings')).data.data,
    enabled: isSettingsView,
  });

  const [settingsForm, setSettingsForm] = useState<any>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) {
      setSettingsForm({
        ...settingsData,
        maxCodAmountRupees: Math.round((settingsData.maxCodAmountPaise || 1000000) / 100),
      });
    }
  }, [settingsData, settingsForm]);

  const { data: partners = [] } = useQuery({
    queryKey: ['retailer-b2c-partners', assignModalOrder?.deliveryAddress?.pincode],
    queryFn: async () => {
      const pin = assignModalOrder?.deliveryAddress?.pincode || '';
      return (await api.get(`/retailer/b2c-orders/delivery-partners?pincode=${encodeURIComponent(pin)}`)).data.data;
    },
    enabled: Boolean(assignModalOrder),
  });

  const { data: orderDetail } = useQuery({
    queryKey: ['retailer-b2c-order-detail', selectedOrderId],
    queryFn: async () => (await api.get(`/retailer/b2c-orders/${selectedOrderId}`)).data.data,
    enabled: Boolean(selectedOrderId),
  });

  const { data: invoiceDetail } = useQuery({
    queryKey: ['retailer-b2c-invoice', invoiceOrderId],
    queryFn: async () => (await api.get(`/retailer/b2c-orders/${invoiceOrderId}/invoice`)).data.data,
    enabled: Boolean(invoiceOrderId),
  });

  const invalidateAllB2c = async () => {
    await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-b2c-') });
    await qc.invalidateQueries({ queryKey: ['retailer-inv-overview'] });
    await qc.invalidateQueries({ queryKey: ['retailer-dash-overview'] });
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
      await invalidateAllB2c();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusyKey('');
    }
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    try {
      localStorage.setItem('rh_b2c_sound', next ? '1' : '0');
    } catch {
      // ignore
    }
  };

  const exportReportsCsv = () => {
    const rows = (reportsData?.orders || []) as Array<any>;
    if (!rows.length) {
      onNotifyError(isHindi ? 'निर्यात के लिए कोई ऑर्डर नहीं मिला।' : 'No orders to export in selected range.');
      return;
    }
    const headers = ['Order Number', 'Date', 'Customer', 'Mobile', 'Status', 'Payment Mode', 'Payment Status', 'Fulfillment', 'Total INR'];
    const lines = [
      headers.join(','),
      ...rows.map((o) =>
        [
          o.orderNumber,
          new Date(o.createdAt).toISOString(),
          `"${String(o.deliveryAddress?.recipientName || o.buyerId?.fullName || '').replace(/"/g, '""')}"`,
          o.deliveryAddress?.mobile || o.buyerId?.mobile || '',
          o.status,
          o.paymentMode,
          o.paymentStatus,
          o.fulfillmentType,
          ((o.totalPaise || 0) / 100).toFixed(2),
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `b2c-orders-${datePreset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderDatePresetBar = (darkSurface = false) => (
    <div className="flex flex-wrap items-center gap-2">
      <div
        className={`flex flex-wrap gap-1.5 p-1 rounded-xl border ${
          darkSurface ? 'bg-slate-950/35 border-white/15 backdrop-blur-xs' : 'bg-slate-100/80 border-slate-200'
        }`}
      >
        {DATE_PRESETS.map((p) => {
          const active = datePreset === p.id;
          return (
            <button
              key={p.id}
              type="button"
              onClick={() => setDatePreset(p.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                darkSurface
                  ? active
                    ? 'bg-white text-blue-900 shadow-sm'
                    : 'text-blue-100/90 hover:text-white hover:bg-white/10'
                  : active
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-700 hover:bg-white hover:text-slate-900'
              }`}
            >
              {isHindi ? p.hi : p.en}
            </button>
          );
        })}
      </div>
      {datePreset === 'custom' && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white text-slate-800"
          />
          <span className={`text-xs font-bold ${darkSurface ? 'text-blue-100' : 'text-slate-500'}`}>→</span>
          <input
            type="date"
            value={endDate}
            onChange={(e) => setEndDate(e.target.value)}
            className="h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white text-slate-800"
          />
        </div>
      )}
    </div>
  );

  // 1. DASHBOARD OVERVIEW (17 KPIs + 10 CHARTS)
  const renderDashboard = () => {
    const k = dashData?.kpis || {};
    const c = dashData?.charts || {};

    type HeroCardSpec = {
      id: string;
      label: string;
      sub: string;
      value: string | number;
      icon: JSX.Element;
      topBar: string;
      surface: string;
      iconWrap: string;
      glowDot: string;
      targetTab: B2cOrderSubTab;
    };

    const primaryCards: HeroCardSpec[] = [
      {
        id: 'total',
        label: isHindi ? 'कुल ऑर्डर' : 'Total Orders',
        sub: isHindi ? 'चयनित अवधि में सभी ऑर्डर' : 'All B2C channels combined',
        value: k.totalOrders ?? 0,
        icon: <ShoppingBag className="w-4 h-4" />,
        topBar: 'from-blue-600 via-blue-500 to-sky-400',
        surface: 'border-sky-100/90 hover:border-blue-400 from-white via-white to-sky-50/75',
        iconWrap: 'bg-gradient-to-br from-blue-600 to-sky-500 text-white shadow-md shadow-blue-500/20',
        glowDot: 'bg-blue-400/15',
        targetTab: 'b2c_order_history',
      },
      {
        id: 'today_sales',
        label: isHindi ? 'आज की बिक्री' : "Today's Sales Value",
        sub: isHindi ? 'आज का मान्य ग्राहक राजस्व (IST)' : 'Recognized revenue today (IST)',
        value: formatINR(k.todaySalesPaise ?? 0),
        icon: <IndianRupee className="w-4 h-4" />,
        topBar: 'from-emerald-600 via-emerald-500 to-teal-400',
        surface: 'border-emerald-100/90 hover:border-emerald-400 from-white via-white to-emerald-50/75',
        iconWrap: 'bg-gradient-to-br from-emerald-600 to-teal-500 text-white shadow-md shadow-emerald-500/20',
        glowDot: 'bg-emerald-400/15',
        targetTab: 'b2c_order_reports',
      },
      {
        id: 'month_sales',
        label: isHindi ? 'मासिक बिक्री' : 'Monthly Sales Value',
        sub: isHindi ? 'चालू माह का सकल ऑर्डर मूल्य' : 'Current calendar month GMV',
        value: formatINR(k.monthlySalesPaise ?? 0),
        icon: <TrendingUp className="w-4 h-4" />,
        topBar: 'from-indigo-600 via-indigo-500 to-violet-400',
        surface: 'border-indigo-100/90 hover:border-indigo-400 from-white via-white to-indigo-50/75',
        iconWrap: 'bg-gradient-to-br from-indigo-600 to-violet-500 text-white shadow-md shadow-indigo-500/20',
        glowDot: 'bg-indigo-400/15',
        targetTab: 'b2c_order_reports',
      },
      {
        id: 'online',
        label: isHindi ? 'ऑनलाइन भुगतान ऑर्डर' : 'Online Paid Orders',
        sub: isHindi ? 'UPI / कार्ड / डिजिटल भुगतान' : 'UPI, Card & digital settlements',
        value: k.onlinePaidOrders ?? 0,
        icon: <CreditCard className="w-4 h-4" />,
        topBar: 'from-cyan-600 via-sky-500 to-blue-400',
        surface: 'border-cyan-100/90 hover:border-cyan-400 from-white via-white to-cyan-50/70',
        iconWrap: 'bg-gradient-to-br from-cyan-600 to-sky-500 text-white shadow-md shadow-cyan-500/20',
        glowDot: 'bg-cyan-400/15',
        targetTab: 'b2c_order_history',
      },
      {
        id: 'cod',
        label: isHindi ? 'कैश ऑन डिलीवरी (COD)' : 'COD Orders',
        sub: isHindi ? 'डिलीवरी पर नकद संग्रहण' : 'Cash collected at doorstep',
        value: k.codOrders ?? 0,
        icon: <Wallet className="w-4 h-4" />,
        topBar: 'from-amber-500 via-amber-400 to-yellow-300',
        surface: 'border-amber-100/90 hover:border-amber-400 from-white via-white to-amber-50/70',
        iconWrap: 'bg-gradient-to-br from-amber-500 to-orange-400 text-white shadow-md shadow-amber-500/20',
        glowDot: 'bg-amber-400/15',
        targetTab: 'b2c_order_history',
      },
    ];

    const pipelineCards: Array<{
      id: string;
      label: string;
      sub: string;
      value: string | number;
      icon: JSX.Element;
      accent: string;
      iconBg: string;
      targetTab: B2cOrderSubTab;
    }> = [
      { id: 'new', label: isHindi ? 'नए ऑर्डर' : 'New Orders', sub: isHindi ? 'अभी प्राप्त' : 'Fresh queue', value: k.newOrders ?? 0, icon: <Sparkles className="w-3.5 h-3.5" />, accent: 'bg-sky-500', iconBg: 'bg-sky-100 text-sky-700', targetTab: 'b2c_new_orders' },
      { id: 'pending', label: isHindi ? 'स्वीकृति लंबित' : 'Pending Acceptance', sub: isHindi ? 'त्वरित कार्रवाई' : 'Needs confirm', value: k.pendingAcceptanceOrders ?? 0, icon: <Clock className="w-3.5 h-3.5" />, accent: 'bg-amber-500', iconBg: 'bg-amber-100 text-amber-700', targetTab: 'b2c_pending_acceptance' },
      { id: 'accepted', label: isHindi ? 'स्वीकृत ऑर्डर' : 'Accepted Orders', sub: isHindi ? 'प्रक्रिया हेतु तैयार' : 'Ready to prep', value: k.acceptedOrders ?? 0, icon: <CheckCircle2 className="w-3.5 h-3.5" />, accent: 'bg-indigo-500', iconBg: 'bg-indigo-100 text-indigo-700', targetTab: 'b2c_accepted_orders' },
      { id: 'processing', label: isHindi ? 'प्रोसेसिंग ऑर्डर' : 'Processing Orders', sub: isHindi ? 'आइटम चयन जारी' : 'Picking items', value: k.processingOrders ?? 0, icon: <Package className="w-3.5 h-3.5" />, accent: 'bg-violet-500', iconBg: 'bg-violet-100 text-violet-700', targetTab: 'b2c_processing_orders' },
      { id: 'packed', label: isHindi ? 'पैक किए गए' : 'Packed Orders', sub: isHindi ? 'सील व लेबल पूर्ण' : 'Ready to handoff', value: k.packedOrders ?? 0, icon: <PackageCheck className="w-3.5 h-3.5" />, accent: 'bg-cyan-500', iconBg: 'bg-cyan-100 text-cyan-700', targetTab: 'b2c_packed_orders' },
      { id: 'pickup', label: isHindi ? 'पिकअप तैयार' : 'Ready for Pickup', sub: isHindi ? 'स्टोर / राइडर प्रतीक्षा' : 'Awaiting dispatch', value: k.readyForPickupOrders ?? 0, icon: <UserCheck className="w-3.5 h-3.5" />, accent: 'bg-teal-500', iconBg: 'bg-teal-100 text-teal-700', targetTab: 'b2c_ready_for_pickup' },
      { id: 'ofd', label: isHindi ? 'डिलीवरी हेतु निकले' : 'Out for Delivery', sub: isHindi ? 'लाइव ट्रांज़िट' : 'Rider en route', value: k.outForDeliveryOrders ?? 0, icon: <Truck className="w-3.5 h-3.5" />, accent: 'bg-blue-600', iconBg: 'bg-blue-100 text-blue-700', targetTab: 'b2c_out_for_delivery' },
      { id: 'delivered', label: isHindi ? 'डिलीवर हुए' : 'Delivered Orders', sub: isHindi ? 'POD सत्यापित' : 'Completed safely', value: k.deliveredOrders ?? 0, icon: <ClipboardCheck className="w-3.5 h-3.5" />, accent: 'bg-emerald-500', iconBg: 'bg-emerald-100 text-emerald-700', targetTab: 'b2c_delivered_orders' },
      { id: 'cancelled', label: isHindi ? 'रद्द ऑर्डर' : 'Cancelled Orders', sub: isHindi ? 'स्टॉक स्वतः वापस' : 'Stock released', value: k.cancelledOrders ?? 0, icon: <XCircle className="w-3.5 h-3.5" />, accent: 'bg-rose-500', iconBg: 'bg-rose-100 text-rose-700', targetTab: 'b2c_cancelled_orders' },
      { id: 'rejected', label: isHindi ? 'अस्वीकृत ऑर्डर' : 'Rejected Orders', sub: isHindi ? 'स्टोर द्वारा अस्वीकृत' : 'Store declined', value: k.rejectedOrders ?? 0, icon: <Ban className="w-3.5 h-3.5" />, accent: 'bg-red-500', iconBg: 'bg-red-100 text-red-700', targetTab: 'b2c_rejected_orders' },
      { id: 'returns', label: isHindi ? 'रिटर्न अनुरोध' : 'Return Requests', sub: isHindi ? 'निरीक्षण कतार' : 'Quality review', value: k.returnRequests ?? 0, icon: <RotateCcw className="w-3.5 h-3.5" />, accent: 'bg-orange-500', iconBg: 'bg-orange-100 text-orange-700', targetTab: 'b2c_return_requests' },
      { id: 'refunds', label: isHindi ? 'रिफंड ऑर्डर' : 'Refunded Orders', sub: isHindi ? 'राशि वापसी स्थिति' : 'Payout reversal', value: k.refundedOrders ?? 0, icon: <IndianRupee className="w-3.5 h-3.5" />, accent: 'bg-fuchsia-500', iconBg: 'bg-fuchsia-100 text-fuchsia-700', targetTab: 'b2c_refund_management' },
    ];

    const renderChartFrame = (num: number, title: string, subtitle: string, rows: unknown[], chartNode: JSX.Element) => {
      const hasData = Array.isArray(rows) && rows.length > 0;
      return (
        <Card className="p-4 sm:p-5 flex flex-col justify-between transition-all duration-200 hover:-translate-y-0.5">
          <div className="flex items-start justify-between gap-2 mb-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center justify-center w-6 h-6 rounded-lg bg-blue-50 border border-blue-200/80 text-[11px] font-black text-blue-700 shrink-0">
                  {num}
                </span>
                <h4 className="text-sm font-black text-slate-900 truncate">{title}</h4>
              </div>
              <p className="text-[11px] text-slate-500 mt-0.5 pl-8">{subtitle}</p>
            </div>
            <span className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
              hasData ? 'bg-emerald-50 text-emerald-700 border-emerald-200/80' : 'bg-slate-50 text-slate-500 border-slate-200'
            }`}>
              {hasData ? (isHindi ? `${rows.length} बिंदु` : `${rows.length} pts`) : (isHindi ? 'प्रतीक्षारत' : 'Idle')}
            </span>
          </div>
          {hasData ? (
            <div className="h-60">{chartNode}</div>
          ) : (
            <div className="h-60 rounded-xl border border-dashed border-slate-200 bg-gradient-to-br from-slate-50/70 via-white to-sky-50/50 flex flex-col items-center justify-center text-center px-6">
              <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-50 to-sky-100 border border-blue-200/60 text-blue-600 flex items-center justify-center mb-2.5 shadow-sm">
                <BarChart3 className="w-5 h-5" />
              </div>
              <div className="text-xs font-extrabold text-slate-700">
                {isHindi ? 'चयनित अवधि में कोई डेटा नहीं' : 'No activity in selected range yet'}
              </div>
              <p className="text-[11px] text-slate-500 mt-1 max-w-xs leading-relaxed">
                {isHindi
                  ? 'ग्राहक ऑर्डर प्राप्त होते ही यह लाइव चार्ट वास्तविक डेटा के साथ स्वतः अपडेट होगा।'
                  : 'Real-time analytics render automatically here as soon as verified customer orders arrive.'}
              </p>
            </div>
          )}
        </Card>
      );
    };

    return (
      <div className="space-y-5">
        {/* Consolidated Cobalt Hero Command Bar */}
        <div
          data-rh-glow="card"
          className="rh-card-interactive rh-hero-blue-fade relative overflow-hidden rounded-3xl p-5 sm:p-6 text-white shadow-lg border border-blue-500/30"
        >
          <div aria-hidden className="pointer-events-none absolute -right-14 -top-14 w-56 h-56 rounded-full bg-sky-400/20 blur-3xl" />
          <div aria-hidden className="pointer-events-none absolute -left-12 -bottom-16 w-48 h-48 rounded-full bg-indigo-400/20 blur-3xl" />

          <div className="relative flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-white/15 border border-white/25 text-[11px] font-extrabold text-white backdrop-blur-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                  {isHindi ? 'रियल-टाइम B2C ऑर्डर इंजन' : 'Real-Time B2C Order Engine'}
                </span>
                <button
                  type="button"
                  onClick={() => onNavigateSection('b2c_new_orders')}
                  className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-amber-300/20 hover:bg-amber-300/30 border border-amber-200/40 text-[11px] font-extrabold text-amber-100 transition"
                >
                  <Bell className="w-3 h-3" />
                  {isHindi ? 'नए ऑर्डर कतार' : 'New Queue'}: {dashData?.kpis?.newOrders ?? 0}
                </button>
              </div>
              <h3 className="text-xl sm:text-2xl font-black tracking-tight text-white">
                {isHindi ? 'लाइव B2C ग्राहक ऑर्डर विश्लेषण' : 'Live B2C Customer Order Analytics'}
              </h3>
              <p className="text-xs sm:text-[13px] text-blue-100/90 max-w-2xl">
                {isHindi
                  ? 'वास्तविक MongoDB ऑर्डर, रिटर्न, रिफंड और लाइव वेबसॉकेट सिंक द्वारा संचालित'
                  : 'Driven strictly by real MongoDB orders, returns, refunds & WebSocket sync'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleToggleSound}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/12 hover:bg-white/22 border border-white/25 text-xs font-bold text-white backdrop-blur-xs transition-all active:scale-[0.98]"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                {soundEnabled ? (isHindi ? 'साउंड चालू' : 'Sound On') : isHindi ? 'म्यूट' : 'Muted'}
              </button>
              <button
                type="button"
                onClick={() => invalidateAllB2c()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/12 hover:bg-white/22 border border-white/25 text-xs font-bold text-white backdrop-blur-xs transition-all active:scale-[0.98]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${dashLoading ? 'animate-spin' : ''}`} />
                {isHindi ? 'रीफ़्रेश' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => onNavigateSection('b2c_new_orders')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white text-blue-900 hover:bg-sky-50 text-xs font-extrabold shadow-sm transition-all active:scale-[0.98]"
              >
                <ShoppingBag className="w-3.5 h-3.5 text-blue-600" />
                {isHindi ? 'नए ऑर्डर देखें' : 'View New Orders'}
              </button>
            </div>
          </div>

          <div className="relative mt-4 pt-3.5 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
            {renderDatePresetBar(true)}
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-blue-100/90">
              <Calendar className="w-3.5 h-3.5 text-sky-200" />
              {isHindi ? 'लाइव ऑटो-सिंक (20 सेकंड + WS)' : 'Live Auto-Sync (20s + WS)'}
            </span>
          </div>
        </div>

        {dashLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
            {[1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-32 rounded-2xl bg-white border border-sky-100 animate-pulse" />
            ))}
          </div>
        ) : (
          <>
            {/* Tier 1: Executive Revenue & Channel Split (5 Equal Columns) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
              {primaryCards.map((card) => (
                <button
                  key={card.id}
                  type="button"
                  onClick={() => onNavigateSection(card.targetTab)}
                  data-rh-glow="card"
                  className={`rh-card-interactive relative overflow-hidden text-left rounded-2xl border bg-gradient-to-br p-4 shadow-card transition-all duration-200 hover:shadow-hover hover:-translate-y-0.5 group ${card.surface}`}
                >
                  <div className={`absolute top-0 left-0 right-0 h-[3px] bg-gradient-to-r ${card.topBar}`} />
                  <div aria-hidden className={`pointer-events-none absolute -right-5 -bottom-5 w-20 h-20 rounded-full blur-2xl ${card.glowDot}`} />
                  <div className="relative flex items-start justify-between gap-2 pt-0.5">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-105 ${card.iconWrap}`}>
                      {card.icon}
                    </div>
                    <span className="w-6 h-6 rounded-full bg-white/90 border border-slate-200/80 text-slate-400 group-hover:bg-blue-600 group-hover:text-white group-hover:border-blue-600 flex items-center justify-center transition-colors shrink-0">
                      <ArrowUpRight className="w-3.5 h-3.5" />
                    </span>
                  </div>
                  <div className="relative mt-3 text-[11px] font-bold uppercase tracking-wide text-slate-500 truncate">
                    {card.label}
                  </div>
                  <div className="relative mt-0.5 text-2xl font-black text-slate-900 tracking-tight tabular-nums truncate">
                    {card.value}
                  </div>
                  <div className="relative mt-1 text-[11px] text-slate-500 truncate">{card.sub}</div>
                </button>
              ))}
            </div>

            {/* Tier 2: Order Fulfillment Pipeline & Exceptions (12 Equal Cards = 2 Balanced Rows of 6) */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between px-0.5">
                <div className="flex items-center gap-2">
                  <span className="w-1.5 h-4 rounded-full bg-gradient-to-b from-blue-600 to-indigo-600" />
                  <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">
                    {isHindi ? 'ऑर्डर लाइफसाइकिल और स्थिति पाइपलाइन' : 'Order Lifecycle & Fulfillment Pipeline'}
                  </h4>
                </div>
                <span className="text-[11px] font-semibold text-slate-500">
                  {isHindi ? 'विस्तृत कतार खोलने हेतु कार्ड चुनें' : 'Select any stage to open filtered queue'}
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
                {pipelineCards.map((card) => (
                  <button
                    key={card.id}
                    type="button"
                    onClick={() => onNavigateSection(card.targetTab)}
                    data-rh-glow="card"
                    className="rh-card-interactive relative overflow-hidden text-left rounded-2xl border border-slate-200/85 hover:border-blue-400 bg-gradient-to-br from-white via-white to-slate-50/70 p-3.5 shadow-card transition-all duration-200 hover:shadow-hover hover:-translate-y-0.5 group"
                  >
                    <div className={`absolute top-0 left-0 right-0 h-[2.5px] ${card.accent} opacity-80 group-hover:opacity-100`} />
                    <div className="flex items-center justify-between gap-2">
                      <span className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 transition-transform group-hover:scale-105 ${card.iconBg}`}>
                        {card.icon}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-600 transition-colors" />
                    </div>
                    <div className="mt-2.5 text-[11px] font-bold text-slate-600 leading-tight truncate">
                      {card.label}
                    </div>
                    <div className="mt-0.5 text-xl font-black text-slate-900 tabular-nums truncate">
                      {card.value}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-slate-400 truncate">{card.sub}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* 10 Real-Data Analytics Charts */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {renderChartFrame(
                1,
                isHindi ? 'दैनिक ऑर्डर रुझान' : 'Daily Order Trends',
                isHindi ? 'दैनिक कुल, डिलीवर और रद्द ऑर्डर' : 'Daily total, delivered & cancelled volume',
                c.dailyOrderTrends || [],
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={c.dailyOrderTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="total" name={isHindi ? 'कुल' : 'Total'} stroke="#2563eb" strokeWidth={2} />
                    <Line type="monotone" dataKey="delivered" name={isHindi ? 'डिलीवर' : 'Delivered'} stroke="#10b981" strokeWidth={2} />
                    <Line type="monotone" dataKey="cancelled" name={isHindi ? 'रद्द' : 'Cancelled'} stroke="#ef4444" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                2,
                isHindi ? 'मासिक ऑर्डर रुझान' : 'Monthly Order Trends',
                isHindi ? 'मासिक ऑर्डर बनाम पूर्ण डिलीवरी' : 'Monthly total vs delivered comparison',
                c.monthlyOrderTrends || [],
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.monthlyOrderTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Bar dataKey="orders" name={isHindi ? 'ऑर्डर' : 'Orders'} fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="delivered" name={isHindi ? 'डिलीवर' : 'Delivered'} fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                3,
                isHindi ? 'ऑर्डर स्थिति वितरण' : 'Order Status Distribution',
                isHindi ? 'सक्रिय व पूर्ण ऑर्डर विभाजन' : 'Live stage-wise order breakdown',
                c.statusDistribution || [],
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={c.statusDistribution || []} dataKey="count" nameKey="status" cx="50%" cy="50%" outerRadius={78} label>
                      {(c.statusDistribution || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                4,
                isHindi ? 'दैनिक बिक्री (₹)' : 'Daily Sales (INR)',
                isHindi ? 'दैनिक सकल ग्राहक बिक्री' : 'Recognized daily customer revenue',
                c.dailySales || [],
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={c.dailySales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Area type="monotone" dataKey="revenueRupees" name="INR" stroke="#059669" fill="#d1fae5" strokeWidth={2} />
                  </AreaChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                5,
                isHindi ? 'मासिक राजस्व (₹)' : 'Monthly Revenue (INR)',
                isHindi ? 'महीने के अनुसार B2C राजस्व' : 'Month-over-month revenue curve',
                c.monthlyRevenue || [],
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.monthlyRevenue || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="revenueRupees" name="INR" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                6,
                isHindi ? 'डिलीवर बनाम रद्द ऑर्डर' : 'Delivered vs Cancelled Orders',
                isHindi ? 'ऑर्डर पूर्णता और रद्दीकरण तुलना' : 'Completion rate vs cancellation impact',
                c.deliveredVsCancelled || [],
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.deliveredVsCancelled || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="count" name={isHindi ? 'संख्या' : 'Orders'} radius={[6, 6, 0, 0]}>
                      {(c.deliveredVsCancelled || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={['#10b981', '#ef4444', '#f97316', '#3b82f6'][idx % 4]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                7,
                isHindi ? 'भुगतान विधि वितरण' : 'Payment Method Distribution',
                isHindi ? 'COD, UPI और ऑनलाइन भुगतान हिस्सेदारी' : 'Split across COD, UPI & Online methods',
                c.paymentMethodDistribution || [],
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={c.paymentMethodDistribution || []} dataKey="count" nameKey="method" cx="50%" cy="50%" innerRadius={42} outerRadius={78} label>
                      {(c.paymentMethodDistribution || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                8,
                isHindi ? 'शीर्ष बिकने वाले उत्पाद (राजस्व ₹)' : 'Top-Selling Products (Revenue INR)',
                isHindi ? 'सबसे अधिक राजस्व देने वाले SKU' : 'Highest revenue-generating SKUs',
                c.topSellingProducts || [],
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.topSellingProducts || []} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis type="number" tick={{ fontSize: 11 }} />
                    <YAxis dataKey="name" type="category" width={115} tick={{ fontSize: 10 }} />
                    <Tooltip />
                    <Bar dataKey="revenueRupees" name="INR" fill="#8b5cf6" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                9,
                isHindi ? 'सर्वाधिक बार ऑर्डर किए गए उत्पाद' : 'Most Frequently Ordered Products',
                isHindi ? 'ग्राहक द्वारा बार-बार खरीदे गए आइटम' : 'Repeat-ordered items by frequency',
                c.mostFrequentProducts || [],
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={c.mostFrequentProducts || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Bar dataKey="orderFrequency" name={isHindi ? 'ऑर्डर संख्या' : 'Orders'} fill="#14b8a6" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}

              {renderChartFrame(
                10,
                isHindi ? 'रिटर्न और रिफंड रुझान' : 'Return & Refund Trends',
                isHindi ? 'रिटर्न अनुरोध और रिफंड निपटान' : 'Return inspection & refund settlement flow',
                c.returnRefundTrends || [],
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={c.returnRefundTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Line type="monotone" dataKey="returns" name={isHindi ? 'रिटर्न' : 'Returns'} stroke="#f97316" strokeWidth={2} />
                    <Line type="monotone" dataKey="refunds" name={isHindi ? 'रिफंड' : 'Refunds'} stroke="#ec4899" strokeWidth={2} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </>
        )}
      </div>
    );
  };

  // 2. LIFECYCLE ORDER LISTING & ACTION ENGINE
  const renderOrderActions = (o: any) => {
    const busy = busyKey.startsWith(o._id);
    const canAcceptReject = ['pending', 'pending_acceptance', 'awaiting_retailer_confirmation', 'confirmed'].includes(o.status);
    const canStartProcess = ['accepted', 'confirmed'].includes(o.status);
    const canPack = o.status === 'processing';
    const canReadyPickup = o.status === 'packed';
    const canAssignRider = o.fulfillmentType !== 'store_pickup' && ['packed', 'ready_for_pickup', 'ready_for_dispatch'].includes(o.status);
    const canOutForDelivery = o.fulfillmentType !== 'store_pickup' && ['packed', 'ready_for_pickup', 'ready_for_dispatch', 'dispatched'].includes(o.status);
    const canComplete =
      (o.fulfillmentType === 'store_pickup' && o.status === 'ready_for_pickup') ||
      (o.fulfillmentType !== 'store_pickup' && ['out_for_delivery', 'dispatched', 'partially_delivered'].includes(o.status));
    const canCancel = ['pending', 'pending_acceptance', 'confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup'].includes(o.status);

    return (
      <div className="flex flex-wrap gap-1.5 justify-end">
        <Button size="sm" variant="outline" onClick={() => setSelectedOrderId(o._id)}>
          <Eye className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'विवरण' : 'Details'}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>
          <FileText className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'बिल' : 'Invoice'}
        </Button>

        {canAcceptReject && (
          <>
            <Button
              size="sm"
              disabled={busy}
              onClick={() =>
                runAction(`${o._id}-accept`, async () => {
                  await api.post(`/retailer/b2c-orders/${o._id}/accept`, {});
                  onNotifySuccess(isHindi ? `ऑर्डर ${o.orderNumber} स्वीकार किया गया` : `Accepted order ${o.orderNumber}`);
                })
              }
            >
              {isHindi ? 'स्वीकार करें' : 'Accept'}
            </Button>
            <Button
              size="sm"
              variant="danger"
              disabled={busy}
              onClick={() => {
                setRejectReason('');
                setRejectModalOrder({ id: o._id, orderNumber: o.orderNumber, mode: 'reject' });
              }}
            >
              {isHindi ? 'अस्वीकार' : 'Reject'}
            </Button>
          </>
        )}

        {canStartProcess && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              runAction(`${o._id}-proc`, async () => {
                await api.post(`/retailer/b2c-orders/${o._id}/processing`, {});
                onNotifySuccess(isHindi ? `ऑर्डर ${o.orderNumber} प्रोसेसिंग में` : `Order ${o.orderNumber} started processing`);
              })
            }
          >
            {isHindi ? 'प्रोसेस शुरू' : 'Start Processing'}
          </Button>
        )}

        {canPack && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setPackForm({ packageCount: 1, packagingType: 'Carry Crate', weightKg: '', dimensionsCm: '', notes: '' });
              setPackModalOrder(o);
            }}
          >
            {isHindi ? 'पैक करें' : 'Mark Packed'}
          </Button>
        )}

        {canReadyPickup && (
          <Button
            size="sm"
            variant="secondary"
            disabled={busy}
            onClick={() =>
              runAction(`${o._id}-pickup`, async () => {
                await api.post(`/retailer/b2c-orders/${o._id}/ready-for-pickup`, {});
                onNotifySuccess(isHindi ? `ऑर्डर ${o.orderNumber} पिकअप के लिए तैयार` : `Order ${o.orderNumber} marked Ready for Pickup`);
              })
            }
          >
            {isHindi ? 'पिकअप तैयार' : 'Ready for Pickup'}
          </Button>
        )}

        {canAssignRider && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              setSelectedPartnerId(o.deliveryVerification?.deliveryPartnerId || '');
              setAssignModalOrder(o);
            }}
          >
            <UserCheck className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'राइडर चुनें' : 'Assign Rider'}
          </Button>
        )}

        {canOutForDelivery && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              runAction(`${o._id}-ofd`, async () => {
                await api.post(`/retailer/b2c-orders/${o._id}/out-for-delivery`, {});
                onNotifySuccess(isHindi ? `ऑर्डर ${o.orderNumber} डिलीवरी के लिए निकला` : `Order ${o.orderNumber} is Out for Delivery`);
              })
            }
          >
            <Truck className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'डिलीवरी हेतु भेजें' : 'Out for Delivery'}
          </Button>
        )}

        {canComplete && (
          <Button
            size="sm"
            disabled={busy}
            onClick={() => {
              setCompleteForm({
                otpCode: '',
                pickupCode: '',
                proofUrl: '',
                recipientName: o.deliveryAddress?.recipientName || '',
                collectedCodRupees: o.paymentMode === 'cash' ? String(((o.totalPaise || 0) / 100).toFixed(2)) : '',
                notes: '',
              });
              setCompleteModalOrder(o);
            }}
          >
            <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
            {o.fulfillmentType === 'store_pickup'
              ? isHindi ? 'पिकअप सत्यापित' : 'Verify Pickup'
              : isHindi ? 'डिलीवर पूर्ण' : 'Mark Delivered'}
          </Button>
        )}

        {canCancel && (
          <Button
            size="sm"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              setRejectReason('');
              setRejectModalOrder({ id: o._id, orderNumber: o.orderNumber, mode: 'cancel' });
            }}
          >
            {isHindi ? 'रद्द करें' : 'Cancel'}
          </Button>
        )}
      </div>
    );
  };

  const renderOrderListView = () => {
    const rows = ordersData?.items || [];
    const pg = ordersData?.pagination || { page: 1, pages: 1, total: 0 };

    return (
      <div className="space-y-4">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShoppingBag className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-black text-slate-900">
                {isHindi ? 'ऑर्डर सूची' : 'Customer Orders'} ({pg.total})
              </h3>
            </div>
            {activeSection === 'b2c_order_history' && renderDatePresetBar()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isHindi ? 'ऑर्डर #, ग्राहक नाम, फोन, पिनकोड...' : 'Search Order #, customer, mobile, pincode...'}
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs bg-white"
              />
            </div>
            <select
              value={paymentModeFilter}
              onChange={(e) => setPaymentModeFilter(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="all">{isHindi ? 'सभी भुगतान तरीके' : 'All Payment Modes'}</option>
              <option value="cash">COD (Cash)</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="gateway">Online Gateway</option>
              <option value="shopkeeper_credit">Customer Khata</option>
            </select>
            <select
              value={fulfillmentFilter}
              onChange={(e) => setFulfillmentFilter(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="all">{isHindi ? 'सभी डिलीवरी प्रकार' : 'All Fulfillment Types'}</option>
              <option value="shop_delivery">Store Delivery</option>
              <option value="platform_delivery">Platform Delivery</option>
              <option value="store_pickup">Store Pickup</option>
            </select>
            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [f, d] = e.target.value.split(':');
                setSortBy(f);
                setSortDir((d as 'asc' | 'desc') || 'desc');
              }}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="createdAt:desc">{isHindi ? 'नवीनतम पहले' : 'Newest First'}</option>
              <option value="createdAt:asc">{isHindi ? 'पुराने पहले' : 'Oldest First'}</option>
              <option value="totalPaise:desc">{isHindi ? 'उच्चतम राशि' : 'Highest Amount'}</option>
              <option value="totalPaise:asc">{isHindi ? 'न्यूनतम राशि' : 'Lowest Amount'}</option>
            </select>
          </div>
        </Card>

        {ordersLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">{isHindi ? 'लोड हो रहा है...' : 'Loading orders...'}</Card>
        ) : rows.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">
            {isHindi ? 'इस श्रेणी में कोई ग्राहक ऑर्डर नहीं मिला।' : 'No customer orders found in this queue.'}
          </Card>
        ) : (
          <div className="space-y-3">
            {rows.map((o: any) => (
              <Card key={o._id} className="p-4 space-y-3 hover:border-blue-200 transition-colors">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-black text-slate-900">{o.orderNumber}</span>
                      <StatusPill status={o.status} />
                      <Badge className="bg-slate-100 text-slate-700">{o.fulfillmentType?.replace(/_/g, ' ')}</Badge>
                      <Badge className={o.paymentStatus === 'paid' ? 'bg-emerald-50 text-emerald-700' : 'bg-amber-50 text-amber-800'}>
                        {o.paymentMode} • {o.paymentStatus}
                      </Badge>
                    </div>
                    <div className="text-xs text-slate-600 mt-1">
                      <strong>{o.deliveryAddress?.recipientName || o.buyerId?.fullName || 'Customer'}</strong> ({o.deliveryAddress?.mobile || o.buyerId?.mobile}) •{' '}
                      {o.deliveryAddress?.line1}, {o.deliveryAddress?.pincode}
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      {formatDateIST(o.createdAt)} • {o.items?.length || 0} {isHindi ? 'आइटम' : 'items'}
                      {o.deliverySlotWindow ? ` • Slot: ${o.deliverySlotWindow}` : ''}
                      {o.deliveryVerification?.deliveryPartnerName ? ` • Rider: ${o.deliveryVerification.deliveryPartnerName}` : ''}
                      {o.pickupVerification?.pickupCode && o.fulfillmentType === 'store_pickup' ? ` • Pickup Code Ready` : ''}
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="text-base font-black text-slate-900">{formatINR(o.totalPaise || 0)}</div>
                    {o.discountPaise > 0 && (
                      <div className="text-[11px] text-emerald-700">Saved {formatINR(o.discountPaise)}</div>
                    )}
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 text-xs bg-slate-50 p-2 rounded-lg">
                  {(o.items || []).slice(0, 4).map((it: any, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-white border border-slate-200 text-slate-700">
                      {it.name} x{it.quantity} ({formatINR(it.lineTotalPaise || 0)})
                    </span>
                  ))}
                  {(o.items || []).length > 4 && (
                    <span className="px-2 py-0.5 text-slate-500">+{o.items.length - 4} more</span>
                  )}
                </div>

                {renderOrderActions(o)}
              </Card>
            ))}

            {pg.pages > 1 && (
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-slate-500">
                  Page {pg.page} / {pg.pages} ({pg.total} orders)
                </span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                    Prev
                  </Button>
                  <Button size="sm" variant="outline" disabled={page >= pg.pages} onClick={() => setPage((p) => p + 1)}>
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  // 3. RETURN REQUESTS & INSPECTION
  const renderReturnsView = () => (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'ग्राहक रिटर्न अनुरोध एवं निरीक्षण' : 'Customer Return Requests & Inspection'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi
              ? 'केवल सत्यापित री-सेलेबल (सील्ड/अच्छी स्थिति) स्टॉक ही इन्वेंटरी में वापस जोड़ा जाता है।'
              : 'Only verified resalable goods are restored to sellable inventory; damaged/expired goods stay segregated.'}
          </p>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={isHindi ? 'रिटर्न # या ऑर्डर # खोजें...' : 'Search return ref or order #...'}
          className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white w-64"
        />
      </Card>

      {returnsLoading ? (
        <Card className="p-8 text-center text-sm text-slate-500">Loading return requests...</Card>
      ) : returnsData.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">
          {isHindi ? 'कोई रिटर्न अनुरोध उपलब्ध नहीं है।' : 'No customer return requests found.'}
        </Card>
      ) : (
        <div className="space-y-3">
          {returnsData.map((r: any) => (
            <Card key={r._id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-900">{r.returnRef}</span>
                    <StatusPill status={r.status} />
                    <span className="text-xs text-slate-500">Order: <strong>{r.orderNumber}</strong></span>
                    {r.stockRestored && <Badge className="bg-emerald-50 text-emerald-700">Stock Restored</Badge>}
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    Customer: <strong>{r.customerId?.fullName}</strong> ({r.customerId?.mobile}) • Reason: {r.reason}
                  </div>
                </div>
                <div className="text-right">
                  <div className="text-sm font-black">{formatINR(r.requestedAmountPaise || 0)}</div>
                  <div className="text-[11px] text-slate-500">{formatDateIST(r.createdAt)}</div>
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 text-xs bg-slate-50 p-2 rounded-lg">
                {(r.items || []).map((it: any, idx: number) => (
                  <span key={idx} className="px-2 py-0.5 bg-white border border-slate-200 rounded">
                    {it.name} x{it.quantity} ({it.conditionVerified || 'unchecked'})
                  </span>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 justify-end">
                {['requested', 'under_review'].includes(r.status) && (
                  <>
                    <Button
                      size="sm"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        runAction(`ret-app-${r._id}`, async () => {
                          await api.post(`/retailer/b2c-orders/returns/${r._id}/review`, { action: 'approve' });
                          onNotifySuccess(`Return ${r.returnRef} approved`);
                        })
                      }
                    >
                      {isHindi ? 'स्वीकार करें' : 'Approve Return'}
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={Boolean(busyKey)}
                      onClick={() =>
                        runAction(`ret-rej-${r._id}`, async () => {
                          await api.post(`/retailer/b2c-orders/returns/${r._id}/review`, {
                            action: 'reject',
                            reason: 'Rejected after store review',
                          });
                          onNotifySuccess(`Return ${r.returnRef} rejected`);
                        })
                      }
                    >
                      {isHindi ? 'अस्वीकार' : 'Reject'}
                    </Button>
                  </>
                )}

                {r.status === 'approved' && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={Boolean(busyKey)}
                    onClick={() =>
                      runAction(`ret-sch-${r._id}`, async () => {
                        await api.post(`/retailer/b2c-orders/returns/${r._id}/review`, { action: 'schedule_pickup' });
                        onNotifySuccess(`Pickup scheduled for ${r.returnRef}`);
                      })
                    }
                  >
                    {isHindi ? 'पिकअप शेड्यूल' : 'Schedule Pickup'}
                  </Button>
                )}

                {['approved', 'pickup_scheduled', 'inspection_pending', 'received'].includes(r.status) && !r.stockRestored && (
                  <Button
                    size="sm"
                    onClick={() => {
                      setInspectRows(
                        (r.items || []).map((it: any) => ({
                          productId: String(it.productId),
                          name: it.name,
                          quantity: it.quantity,
                          conditionVerified: 'sealed_good',
                          resalableQty: it.quantity,
                          damagedQty: 0,
                        }))
                      );
                      setInspectInitiateRefund(true);
                      setInspectNotes('');
                      setInspectReturn(r);
                    }}
                  >
                    <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                    {isHindi ? 'निरीक्षण और रिस्टॉक' : 'Inspect Goods & Restock'}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );

  // 4. REFUND MANAGEMENT
  const renderRefundsView = () => (
    <div className="space-y-4">
      <Card className="p-4">
        <h3 className="text-sm font-black text-slate-900">
          {isHindi ? 'रिफंड प्रबंधन एवं सत्यापित निपटान' : 'Refund Management & Verified Settlement'}
        </h3>
        <p className="text-xs text-slate-500">
          {isHindi
            ? 'गेटवे सत्यापन, ग्राहक वॉलेट क्रेडिट या मैन्युअल खाता समायोजन के बिना कोई भी रिफंड पूर्ण नहीं माना जाता।'
            : 'Idempotent refund processing with strict over-refund prevention and verified gateway, wallet, or manual settlement.'}
        </p>
      </Card>

      {refundsLoading ? (
        <Card className="p-8 text-center text-sm text-slate-500">Loading refunds...</Card>
      ) : refundsData.length === 0 ? (
        <Card className="p-8 text-center text-sm text-slate-500">
          {isHindi ? 'कोई रिफंड रिकॉर्ड नहीं मिला।' : 'No refund records found for this store.'}
        </Card>
      ) : (
        <div className="space-y-3">
          {refundsData.map((rf: any) => (
            <Card key={rf._id} className="p-4 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black text-slate-900">{rf.refundRef}</span>
                    <StatusPill status={rf.status} />
                    <Badge className="bg-slate-100 text-slate-700">{rf.paymentMethod || 'online'}</Badge>
                    <span className="text-xs text-slate-500">
                      Order: <strong>{rf.orderId?.orderNumber || 'N/A'}</strong>
                    </span>
                  </div>
                  <div className="text-xs text-slate-600 mt-1">
                    Customer: <strong>{rf.requesterId?.fullName}</strong> • Reason: {rf.reason}
                  </div>
                  {rf.gatewayRefundId && (
                    <div className="text-[11px] text-emerald-700 mt-0.5">
                      Verified Ref: <strong>{rf.gatewayRefundId}</strong>
                    </div>
                  )}
                </div>
                <div className="text-right">
                  <div className="text-base font-black text-slate-900">{formatINR(rf.amountPaise || 0)}</div>
                  <div className="text-[11px] text-slate-500">{formatDateIST(rf.createdAt)}</div>
                </div>
              </div>

              {!['successful', 'processed', 'rejected'].includes(rf.status) && (
                <div className="flex flex-wrap gap-2 justify-end">
                  {['requested', 'under_review'].includes(rf.status) && (
                    <>
                      <Button
                        size="sm"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          runAction(`rfd-app-${rf._id}`, async () => {
                            await api.post(`/retailer/b2c-orders/refunds/${rf._id}/action`, { action: 'approve' });
                            onNotifySuccess(`Refund ${rf.refundRef} approved for settlement`);
                          })
                        }
                      >
                        {isHindi ? 'स्वीकृत करें' : 'Approve Refund'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          runAction(`rfd-rej-${rf._id}`, async () => {
                            await api.post(`/retailer/b2c-orders/refunds/${rf._id}/action`, {
                              action: 'reject',
                              reason: 'Rejected during verification',
                            });
                            onNotifySuccess(`Refund ${rf.refundRef} rejected`);
                          })
                        }
                      >
                        {isHindi ? 'अस्वीकार' : 'Reject'}
                      </Button>
                    </>
                  )}
                  {['approved', 'failed'].includes(rf.status) && (
                    <>
                      {!rf.isManualMode && (
                        <Button
                          size="sm"
                          disabled={Boolean(busyKey)}
                          onClick={() =>
                            runAction(`rfd-gw-${rf._id}`, async () => {
                              await api.post(`/retailer/b2c-orders/refunds/${rf._id}/action`, { action: 'process_gateway' });
                              onNotifySuccess(`Gateway refund ${rf.refundRef} processed`);
                            })
                          }
                        >
                          {isHindi ? 'गेटवे रिफंड चलाएं' : 'Process Gateway'}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={Boolean(busyKey)}
                        onClick={() =>
                          runAction(`rfd-wlt-${rf._id}`, async () => {
                            await api.post(`/retailer/b2c-orders/refunds/${rf._id}/action`, { action: 'credit_wallet' });
                            onNotifySuccess(`Refund ${rf.refundRef} credited to Customer Wallet`);
                          })
                        }
                      >
                        {isHindi ? 'वॉलेट में क्रेडिट करें' : 'Credit Customer Wallet'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={Boolean(busyKey)}
                        onClick={() => {
                          setManualRefCode('');
                          setRefundActionNotes('');
                          setManualRefundModal(rf);
                        }}
                      >
                        {isHindi ? 'मैन्युअल पुष्टि' : 'Confirm Manual Settlement'}
                      </Button>
                    </>
                  )}
                </div>
              )}
            </Card>
          ))}
        </div>
      )}
    </div>
  );

  // 5. ORDER REPORTS & CSV EXPORT
  const renderReportsView = () => {
    const s = reportsData?.summary || {};
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'B2C ऑर्डर रिपोर्ट्स एवं प्रदर्शन विश्लेषण' : 'B2C Order Reports & Fulfillment Metrics'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'चयनित समयावधि के अनुसार वास्तविक बिक्री, डिलीवरी और रद्दीकरण डेटा' : 'Actual DB sales, fulfillment speed, cancellation rate, return rate & rider performance'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {renderDatePresetBar()}
            <Button size="sm" variant="outline" onClick={exportReportsCsv}>
              <Download className="w-3.5 h-3.5 mr-1" />
              CSV
            </Button>
          </div>
        </Card>

        {reportsLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Generating report...</Card>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="p-3.5">
                <div className="text-xs text-slate-500">{isHindi ? 'सकल बिक्री' : 'Gross Sales'}</div>
                <div className="text-xl font-black text-slate-900 mt-1">{formatINR(s.grossSalesPaise || 0)}</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-xs text-slate-500">{isHindi ? 'औसत ऑर्डर मूल्य' : 'Avg Order Value'}</div>
                <div className="text-xl font-black text-blue-700 mt-1">{formatINR(s.avgOrderValuePaise || 0)}</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-xs text-slate-500">{isHindi ? 'औसत पूर्ति समय' : 'Avg Fulfillment Time'}</div>
                <div className="text-xl font-black text-emerald-700 mt-1">{s.avgFulfillmentMins ?? 0} mins</div>
              </Card>
              <Card className="p-3.5">
                <div className="text-xs text-slate-500">{isHindi ? 'रद्दीकरण / रिटर्न दर' : 'Cancel / Return Rate'}</div>
                <div className="text-xl font-black text-rose-700 mt-1">
                  {s.cancellationRatePct ?? 0}% / {s.returnRatePct ?? 0}%
                </div>
              </Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="text-sm font-black text-slate-900 mb-3">{isHindi ? 'भुगतान प्रकार सारांश' : 'Payment Mode Breakdown'}</h4>
                <div className="space-y-2 text-xs">
                  {Object.entries(reportsData?.paymentSummary || {}).map(([mode, row]: [string, any]) => (
                    <div key={mode} className="flex justify-between p-2 rounded-lg bg-slate-50">
                      <span className="font-bold uppercase">{mode}</span>
                      <span>{row.orders} orders • <strong>{formatINR(row.amountPaise || 0)}</strong></span>
                    </div>
                  ))}
                  {Object.keys(reportsData?.paymentSummary || {}).length === 0 && (
                    <div className="text-slate-400 py-4 text-center">No payment data in selected period</div>
                  )}
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black text-slate-900 mb-3">{isHindi ? 'डिलीवरी पार्टनर प्रदर्शन' : 'Delivery Partner Performance'}</h4>
                <div className="space-y-2 text-xs">
                  {(reportsData?.deliveryPerformance || []).map((dp: any, idx: number) => (
                    <div key={idx} className="flex justify-between p-2 rounded-lg bg-slate-50">
                      <span className="font-bold">{dp.partnerName}</span>
                      <span>Assigned: {dp.assigned} • Delivered: <strong className="text-emerald-700">{dp.delivered}</strong> • Failed: {dp.failed}</span>
                    </div>
                  ))}
                  {(reportsData?.deliveryPerformance || []).length === 0 && (
                    <div className="text-slate-400 py-4 text-center">No delivery assignments recorded</div>
                  )}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    );
  };

  // 6. ORDER SETTINGS
  const renderSettingsView = () => (
    <Card className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-base font-black text-slate-900">
            {isHindi ? 'B2C ऑर्डर प्रबंधन सेटिंग्स' : 'B2C Order Workflow Settings'}
          </h3>
          <p className="text-xs text-slate-500">
            {isHindi ? 'पिकअप कोड, डिलीवरी OTP, COD सीमा और रिटर्न विंडो कॉन्फ़िगर करें।' : 'Persist pickup verification, delivery OTP, POD requirements, COD limits & alerts in MongoDB.'}
          </p>
        </div>
      </div>

      {!settingsForm ? (
        <div className="text-sm text-slate-500 py-6">Loading order settings...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settingsForm.requirePickupCode)}
              onChange={(e) => setSettingsForm({ ...settingsForm, requirePickupCode: e.target.checked })}
            />
            <span>{isHindi ? 'स्टोर पिकअप कोड सत्यापन अनिवार्य' : 'Require Store Pickup Verification Code'}</span>
          </label>
          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settingsForm.requireDeliveryOtp)}
              onChange={(e) => setSettingsForm({ ...settingsForm, requireDeliveryOtp: e.target.checked })}
            />
            <span>{isHindi ? 'डिलीवरी OTP सत्यापन अनिवार्य' : 'Require Delivery OTP Verification'}</span>
          </label>
          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settingsForm.requireProofOfDelivery)}
              onChange={(e) => setSettingsForm({ ...settingsForm, requireProofOfDelivery: e.target.checked })}
            />
            <span>{isHindi ? 'प्रूफ ऑफ डिलीवरी (POD) अनिवार्य' : 'Require Proof of Delivery (Photo URL)'}</span>
          </label>
          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(settingsForm.codEnabled)}
              onChange={(e) => setSettingsForm({ ...settingsForm, codEnabled: e.target.checked })}
            />
            <span>{isHindi ? 'कैश ऑन डिलीवरी (COD) सक्षम' : 'Cash on Delivery (COD) Enabled'}</span>
          </label>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {isHindi ? 'डिफ़ॉल्ट तैयारी समय (मिनट)' : 'Default Preparation Time (mins)'}
            </label>
            <input
              type="number"
              min={5}
              max={240}
              value={settingsForm.defaultPrepTimeMins ?? 20}
              onChange={(e) => setSettingsForm({ ...settingsForm, defaultPrepTimeMins: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {isHindi ? 'रिटर्न विंडो (दिन)' : 'Return Window (days)'}
            </label>
            <input
              type="number"
              min={0}
              max={30}
              value={settingsForm.returnWindowDays ?? 7}
              onChange={(e) => setSettingsForm({ ...settingsForm, returnWindowDays: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {isHindi ? 'अधिकतम COD राशि (₹)' : 'Max COD Amount (INR)'}
            </label>
            <input
              type="number"
              min={0}
              value={settingsForm.maxCodAmountRupees ?? 10000}
              onChange={(e) => setSettingsForm({ ...settingsForm, maxCodAmountRupees: Number(e.target.value) })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">
              {isHindi ? 'ऑर्डर प्रीफ़िक्स' : 'Order Prefix'}
            </label>
            <input
              type="text"
              value={settingsForm.orderPrefix || 'B2C'}
              onChange={(e) => setSettingsForm({ ...settingsForm, orderPrefix: e.target.value.toUpperCase() })}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
          </div>
          <div className="sm:col-span-2 flex justify-end pt-2">
            <Button
              disabled={Boolean(busyKey)}
              onClick={() =>
                runAction('save-order-settings', async () => {
                  await api.put('/retailer/b2c-orders/settings', {
                    requirePickupCode: Boolean(settingsForm.requirePickupCode),
                    requireDeliveryOtp: Boolean(settingsForm.requireDeliveryOtp),
                    requireProofOfDelivery: Boolean(settingsForm.requireProofOfDelivery),
                    codEnabled: Boolean(settingsForm.codEnabled),
                    defaultPrepTimeMins: Number(settingsForm.defaultPrepTimeMins || 20),
                    returnWindowDays: Number(settingsForm.returnWindowDays || 7),
                    maxCodAmountPaise: Math.round(Number(settingsForm.maxCodAmountRupees || 0) * 100),
                    orderPrefix: settingsForm.orderPrefix || 'B2C',
                    soundAlertEnabled: soundEnabled,
                  });
                  onNotifySuccess(isHindi ? 'ऑर्डर सेटिंग्स सफलतापूर्वक सहेजी गईं' : 'Order settings updated successfully');
                })
              }
            >
              {isHindi ? 'सेटिंग्स सहेजें' : 'Save Order Settings'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );

  return (
    <div className="space-y-4">
      {/* Compact Top Control Bar for Queue / Non-Dashboard Subviews */}
      {!isDashboardView && (
        <div
          data-rh-glow="card"
          className="rh-card-interactive flex flex-wrap items-center justify-between gap-2 bg-gradient-to-r from-white via-white to-sky-50/70 border border-sky-100 rounded-2xl px-4 py-2.5 shadow-card"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-black text-blue-700">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
              <Bell className="w-3.5 h-3.5" />
              {isHindi ? 'रियल-टाइम B2C ऑर्डर इंजन' : 'Real-Time B2C Order Engine'}
            </span>
            <button
              type="button"
              onClick={() => onNavigateSection('b2c_new_orders')}
              className="px-2.5 py-0.5 rounded-full bg-sky-50 border border-sky-200/80 text-sky-700 text-[11px] font-bold hover:bg-sky-100 transition"
            >
              {isHindi ? 'नए ऑर्डर' : 'New Queue'}: {dashData?.kpis?.newOrders ?? 'Live'}
            </button>
          </div>
          <div className="flex items-center gap-2">
            <Button size="sm" variant="outline" onClick={handleToggleSound}>
              {soundEnabled ? <Volume2 className="w-3.5 h-3.5 mr-1" /> : <VolumeX className="w-3.5 h-3.5 mr-1" />}
              {soundEnabled ? (isHindi ? 'साउंड चालू' : 'Sound On') : isHindi ? 'म्यूट' : 'Muted'}
            </Button>
            <Button size="sm" variant="outline" onClick={() => invalidateAllB2c()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'रीफ़्रेश' : 'Refresh'}
            </Button>
          </div>
        </div>
      )}

      {liveAlertBanner && (
        <div className="flex items-center justify-between bg-emerald-600 text-white px-4 py-2.5 rounded-xl text-xs font-bold shadow-sm">
          <span>{liveAlertBanner}</span>
          <button type="button" onClick={() => setLiveAlertBanner('')} className="hover:opacity-75">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {isDashboardView && renderDashboard()}
      {!isDashboardView && !isReturnsView && !isRefundsView && !isReportsView && !isSettingsView && renderOrderListView()}
      {isReturnsView && renderReturnsView()}
      {isRefundsView && renderRefundsView()}
      {isReportsView && renderReportsView()}
      {isSettingsView && renderSettingsView()}

      {/* Reject / Cancel Modal */}
      {rejectModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {rejectModalOrder.mode === 'reject'
                ? isHindi ? `ऑर्डर अस्वीकार करें (${rejectModalOrder.orderNumber})` : `Reject Order ${rejectModalOrder.orderNumber}`
                : isHindi ? `ऑर्डर रद्द करें (${rejectModalOrder.orderNumber})` : `Cancel Order ${rejectModalOrder.orderNumber}`}
            </h4>
            <p className="text-xs text-slate-500">
              {isHindi ? 'कारण अनिवार्य है। आरक्षित स्टॉक स्वचालित रूप से वापस जारी किया जाएगा।' : 'Mandatory reason. Reserved stock will be released and eligible prepaid amounts queued for refund.'}
            </p>
            <textarea
              rows={3}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={isHindi ? 'कम से कम 4 अक्षर लिखें...' : 'Enter clear reason (min 4 characters)...'}
              className="w-full p-2.5 rounded-lg border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setRejectModalOrder(null)}>
                {isHindi ? 'बंद करें' : 'Close'}
              </Button>
              <Button
                size="sm"
                variant="danger"
                disabled={rejectReason.trim().length < 4 || Boolean(busyKey)}
                onClick={() =>
                  runAction(`rc-${rejectModalOrder.id}`, async () => {
                    const ep =
                      rejectModalOrder.mode === 'reject'
                        ? `/retailer/b2c-orders/${rejectModalOrder.id}/reject`
                        : `/retailer/b2c-orders/${rejectModalOrder.id}/cancel`;
                    await api.post(ep, { reason: rejectReason.trim() });
                    onNotifySuccess(
                      rejectModalOrder.mode === 'reject'
                        ? `Order ${rejectModalOrder.orderNumber} rejected`
                        : `Order ${rejectModalOrder.orderNumber} cancelled`
                    );
                    setRejectModalOrder(null);
                  })
                }
              >
                {rejectModalOrder.mode === 'reject' ? (isHindi ? 'अस्वीकार पुष्टि' : 'Confirm Reject') : isHindi ? 'रद्द पुष्टि' : 'Confirm Cancel'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Pack Order Modal */}
      {packModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {isHindi ? `पैकिंग सत्यापन (${packModalOrder.orderNumber})` : `Pack Verification (${packModalOrder.orderNumber})`}
            </h4>
            <div className="space-y-1.5 text-xs bg-slate-50 p-2.5 rounded-lg max-h-32 overflow-auto">
              {(packModalOrder.items || []).map((it: any, idx: number) => (
                <div key={idx} className="flex justify-between">
                  <span>{it.name}</span>
                  <strong>x{it.quantity} verified</strong>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div>
                <label className="font-bold text-slate-600">Package Count</label>
                <input
                  type="number"
                  min={1}
                  value={packForm.packageCount}
                  onChange={(e) => setPackForm({ ...packForm, packageCount: Number(e.target.value) })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 mt-1"
                />
              </div>
              <div>
                <label className="font-bold text-slate-600">Packaging Type</label>
                <input
                  value={packForm.packagingType}
                  onChange={(e) => setPackForm({ ...packForm, packagingType: e.target.value })}
                  className="w-full h-9 px-2.5 rounded-lg border border-slate-200 mt-1"
                />
              </div>
            </div>
            <textarea
              rows={2}
              value={packForm.notes}
              onChange={(e) => setPackForm({ ...packForm, notes: e.target.value })}
              placeholder="Packing notes (optional)..."
              className="w-full p-2.5 rounded-lg border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setPackModalOrder(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction(`pack-${packModalOrder._id}`, async () => {
                    await api.post(`/retailer/b2c-orders/${packModalOrder._id}/packed`, {
                      packageCount: packForm.packageCount,
                      packagingType: packForm.packagingType,
                      weightKg: packForm.weightKg ? Number(packForm.weightKg) : undefined,
                      dimensionsCm: packForm.dimensionsCm || undefined,
                      packagingNotes: packForm.notes || undefined,
                    });
                    onNotifySuccess(`Order ${packModalOrder.orderNumber} packed & verified`);
                    setPackModalOrder(null);
                  })
                }
              >
                {isHindi ? 'पैक पूर्ण करें' : 'Confirm Packed'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Assign Delivery Partner Modal */}
      {assignModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {isHindi ? `डिलीवरी पार्टनर चुनें (${assignModalOrder.orderNumber})` : `Assign Delivery Partner (${assignModalOrder.orderNumber})`}
            </h4>
            <select
              value={selectedPartnerId}
              onChange={(e) => setSelectedPartnerId(e.target.value)}
              className="w-full h-10 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="">-- Select verified delivery partner --</option>
              {partners.map((p: any) => (
                <option key={p._id} value={p._id}>
                  {p.fullName} ({p.vehicleType} • {p.vehicleNumber}) {p.servesOrderPincode ? '✓ Serves Pincode' : ''}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setAssignModalOrder(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={!selectedPartnerId || Boolean(busyKey)}
                onClick={() =>
                  runAction(`assign-${assignModalOrder._id}`, async () => {
                    await api.post(`/retailer/b2c-orders/${assignModalOrder._id}/assign-delivery`, {
                      deliveryPartnerId: selectedPartnerId,
                    });
                    onNotifySuccess(`Delivery partner assigned to ${assignModalOrder.orderNumber}`);
                    setAssignModalOrder(null);
                  })
                }
              >
                {isHindi ? 'नियुक्त करें' : 'Assign Partner'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Complete Delivery / Pickup Verification Modal */}
      {completeModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {completeModalOrder.fulfillmentType === 'store_pickup'
                ? isHindi ? `पिकअप कोड सत्यापन (${completeModalOrder.orderNumber})` : `Verify Pickup (${completeModalOrder.orderNumber})`
                : isHindi ? `डिलीवरी पूर्ण सत्यापन (${completeModalOrder.orderNumber})` : `Verify Delivery (${completeModalOrder.orderNumber})`}
            </h4>
            <div className="space-y-2.5 text-xs">
              {completeModalOrder.fulfillmentType === 'store_pickup' ? (
                <div>
                  <label className="font-bold text-slate-700">Customer Pickup Code (6 digits)</label>
                  <input
                    value={completeForm.pickupCode}
                    onChange={(e) => setCompleteForm({ ...completeForm, pickupCode: e.target.value })}
                    placeholder="Enter 6-digit pickup verification code..."
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1"
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="font-bold text-slate-700">Delivery OTP (4 digits)</label>
                    <input
                      value={completeForm.otpCode}
                      onChange={(e) => setCompleteForm({ ...completeForm, otpCode: e.target.value })}
                      placeholder="Enter customer delivery OTP..."
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700">Proof of Delivery URL (if required)</label>
                    <input
                      value={completeForm.proofUrl}
                      onChange={(e) => setCompleteForm({ ...completeForm, proofUrl: e.target.value })}
                      placeholder="https://..."
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1"
                    />
                  </div>
                </>
              )}
              {completeModalOrder.paymentMode === 'cash' && (
                <div>
                  <label className="font-bold text-slate-700">Collected COD Cash (INR)</label>
                  <input
                    type="number"
                    value={completeForm.collectedCodRupees}
                    onChange={(e) => setCompleteForm({ ...completeForm, collectedCodRupees: e.target.value })}
                    className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1"
                  />
                </div>
              )}
              <div>
                <label className="font-bold text-slate-700">Recipient Name</label>
                <input
                  value={completeForm.recipientName}
                  onChange={(e) => setCompleteForm({ ...completeForm, recipientName: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setCompleteModalOrder(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction(`comp-${completeModalOrder._id}`, async () => {
                    await api.post(`/retailer/b2c-orders/${completeModalOrder._id}/delivered`, {
                      otpCode: completeForm.otpCode || undefined,
                      pickupCode: completeForm.pickupCode || undefined,
                      proofUrl: completeForm.proofUrl || undefined,
                      recipientName: completeForm.recipientName || undefined,
                      collectedCodAmountPaise: completeForm.collectedCodRupees
                        ? Math.round(Number(completeForm.collectedCodRupees) * 100)
                        : undefined,
                      notes: completeForm.notes || undefined,
                    });
                    onNotifySuccess(`Order ${completeModalOrder.orderNumber} marked Delivered`);
                    setCompleteModalOrder(null);
                  })
                }
              >
                {isHindi ? 'डिलीवरी पूर्ण करें' : 'Confirm Completion'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Return Inspection Modal */}
      {inspectReturn && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 bg-white max-h-[90vh] overflow-auto">
            <h4 className="text-base font-black text-slate-900">
              {isHindi ? `रिटर्न निरीक्षण (${inspectReturn.returnRef})` : `Return Goods Inspection (${inspectReturn.returnRef})`}
            </h4>
            <div className="space-y-2.5 text-xs">
              {inspectRows.map((row, idx) => (
                <div key={row.productId} className="p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="font-bold text-slate-900">{row.name} (Returned Qty: {row.quantity})</div>
                  <div className="grid grid-cols-3 gap-2">
                    <select
                      value={row.conditionVerified}
                      onChange={(e) => {
                        const cond = e.target.value as typeof row.conditionVerified;
                        const next = [...inspectRows];
                        next[idx] = {
                          ...row,
                          conditionVerified: cond,
                          resalableQty: cond === 'damaged' || cond === 'expired' ? 0 : row.quantity,
                          damagedQty: cond === 'damaged' || cond === 'expired' ? row.quantity : 0,
                        };
                        setInspectRows(next);
                      }}
                      className="h-8 px-2 rounded border border-slate-200 bg-white"
                    >
                      <option value="sealed_good">Sealed &amp; Resalable</option>
                      <option value="opened_good">Opened &amp; Good</option>
                      <option value="damaged">Damaged (No Restock)</option>
                      <option value="expired">Expired (No Restock)</option>
                    </select>
                    <input
                      type="number"
                      min={0}
                      max={row.quantity}
                      value={row.resalableQty}
                      onChange={(e) => {
                        const resalable = Math.min(row.quantity, Math.max(0, Number(e.target.value)));
                        const next = [...inspectRows];
                        next[idx] = { ...row, resalableQty: resalable, damagedQty: row.quantity - resalable };
                        setInspectRows(next);
                      }}
                      className="h-8 px-2 rounded border border-slate-200"
                      placeholder="Resalable"
                    />
                    <input
                      type="number"
                      min={0}
                      max={row.quantity}
                      value={row.damagedQty}
                      readOnly
                      className="h-8 px-2 rounded border border-slate-200 bg-slate-50"
                      placeholder="Damaged"
                    />
                  </div>
                </div>
              ))}
            </div>
            <label className="flex items-center gap-2 text-xs font-bold">
              <input
                type="checkbox"
                checked={inspectInitiateRefund}
                onChange={(e) => setInspectInitiateRefund(e.target.checked)}
              />
              <span>{isHindi ? 'स्वीकृत राशि के लिए रिफंड अनुरोध बनाएं' : 'Queue verified refund request after inspection'}</span>
            </label>
            <textarea
              rows={2}
              value={inspectNotes}
              onChange={(e) => setInspectNotes(e.target.value)}
              placeholder="Inspection remarks..."
              className="w-full p-2.5 rounded-lg border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setInspectReturn(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction(`inspect-${inspectReturn._id}`, async () => {
                    await api.post(`/retailer/b2c-orders/returns/${inspectReturn._id}/inspect`, {
                      inspections: inspectRows.map((r) => ({
                        productId: r.productId,
                        conditionVerified: r.conditionVerified,
                        resalableQty: r.resalableQty,
                        damagedQty: r.damagedQty,
                      })),
                      initiateRefund: inspectInitiateRefund,
                      notes: inspectNotes || undefined,
                    });
                    onNotifySuccess(`Return ${inspectReturn.returnRef} inspected cleanly`);
                    setInspectReturn(null);
                  })
                }
              >
                {isHindi ? 'निरीक्षण सहेजें' : 'Submit Inspection'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Manual Refund Confirmation Modal */}
      {manualRefundModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {isHindi ? `मैन्युअल रिफंड पुष्टि (${manualRefundModal.refundRef})` : `Confirm Manual Refund (${manualRefundModal.refundRef})`}
            </h4>
            <p className="text-xs text-slate-500">
              Amount: <strong>{formatINR(manualRefundModal.amountPaise || 0)}</strong>. Enter verified UPI UTR / Cash receipt / Khata credit reference.
            </p>
            <input
              value={manualRefCode}
              onChange={(e) => setManualRefCode(e.target.value)}
              placeholder="UTR / Receipt / Reversal Reference #"
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs"
            />
            <textarea
              rows={2}
              value={refundActionNotes}
              onChange={(e) => setRefundActionNotes(e.target.value)}
              placeholder="Settlement notes..."
              className="w-full p-2.5 rounded-lg border border-slate-200 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setManualRefundModal(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={!manualRefCode.trim() || Boolean(busyKey)}
                onClick={() =>
                  runAction(`mrfd-${manualRefundModal._id}`, async () => {
                    await api.post(`/retailer/b2c-orders/refunds/${manualRefundModal._id}/action`, {
                      action: 'confirm_manual',
                      manualReference: manualRefCode.trim(),
                      notes: refundActionNotes || undefined,
                    });
                    onNotifySuccess(`Manual refund ${manualRefundModal.refundRef} settled`);
                    setManualRefundModal(null);
                  })
                }
              >
                {isHindi ? 'पुष्टि करें' : 'Confirm Settlement'}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Order Detail & Timeline Modal */}
      {selectedOrderId && orderDetail?.order && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-4 bg-white max-h-[90vh] overflow-auto">
            <div className="flex items-start justify-between">
              <div>
                <h4 className="text-base font-black text-slate-900">
                  {orderDetail.order.orderNumber} — <StatusPill status={orderDetail.order.status} />
                </h4>
                <div className="text-xs text-slate-500 mt-0.5">
                  {formatDateIST(orderDetail.order.createdAt)} • {orderDetail.order.paymentMode} ({orderDetail.order.paymentStatus})
                </div>
              </div>
              <button type="button" onClick={() => setSelectedOrderId(null)} className="p-1 text-slate-500 hover:text-slate-800">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-xl">
              <div>
                <div className="font-bold text-slate-500">Customer &amp; Address</div>
                <div className="font-bold text-slate-900 mt-0.5">{orderDetail.order.deliveryAddress?.recipientName}</div>
                <div>{orderDetail.order.deliveryAddress?.mobile}</div>
                <div>{orderDetail.order.deliveryAddress?.line1}, {orderDetail.order.deliveryAddress?.city} - {orderDetail.order.deliveryAddress?.pincode}</div>
              </div>
              <div>
                <div className="font-bold text-slate-500">Totals &amp; Fulfillment</div>
                <div>Type: <strong>{orderDetail.order.fulfillmentType}</strong></div>
                <div>Subtotal: {formatINR(orderDetail.order.subtotalPaise)} | Tax: {formatINR(orderDetail.order.taxPaise)}</div>
                <div>Discount: {formatINR(orderDetail.order.discountPaise)} | Delivery: {formatINR(orderDetail.order.deliveryFeePaise)}</div>
                <div className="text-sm font-black text-blue-700 mt-0.5">Total: {formatINR(orderDetail.order.totalPaise)}</div>
              </div>
            </div>

            <div>
              <h5 className="text-xs font-black text-slate-700 mb-2">Line Items (Immutable Snapshot)</h5>
              <div className="space-y-1.5 text-xs">
                {(orderDetail.order.items || []).map((it: any, idx: number) => (
                  <div key={idx} className="flex justify-between p-2 rounded-lg border border-slate-100">
                    <span>{it.name} ({it.sku}) • {it.quantity} x {formatINR(it.unitPricePaise)}</span>
                    <strong>{formatINR(it.lineTotalPaise)}</strong>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h5 className="text-xs font-black text-slate-700 mb-2">Audit Status Timeline</h5>
              <div className="space-y-1.5 text-xs max-h-40 overflow-auto">
                {(orderDetail.order.statusHistory || []).map((h: any, idx: number) => (
                  <div key={idx} className="flex justify-between text-slate-600 border-b border-slate-100 pb-1">
                    <span><strong>{h.status}</strong> — {h.note || h.actorRole}</span>
                    <span>{formatDateIST(h.timestamp)}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Printable Immutable Invoice Modal */}
      {invoiceOrderId && invoiceDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-6 space-y-4 bg-white max-h-[90vh] overflow-auto">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-xs font-bold uppercase text-blue-700">Tax / Order Invoice Snapshot</div>
                <h4 className="text-lg font-black text-slate-900">{invoiceDetail.invoiceNumber}</h4>
                <div className="text-xs text-slate-500">Order: {invoiceDetail.orderNumber} • Date: {formatDateIST(invoiceDetail.invoiceDate)}</div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5 mr-1" /> Print
                </Button>
                <button type="button" onClick={() => setInvoiceOrderId(null)} className="p-1 text-slate-500 hover:text-slate-800">
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-bold text-slate-500">Seller</div>
                <div className="font-bold text-slate-900">{invoiceDetail.seller?.name}</div>
                <div>GSTIN: {invoiceDetail.seller?.gstNumber}</div>
                <div>{invoiceDetail.seller?.address}, {invoiceDetail.seller?.city} - {invoiceDetail.seller?.pincode}</div>
              </div>
              <div>
                <div className="font-bold text-slate-500">Bill To</div>
                <div className="font-bold text-slate-900">{invoiceDetail.buyer?.name}</div>
                <div>{invoiceDetail.buyer?.mobile}</div>
                <div>{invoiceDetail.buyer?.address?.line1}, {invoiceDetail.buyer?.address?.city} - {invoiceDetail.buyer?.address?.pincode}</div>
              </div>
            </div>

            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-1.5">Item</th>
                  <th className="py-1.5">Qty</th>
                  <th className="py-1.5">Rate</th>
                  <th className="py-1.5">Tax</th>
                  <th className="py-1.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {(invoiceDetail.items || []).map((it: any, i: number) => (
                  <tr key={i} className="border-b border-slate-100">
                    <td className="py-1.5 font-medium">{it.name}</td>
                    <td className="py-1.5">{it.quantity}</td>
                    <td className="py-1.5">{formatINR(it.unitPricePaise)}</td>
                    <td className="py-1.5">{formatINR(it.taxPaise)}</td>
                    <td className="py-1.5 text-right font-bold">{formatINR(it.lineTotalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="flex justify-end">
              <div className="w-64 space-y-1 text-xs">
                <div className="flex justify-between"><span>Subtotal</span><span>{formatINR(invoiceDetail.totals?.subtotalPaise)}</span></div>
                <div className="flex justify-between"><span>CGST / SGST / IGST</span><span>{formatINR(invoiceDetail.totals?.taxPaise)}</span></div>
                <div className="flex justify-between"><span>Delivery + COD Fee</span><span>{formatINR((invoiceDetail.totals?.deliveryFeePaise || 0) + (invoiceDetail.totals?.codFeePaise || 0))}</span></div>
                <div className="flex justify-between"><span>Discount</span><span>-{formatINR(invoiceDetail.totals?.discountPaise)}</span></div>
                <div className="flex justify-between text-sm font-black border-t border-slate-200 pt-1.5">
                  <span>Grand Total</span><span>{formatINR(invoiceDetail.totals?.totalPaise)}</span>
                </div>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
