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
  Activity,
  CreditCard,
  Download,
  Edit3,
  Eye,
  FileText,
  IndianRupee,
  Lock,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Tag,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../../utils/format';

export type CrmSubTab =
  | 'crm_customer_dashboard'
  | 'crm_all_customers'
  | 'crm_new_customers'
  | 'crm_regular_customers'
  | 'crm_customer_profiles'
  | 'crm_purchase_history'
  | 'crm_sales_analytics'
  | 'crm_credit_eligibility'
  | 'crm_credit_outstanding'
  | 'crm_payment_history'
  | 'crm_customer_segments'
  | 'crm_customer_activity'
  | 'crm_customer_reports'
  | 'crm_customer_settings';

interface Props {
  activeSection: CrmSubTab;
  onNavigateSection: (tab: CrmSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DATE_PRESETS = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'yesterday', en: 'Yesterday', hi: 'कल' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'इस माह' },
  { id: 'last_month', en: 'Last Month', hi: 'पिछले माह' },
  { id: 'this_year', en: 'This Year', hi: 'इस वर्ष' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const CHART_COLORS = ['#1d4ed8', '#10b981', '#f59e0b', '#8b5cf6', '#ef4444', '#0ea5e9', '#14b8a6', '#ec4899'];

const SEGMENTS_LIST = [
  { id: 'all', en: 'All Segments', hi: 'सभी वर्ग' },
  { id: 'new_customers', en: 'New Customers', hi: 'नए ग्राहक' },
  { id: 'regular_customers', en: 'Regular Customers', hi: 'नियमित ग्राहक' },
  { id: 'high_value', en: 'High-Value Customers', hi: 'उच्च-मूल्य ग्राहक' },
  { id: 'frequent_buyers', en: 'Frequent Buyers', hi: 'नियमित खरीदार' },
  { id: 'recently_active', en: 'Recently Active', hi: 'हाल ही में सक्रिय' },
  { id: 'inactive_customers', en: 'Inactive Customers', hi: 'निष्क्रिय ग्राहक' },
  { id: 'credit_customers', en: 'Credit Customers', hi: 'क्रेडिट ग्राहक' },
  { id: 'overdue_credit', en: 'Overdue Credit', hi: 'अतिदेय क्रेडिट' },
  { id: 'high_frequency', en: 'High Frequency', hi: 'उच्च आवृत्ति' },
  { id: 'low_frequency', en: 'Low Frequency', hi: 'कम आवृत्ति' },
];

const REPORT_TYPES = [
  { id: 'all_customers', en: '1. Customer Registration Report', hi: '1. ग्राहक पंजीकरण रिपोर्ट' },
  { id: 'new_customers', en: '2. New Customer Report', hi: '2. नए ग्राहक रिपोर्ट' },
  { id: 'regular_customers', en: '3. Regular Customer Report', hi: '3. नियमित ग्राहक रिपोर्ट' },
  { id: 'customer_purchase', en: '4. Customer Purchase Report', hi: '4. ग्राहक खरीद रिपोर्ट' },
  { id: 'customer_sales', en: '5. Customer Sales Report', hi: '5. ग्राहक बिक्री रिपोर्ट' },
  { id: 'lifetime_value', en: '6. Customer Lifetime Value Report', hi: '6. ग्राहक आजीवन मूल्य रिपोर्ट' },
  { id: 'credit', en: '7. Customer Credit Report', hi: '7. ग्राहक क्रेडिट रिपोर्ट' },
  { id: 'credit_outstanding', en: '8. Credit Outstanding Report', hi: '8. बकाया क्रेडिट रिपोर्ट' },
  { id: 'payment_history', en: '9. Payment History Report', hi: '9. भुगतान इतिहास रिपोर्ट' },
  { id: 'retention', en: '10. Customer Retention Report', hi: '10. ग्राहक प्रतिधारण रिपोर्ट' },
  { id: 'inactive_customers', en: '11. Inactive Customer Report', hi: '11. निष्क्रिय ग्राहक रिपोर्ट' },
  { id: 'top_customers', en: '12. Top Customers Report', hi: '12. शीर्ष ग्राहक रिपोर्ट' },
];

export function RetailerCustomerCrmModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const [datePreset, setDatePreset] = useState<string>('last_30_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [search, setSearch] = useState('');
  const [listFilter, setListFilter] = useState('all');
  const [sortBy, setSortBy] = useState('recent_purchase');
  const [segmentFilter, setSegmentFilter] = useState('all');
  const [reportType, setReportType] = useState('all_customers');
  const [payMethodFilter, setPayMethodFilter] = useState('all');
  const [payStatusFilter, setPayStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [invoiceOrderId, setInvoiceOrderId] = useState<string>('');
  const [busyKey, setBusyKey] = useState('');

  // Note & Tag & Credit modal state
  const [newNote, setNewNote] = useState('');
  const [editingNote, setEditingNote] = useState<{ id: string; content: string } | null>(null);
  const [newTagInput, setNewTagInput] = useState('');
  const [creditModalCustomer, setCreditModalCustomer] = useState<{
    customerId: string;
    fullName: string;
    limitRupees: string;
    durationDays: 7 | 15 | 30;
    repayRupees: string;
    payRef: string;
    reason: string;
    mode: 'limit' | 'repay' | 'reject';
    requestId?: string;
  } | null>(null);

  useEffect(() => {
    setPage(1);
  }, [activeSection, search, listFilter, sortBy, segmentFilter, payMethodFilter, payStatusFilter, datePreset]);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-crm-') });
    };
    window.addEventListener('rh:customer-crm-event', handler);
    return () => window.removeEventListener('rh:customer-crm-event', handler);
  }, [qc]);

  const dateQueryStr = useMemo(() => {
    const p = new URLSearchParams({ datePreset });
    if (datePreset === 'custom' && startDate) p.set('startDate', startDate);
    if (datePreset === 'custom' && endDate) p.set('endDate', endDate);
    return p.toString();
  }, [datePreset, startDate, endDate]);

  // 1. Dashboard query
  const { data: dashData, isLoading: dashLoading } = useQuery({
    queryKey: ['retailer-crm-dashboard', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/customers/dashboard?${dateQueryStr}`)).data.data,
    enabled: activeSection === 'crm_customer_dashboard',
    refetchInterval: 25_000,
  });

  // 2. Customer listing query (shared cleanly for all, new, regular, profiles picker, credit eligibility, credit outstanding, segments)
  const effectiveFilter =
    activeSection === 'crm_new_customers'
      ? 'new'
      : activeSection === 'crm_regular_customers'
        ? 'regular'
        : activeSection === 'crm_credit_outstanding'
          ? listFilter === 'all'
            ? 'credit_outstanding'
            : listFilter
          : listFilter;

  const { data: listData, isLoading: listLoading } = useQuery({
    queryKey: ['retailer-crm-list', activeSection, effectiveFilter, segmentFilter, search, sortBy, page, dateQueryStr],
    queryFn: async () => {
      const q = new URLSearchParams({
        filter: effectiveFilter,
        sortBy: activeSection === 'crm_credit_outstanding' ? 'highest_credit' : sortBy,
        page: String(page),
        limit: '15',
      });
      if (search.trim()) q.set('search', search.trim());
      if (activeSection === 'crm_customer_segments' && segmentFilter !== 'all') q.set('segment', segmentFilter);
      if (activeSection === 'crm_new_customers') {
        q.set('datePreset', datePreset);
        if (datePreset === 'custom' && startDate) q.set('startDate', startDate);
        if (datePreset === 'custom' && endDate) q.set('endDate', endDate);
      }
      return (await api.get(`/retailer/customers?${q.toString()}`)).data.data;
    },
    enabled: [
      'crm_all_customers',
      'crm_new_customers',
      'crm_regular_customers',
      'crm_customer_profiles',
      'crm_purchase_history',
      'crm_credit_eligibility',
      'crm_credit_outstanding',
      'crm_customer_segments',
    ].includes(activeSection),
    refetchInterval: 25_000,
  });

  // Auto-select first customer for Profile / Purchase History pages when none selected
  const effectiveCustomerId = selectedCustomerId || listData?.items?.[0]?.customerId || '';

  // 3. Profile Query
  const { data: profileData, isLoading: profileLoading } = useQuery({
    queryKey: ['retailer-crm-profile', effectiveCustomerId],
    queryFn: async () => (await api.get(`/retailer/customers/${effectiveCustomerId}`)).data.data,
    enabled: activeSection === 'crm_customer_profiles' && Boolean(effectiveCustomerId),
  });

  // 4. Customer Purchases Query
  const { data: purchasesData, isLoading: purchasesLoading } = useQuery({
    queryKey: ['retailer-crm-purchases', effectiveCustomerId, search, page],
    queryFn: async () => {
      const q = new URLSearchParams({ page: String(page), limit: '15' });
      if (search.trim()) q.set('search', search.trim());
      return (await api.get(`/retailer/customers/${effectiveCustomerId}/purchases?${q.toString()}`)).data.data;
    },
    enabled: activeSection === 'crm_purchase_history' && Boolean(effectiveCustomerId),
  });

  // 5. Sales Analytics Query
  const { data: salesData, isLoading: salesLoading } = useQuery({
    queryKey: ['retailer-crm-sales', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/customers/sales-analytics?${dateQueryStr}`)).data.data,
    enabled: activeSection === 'crm_sales_analytics',
  });

  // 6. Payment History Query
  const { data: paymentsData, isLoading: paymentsLoading } = useQuery({
    queryKey: ['retailer-crm-payments', search, payMethodFilter, payStatusFilter, page, dateQueryStr],
    queryFn: async () => {
      const q = new URLSearchParams({ page: String(page), limit: '20' });
      if (search.trim()) q.set('search', search.trim());
      if (payMethodFilter !== 'all') q.set('paymentMethod', payMethodFilter);
      if (payStatusFilter !== 'all') q.set('status', payStatusFilter);
      q.set('datePreset', datePreset);
      return (await api.get(`/retailer/customers/payment-history?${q.toString()}`)).data.data;
    },
    enabled: activeSection === 'crm_payment_history',
  });

  // 7. Activity Query
  const { data: activityData = [], isLoading: activityLoading } = useQuery({
    queryKey: ['retailer-crm-activity'],
    queryFn: async () => (await api.get('/retailer/customers/activity')).data.data,
    enabled: activeSection === 'crm_customer_activity',
    refetchInterval: 25_000,
  });

  // 8. Reports Query
  const { data: reportsData, isLoading: reportsLoading } = useQuery({
    queryKey: ['retailer-crm-reports', reportType, dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/customers/reports?reportType=${reportType}&${dateQueryStr}`)).data.data,
    enabled: activeSection === 'crm_customer_reports',
  });

  // 9. Settings Query
  const { data: settingsData } = useQuery({
    queryKey: ['retailer-crm-settings'],
    queryFn: async () => (await api.get('/retailer/customers/settings')).data.data,
    enabled: activeSection === 'crm_customer_settings',
  });
  const [settingsForm, setSettingsForm] = useState<any>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) {
      setSettingsForm({
        ...settingsData,
        highValueMinRupees: Math.round((settingsData.highValueMinSpentPaise || 500000) / 100),
        creditMinSpendRupees: Math.round((settingsData.creditEligibilityMinSpendPaise || 100000) / 100),
      });
    }
  }, [settingsData, settingsForm]);

  const { data: invoiceDetail } = useQuery({
    queryKey: ['retailer-crm-invoice', invoiceOrderId],
    queryFn: async () => (await api.get(`/retailer/b2c-orders/${invoiceOrderId}/invoice`)).data.data,
    enabled: Boolean(invoiceOrderId),
  });

  const invalidateAllCrm = async () => {
    await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-crm-') });
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
      await invalidateAllCrm();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusyKey('');
    }
  };

  const openProfile = (customerId: string) => {
    setSelectedCustomerId(customerId);
    onNavigateSection('crm_customer_profiles');
  };

  const exportReportCsv = () => {
    const rows = (reportsData?.rows || []) as Array<any>;
    if (!rows.length) {
      onNotifyError(isHindi ? 'निर्यात के लिए कोई डेटा नहीं।' : 'No rows available to export.');
      return;
    }
    const isPay = reportType === 'payment_history';
    const headers = isPay
      ? ['Transaction ID', 'Order #', 'Customer', 'Date', 'Method', 'Amount INR', 'Status']
      : ['Customer Code', 'Name', 'Mobile', 'City', 'Pincode', 'Orders', 'Net Sales INR', 'Credit Outstanding INR', 'Type', 'Eligibility'];
    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        isPay
          ? [r.transactionId, r.orderNumber || '', `"${r.customerName}"`, new Date(r.paymentDate).toISOString(), r.paymentMethod, ((r.amountPaise || 0) / 100).toFixed(2), r.paymentStatus].join(',')
          : [r.customerCode, `"${r.fullName}"`, r.mobile, r.city || '', r.pincode || '', r.totalOrders, ((r.netPurchaseValuePaise || 0) / 100).toFixed(2), ((r.creditOutstandingPaise || 0) / 100).toFixed(2), r.customerType, r.creditEligibilityStatus].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `crm-${reportType}-${datePreset}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const renderDatePresets = () => (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex flex-wrap gap-1.5">
        {DATE_PRESETS.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setDatePreset(p.id)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
              datePreset === p.id ? 'bg-blue-600 text-white shadow-sm' : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            {isHindi ? p.hi : p.en}
          </button>
        ))}
      </div>
      {datePreset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-200 text-xs bg-white" />
          <span className="text-xs text-slate-400">→</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-8 px-2 rounded-lg border border-slate-200 text-xs bg-white" />
        </div>
      )}
    </div>
  );

  // PAGE 1: CUSTOMER DASHBOARD (20 KPIs + 10 CHARTS)
  const renderDashboard = () => {
    const k = dashData?.kpis || {};
    const c = dashData?.charts || {};
    const cards: Array<{ label: string; value: string | number; tone: string; filter?: string; tab: CrmSubTab }> = [
      { label: isHindi ? 'कुल ग्राहक' : 'Total Customers', value: k.totalCustomers ?? 0, tone: 'from-blue-600 to-indigo-700 text-white', filter: 'all', tab: 'crm_all_customers' },
      { label: isHindi ? 'नए ग्राहक' : 'New Customers', value: k.newCustomers ?? 0, tone: 'bg-sky-50 text-sky-900 border-sky-200', filter: 'new', tab: 'crm_new_customers' },
      { label: isHindi ? 'सक्रिय ग्राहक' : 'Active Customers', value: k.activeCustomers ?? 0, tone: 'bg-emerald-50 text-emerald-900 border-emerald-200', filter: 'active', tab: 'crm_all_customers' },
      { label: isHindi ? 'नियमित ग्राहक' : 'Regular Customers', value: k.regularCustomers ?? 0, tone: 'bg-indigo-50 text-indigo-900 border-indigo-200', filter: 'regular', tab: 'crm_regular_customers' },
      { label: isHindi ? 'निष्क्रिय ग्राहक' : 'Inactive Customers', value: k.inactiveCustomers ?? 0, tone: 'bg-slate-100 text-slate-800 border-slate-200', filter: 'inactive', tab: 'crm_all_customers' },
      { label: isHindi ? 'ऑर्डर वाले ग्राहक' : 'With Orders', value: k.customersWithOrders ?? 0, tone: 'bg-teal-50 text-teal-900 border-teal-200', filter: 'with_orders', tab: 'crm_all_customers' },
      { label: isHindi ? 'बिना ऑर्डर ग्राहक' : 'Without Orders', value: k.customersWithoutOrders ?? 0, tone: 'bg-amber-50 text-amber-900 border-amber-200', filter: 'without_orders', tab: 'crm_all_customers' },
      { label: isHindi ? 'आज के नए ग्राहक' : "Today's New", value: k.todaysNewCustomers ?? 0, tone: 'bg-cyan-50 text-cyan-900 border-cyan-200', filter: 'new', tab: 'crm_new_customers' },
      { label: isHindi ? 'मासिक नए ग्राहक' : 'Monthly New', value: k.monthlyNewCustomers ?? 0, tone: 'bg-violet-50 text-violet-900 border-violet-200', filter: 'new', tab: 'crm_new_customers' },
      { label: isHindi ? 'कुल खरीद ऑर्डर' : 'Total Purchase Orders', value: k.totalPurchaseOrders ?? 0, tone: 'bg-white border-slate-200', filter: 'with_orders', tab: 'crm_purchase_history' },
      { label: isHindi ? 'कुल ग्राहक बिक्री' : 'Total Customer Sales', value: formatINR(k.totalCustomerSalesPaise ?? 0), tone: 'bg-emerald-600 text-white', tab: 'crm_sales_analytics' },
      { label: isHindi ? 'आज की ग्राहक बिक्री' : "Today's Customer Sales", value: formatINR(k.todaysCustomerSalesPaise ?? 0), tone: 'bg-green-50 text-green-900 border-green-200', tab: 'crm_sales_analytics' },
      { label: isHindi ? 'मासिक ग्राहक बिक्री' : 'Monthly Customer Sales', value: formatINR(k.monthlyCustomerSalesPaise ?? 0), tone: 'bg-blue-50 text-blue-900 border-blue-200', tab: 'crm_sales_analytics' },
      { label: isHindi ? 'औसत ऑर्डर मूल्य' : 'Avg Order Value', value: formatINR(k.averageOrderValuePaise ?? 0), tone: 'bg-white border-slate-200', tab: 'crm_sales_analytics' },
      { label: isHindi ? 'औसत ग्राहक मूल्य (LTV)' : 'Avg Customer LTV', value: formatINR(k.averageCustomerLifetimeValuePaise ?? 0), tone: 'bg-purple-50 text-purple-900 border-purple-200', tab: 'crm_sales_analytics' },
      { label: isHindi ? 'क्रेडिट-पात्र ग्राहक' : 'Credit-Eligible', value: k.totalCreditEligibleCustomers ?? 0, tone: 'bg-yellow-50 text-yellow-900 border-yellow-200', filter: 'credit_eligible', tab: 'crm_credit_eligibility' },
      { label: isHindi ? 'सक्रिय क्रेडिट ग्राहक' : 'Active Retailer Credit', value: k.customersWithActiveCredit ?? 0, tone: 'bg-indigo-50 text-indigo-900 border-indigo-200', tab: 'crm_credit_outstanding' },
      { label: isHindi ? 'कुल बकाया क्रेडिट' : 'Credit Outstanding', value: formatINR(k.totalCreditOutstandingPaise ?? 0), tone: 'bg-orange-50 text-orange-900 border-orange-200', filter: 'credit_outstanding', tab: 'crm_credit_outstanding' },
      { label: isHindi ? 'अतिदेय क्रेडिट राशि' : 'Overdue Credit', value: formatINR(k.overdueCreditAmountPaise ?? 0), tone: 'bg-rose-50 text-rose-900 border-rose-200', filter: 'overdue', tab: 'crm_credit_outstanding' },
      { label: isHindi ? 'प्राप्त कुल भुगतान' : 'Payments Received', value: formatINR(k.totalPaymentsReceivedPaise ?? 0), tone: 'bg-slate-900 text-white', tab: 'crm_payment_history' },
    ];

    return (
      <div className="space-y-5">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-blue-50 via-white to-indigo-50 border-blue-100">
          <div>
            <h3 className="text-base font-black text-slate-900">
              {isHindi ? 'ग्राहक प्रबंधन (CRM) लाइव डैशबोर्ड' : 'Retailer Customer Relationship Dashboard'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'आपके स्टोर से जुड़े ग्राहकों के वास्तविक ऑर्डर, भुगतान और उधार खाते' : 'Real store-isolated customer relationships from B2C orders, payments & Khata ledger'}
            </p>
          </div>
          {renderDatePresets()}
        </Card>

        {dashLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading customer analytics...</Card>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3">
              {cards.map((card, i) => {
                const isGrad = card.tone.includes('text-white');
                return (
                  <button
                    key={i}
                    type="button"
                    onClick={() => {
                      if (card.filter) setListFilter(card.filter);
                      onNavigateSection(card.tab);
                    }}
                    className={`text-left rounded-2xl p-3.5 transition-all hover:-translate-y-0.5 hover:shadow-md border ${
                      isGrad ? `bg-gradient-to-br ${card.tone} border-transparent` : card.tone
                    }`}
                  >
                    <div className={`text-[11px] font-bold uppercase tracking-wide ${isGrad ? 'text-white/85' : 'opacity-75'}`}>
                      {card.label}
                    </div>
                    <div className="text-lg font-black mt-1 truncate">{card.value}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* 1. Customer Registration Trends */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '1. ग्राहक पंजीकरण / जुड़ाव रुझान' : '1. Customer Registration Trends'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <AreaChart data={c.registrationTrends || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Area type="monotone" dataKey="acquired" name={isHindi ? 'ग्राहक' : 'Customers'} stroke="#2563eb" fill="#dbeafe" strokeWidth={2} />
                    </AreaChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 2. New vs Regular Customers */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '2. नए बनाम नियमित ग्राहक' : '2. New vs Regular Customers'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={c.newVsRegular || []} dataKey="count" nameKey="segment" cx="50%" cy="50%" outerRadius={75} label>
                        {(c.newVsRegular || []).map((_: unknown, idx: number) => (
                          <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 3. Daily Customer Sales */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '3. दैनिक ग्राहक बिक्री (₹)' : '3. Daily Customer Sales (INR)'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={c.dailyCustomerSales || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Line type="monotone" dataKey="salesRupees" name="INR" stroke="#10b981" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 4. Monthly Customer Revenue */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '4. मासिक ग्राहक राजस्व (₹)' : '4. Monthly Customer Revenue (INR)'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.monthlyCustomerRevenue || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="revenueRupees" name="INR" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 5. Customer Purchase Frequency */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '5. ग्राहक खरीद आवृत्ति' : '5. Customer Purchase Frequency'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.purchaseFrequency || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="customers" name={isHindi ? 'ग्राहक' : 'Customers'} fill="#8b5cf6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 6. Top Customers by Purchase Value */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '6. शीर्ष ग्राहक (खरीद मूल्य ₹)' : '6. Top Customers by Purchase Value'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.topCustomers || []} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11 }} />
                      <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="purchaseRupees" name="INR" fill="#1d4ed8" radius={[0, 6, 6, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 7. Customer Order Distribution */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '7. ग्राहक ऑर्डर स्थिति वितरण' : '7. Customer Order Distribution'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={c.orderDistribution || []} dataKey="count" nameKey="status" cx="50%" cy="50%" innerRadius={40} outerRadius={75} label>
                        {(c.orderDistribution || []).map((_: unknown, idx: number) => (
                          <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 8. Payment Method Distribution */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '8. भुगतान विधि वितरण' : '8. Payment Method Distribution'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.paymentMethodDistribution || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="method" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" name={isHindi ? 'लेनदेन' : 'Orders'} fill="#14b8a6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 9. Credit Outstanding Trends */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '9. क्रेडिट बकाया रुझान (₹)' : '9. Credit Outstanding Trends'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={c.creditOutstandingTrends || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="issuedRupees" name="Credit Issued" stroke="#f59e0b" strokeWidth={2} />
                      <Line type="monotone" dataKey="repaidRupees" name="Repaid" stroke="#10b981" strokeWidth={2} />
                      <Line type="monotone" dataKey="outstandingRupees" name="Outstanding" stroke="#ef4444" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              {/* 10. Customer Retention Trends */}
              <Card className="p-4">
                <h4 className="text-sm font-black mb-3">{isHindi ? '10. ग्राहक प्रतिधारण रुझान' : '10. Customer Retention Trends'}</h4>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.retentionTrends || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="newCustomers" name={isHindi ? 'नए' : 'New Buyers'} fill="#0ea5e9" radius={[4, 4, 0, 0]} />
                      <Bar dataKey="returningCustomers" name={isHindi ? 'दोहराए गए' : 'Returning Buyers'} fill="#10b981" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    );
  };

  // PAGE 2, 3, 4: ALL CUSTOMERS, NEW CUSTOMERS, REGULAR CUSTOMERS
  const renderCustomerTable = () => {
    const rows = listData?.items || [];
    const pg = listData?.pagination || { page: 1, pages: 1, total: 0 };

    return (
      <div className="space-y-4">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-black text-slate-900">
                {activeSection === 'crm_new_customers'
                  ? isHindi ? 'नए ग्राहक (पहली खरीद आधारित)' : 'New Customers (Store First-Time Buyers)'
                  : activeSection === 'crm_regular_customers'
                    ? isHindi ? 'नियमित ग्राहक (पुनरावृत्ति खरीदार)' : 'Regular Customers (Configurable Repeat Buyers)'
                    : isHindi ? 'सभी स्टोर ग्राहक निर्देशिका' : 'All Store Customers'} ({pg.total})
              </h3>
            </div>
            {activeSection === 'crm_new_customers' && renderDatePresets()}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isHindi ? 'ग्राहक नाम, ID, फोन, ईमेल या ऑर्डर #' : 'Search customer name, ID, mobile, email, Order #...'}
                className="w-full h-9 pl-8 pr-3 rounded-lg border border-slate-200 text-xs bg-white"
              />
            </div>

            {activeSection === 'crm_all_customers' && (
              <select
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="all">All Customers</option>
                <option value="new">New Customers</option>
                <option value="regular">Regular Customers</option>
                <option value="active">Active Customers</option>
                <option value="inactive">Inactive Customers</option>
                <option value="with_orders">With Orders</option>
                <option value="without_orders">Without Orders</option>
                <option value="credit_eligible">Credit-Eligible</option>
                <option value="credit_outstanding">With Credit Outstanding</option>
                <option value="overdue">Overdue Credit</option>
              </select>
            )}

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
            >
              <option value="recent_purchase">{isHindi ? 'हाल की खरीद' : 'Recent Purchases'}</option>
              <option value="newest">{isHindi ? 'नवीनतम ग्राहक' : 'Newest Customers'}</option>
              <option value="oldest">{isHindi ? 'पुराने ग्राहक' : 'Oldest Customers'}</option>
              <option value="highest_value">{isHindi ? 'उच्चतम खरीद मूल्य' : 'Highest Purchase Value'}</option>
              <option value="lowest_value">{isHindi ? 'न्यूनतम खरीद मूल्य' : 'Lowest Purchase Value'}</option>
              <option value="most_orders">{isHindi ? 'सर्वाधिक ऑर्डर' : 'Most Orders'}</option>
              <option value="highest_credit">{isHindi ? 'उच्चतम उधार बकाया' : 'Highest Credit Outstanding'}</option>
            </select>
          </div>
        </Card>

        {listLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading store customers...</Card>
        ) : rows.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">
            {isHindi ? 'चयनित फ़िल्टर के लिए कोई ग्राहक नहीं मिला।' : 'No customers matched the selected criteria for this store.'}
          </Card>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold">
                  <th className="p-3">Customer</th>
                  <th className="p-3">Contact &amp; Location</th>
                  <th className="p-3">{activeSection === 'crm_new_customers' ? 'First Order' : 'Orders & LTV'}</th>
                  <th className="p-3">Type &amp; Eligibility</th>
                  <th className="p-3">Credit Outstanding</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((c: any) => (
                  <tr key={c.customerId} className="border-b border-slate-100 hover:bg-slate-50/70">
                    <td className="p-3">
                      <div className="flex items-center gap-2.5">
                        {c.profilePhotoUrl ? (
                          <img src={c.profilePhotoUrl} alt="" className="w-8 h-8 rounded-full object-cover border border-slate-200" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-blue-100 text-blue-700 font-black flex items-center justify-center">
                            {c.fullName?.[0] || 'C'}
                          </div>
                        )}
                        <div>
                          <div className="font-bold text-slate-900">{c.fullName}</div>
                          <div className="text-[11px] text-slate-500">{c.customerCode} • <StatusPill status={c.accountStatus} /></div>
                        </div>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="font-medium text-slate-800">{c.mobile}</div>
                      {c.email && <div className="text-[11px] text-slate-500">{c.email}</div>}
                      <div className="text-[11px] text-slate-500">{c.city || '—'} {c.pincode || ''}</div>
                    </td>
                    <td className="p-3">
                      {activeSection === 'crm_new_customers' ? (
                        <div>
                          <div className="font-bold">{c.firstOrderNumber || '—'} ({formatINR(c.firstOrderAmountPaise || 0)})</div>
                          <div className="text-[11px] text-slate-500">
                            {c.firstPurchaseAt ? formatDateIST(c.firstPurchaseAt) : '—'} • {c.totalOrders} orders
                          </div>
                        </div>
                      ) : (
                        <div>
                          <div className="font-bold text-slate-900">{c.totalOrders} orders ({c.completedOrders} delivered)</div>
                          <div className="text-emerald-700 font-bold">LTV: {formatINR(c.lifetimeValuePaise || 0)}</div>
                          <div className="text-[11px] text-slate-500">
                            Last: {c.lastPurchaseAt ? formatDateIST(c.lastPurchaseAt) : '—'}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="p-3 space-y-1">
                      <div>
                        <Badge className="bg-indigo-50 text-indigo-800 uppercase">{c.customerType}</Badge>
                      </div>
                      <div>
                        <Badge className={c.creditEligibilityStatus.includes('Overdue') ? 'bg-rose-50 text-rose-800' : 'bg-slate-100 text-slate-700'}>
                          {c.creditEligibilityStatus}
                        </Badge>
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{formatINR(c.creditOutstandingPaise || 0)}</div>
                      <div className="text-[11px] text-slate-500">Limit: {formatINR(c.creditLimitPaise || 0)}</div>
                      {c.overdueAmountPaise > 0 && (
                        <div className="text-[11px] text-rose-600 font-bold">Overdue: {formatINR(c.overdueAmountPaise)}</div>
                      )}
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex flex-wrap gap-1.5 justify-end">
                        <Button size="sm" variant="outline" onClick={() => openProfile(c.customerId)}>
                          <Eye className="w-3.5 h-3.5 mr-1" />
                          {isHindi ? 'प्रोफ़ाइल' : 'Profile'}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            setSelectedCustomerId(c.customerId);
                            onNavigateSection('crm_purchase_history');
                          }}
                        >
                          {isHindi ? 'खरीद' : 'Orders'}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {pg.pages > 1 && (
              <div className="flex items-center justify-between p-3 border-t border-slate-100">
                <span className="text-xs text-slate-500">Page {pg.page} / {pg.pages} ({pg.total})</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={page >= pg.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    );
  };

  // PAGE 5: CUSTOMER PROFILE (SECTIONS A-F + INTERNAL NOTES + TAGS)
  const renderCustomerProfile = () => {
    const customers = listData?.items || [];
    const p = profileData;

    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'विस्तृत ग्राहक प्रोफ़ाइल' : 'Detailed Retailer Customer Profile'}
            </h3>
          </div>
          <select
            value={effectiveCustomerId}
            onChange={(e) => setSelectedCustomerId(e.target.value)}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[260px]"
          >
            <option value="">-- Select customer --</option>
            {customers.map((c: any) => (
              <option key={c.customerId} value={c.customerId}>
                {c.fullName} ({c.customerCode} • {c.mobile})
              </option>
            ))}
          </select>
        </Card>

        {!effectiveCustomerId ? (
          <Card className="p-8 text-center text-sm text-slate-500">
            {isHindi ? 'प्रोफ़ाइल देखने के लिए ऊपर से कोई ग्राहक चुनें।' : 'Select a store customer above to view their full profile.'}
          </Card>
        ) : profileLoading || !p ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading customer profile...</Card>
        ) : (
          <div className="space-y-4">
            {/* A & B: Basic Info + Business Relationship */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-2.5 text-xs">
                <div className="flex items-center gap-3">
                  <div className="w-11 h-11 rounded-full bg-blue-100 text-blue-700 font-black text-base flex items-center justify-center">
                    {p.summary.fullName?.[0] || 'C'}
                  </div>
                  <div>
                    <div className="text-base font-black text-slate-900">{p.summary.fullName}</div>
                    <div className="text-slate-500">{p.summary.customerCode} • <StatusPill status={p.summary.accountStatus} /></div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                  <div><span className="text-slate-500">Mobile:</span> <strong>{p.summary.mobile}</strong></div>
                  <div><span className="text-slate-500">Email:</span> <strong>{p.summary.email || '—'}</strong></div>
                  <div><span className="text-slate-500">City / PIN:</span> <strong>{p.summary.city || '—'} {p.summary.pincode || ''}</strong></div>
                  <div><span className="text-slate-500">Registered:</span> <strong>{p.summary.registeredAt ? formatDateIST(p.summary.registeredAt) : '—'}</strong></div>
                  <div><span className="text-slate-500">First Purchase:</span> <strong>{p.summary.firstPurchaseAt ? formatDateIST(p.summary.firstPurchaseAt) : '—'}</strong></div>
                  <div><span className="text-slate-500">Last Purchase:</span> <strong>{p.summary.lastPurchaseAt ? formatDateIST(p.summary.lastPurchaseAt) : '—'}</strong></div>
                </div>
              </Card>

              <Card className="p-4 space-y-2.5 text-xs">
                <h4 className="text-sm font-black text-slate-900">{isHindi ? 'स्टोर व्यवसाय सारांश' : 'B. Store Business Relationship'}</h4>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  <div className="p-2 rounded-lg bg-slate-50">Total Orders: <strong>{p.summary.totalOrders}</strong></div>
                  <div className="p-2 rounded-lg bg-emerald-50">Delivered: <strong>{p.summary.completedOrders}</strong></div>
                  <div className="p-2 rounded-lg bg-rose-50">Cancelled: <strong>{p.summary.cancelledOrders}</strong></div>
                  <div className="p-2 rounded-lg bg-blue-50">Net LTV: <strong>{formatINR(p.summary.lifetimeValuePaise)}</strong></div>
                  <div className="p-2 rounded-lg bg-slate-50">Avg Order: <strong>{formatINR(p.summary.averageOrderValuePaise)}</strong></div>
                  <div className="p-2 rounded-lg bg-green-50">Total Savings: <strong>{formatINR(p.summary.totalDiscountsPaise)}</strong></div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pt-2">
                  <span className="text-slate-500 font-bold">Tags:</span>
                  {(p.tags || []).map((tg: string) => (
                    <Badge key={tg} className="bg-blue-50 text-blue-700">
                      {tg}
                    </Badge>
                  ))}
                  <input
                    value={newTagInput}
                    onChange={(e) => setNewTagInput(e.target.value)}
                    placeholder="Add tag..."
                    className="h-7 px-2 rounded border border-slate-200 text-xs w-28"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      if (!newTagInput.trim()) return;
                      runAction('add-tag', async () => {
                        await api.put(`/retailer/customers/${effectiveCustomerId}/tags`, {
                          tags: [...(p.tags || []), newTagInput.trim()],
                        });
                        setNewTagInput('');
                        onNotifySuccess('Tag added');
                      });
                    }}
                  >
                    + Tag
                  </Button>
                </div>
              </Card>
            </div>

            {/* C & D: Retailer Credit (Isolated) + Payments Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-black text-slate-900">{isHindi ? 'C. रिटेलर उधार / क्रेडिट (केवल आपका स्टोर)' : 'C. Store Credit / Udhaar Facility'}</h4>
                  <Badge className="bg-indigo-50 text-indigo-800">{p.summary.creditEligibilityStatus}</Badge>
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>Approved Limit: <strong>{formatINR(p.summary.creditLimitPaise)}</strong></div>
                  <div>Used / Outstanding: <strong className="text-rose-700">{formatINR(p.summary.creditOutstandingPaise)}</strong></div>
                  <div>Available Credit: <strong className="text-emerald-700">{formatINR(p.summary.availableCreditPaise)}</strong></div>
                  <div>Overdue: <strong className="text-rose-700">{formatINR(p.summary.overdueAmountPaise)}</strong></div>
                </div>
                <div className="pt-2 flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setCreditModalCustomer({
                        customerId: p.summary.customerId,
                        fullName: p.summary.fullName,
                        limitRupees: String(Math.max(500, Math.round((p.summary.creditLimitPaise || 100000) / 100))),
                        durationDays: 15,
                        repayRupees: '',
                        payRef: '',
                        reason: '',
                        mode: 'limit',
                      })
                    }
                  >
                    {isHindi ? 'क्रेडिट सीमा सेट करें' : 'Configure Credit'}
                  </Button>
                </div>
              </Card>

              <Card className="p-4 space-y-2 text-xs">
                <h4 className="text-sm font-black text-slate-900">{isHindi ? 'D. भुगतान सारांश' : 'D. Payment Summary'}</h4>
                <div className="grid grid-cols-2 gap-2 pt-1">
                  <div>Successful Payments: <strong>{p.paymentSummary.successfulPayments}</strong></div>
                  <div>Pending Payments: <strong>{p.paymentSummary.pendingPayments}</strong></div>
                  <div>Failed Payments: <strong>{p.paymentSummary.failedPayments}</strong></div>
                  <div>Refunded: <strong>{p.paymentSummary.refundedPayments}</strong></div>
                  <div className="col-span-2">Methods Used: <strong>{(p.paymentSummary.methods || []).join(', ') || '—'}</strong></div>
                </div>
              </Card>
            </div>

            {/* F: Private Internal Retailer Notes */}
            <Card className="p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-900 inline-flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                  {isHindi ? 'F. निजी रिटेलर आंतरिक नोट्स (ग्राहकों के लिए अदृश्य)' : 'F. Private Retailer Internal Notes (Hidden from Customers)'}
                </h4>
              </div>

              <div className="flex gap-2">
                <input
                  value={newNote}
                  onChange={(e) => setNewNote(e.target.value)}
                  placeholder={isHindi ? 'ग्राहक के बारे में आंतरिक नोट लिखें...' : 'Add private internal interaction note...'}
                  className="flex-1 h-9 px-3 rounded-lg border border-slate-200 text-xs"
                />
                <Button
                  size="sm"
                  disabled={newNote.trim().length < 2 || Boolean(busyKey)}
                  onClick={() =>
                    runAction('add-note', async () => {
                      await api.post(`/retailer/customers/${effectiveCustomerId}/notes`, { content: newNote.trim() });
                      setNewNote('');
                      onNotifySuccess('Private note saved');
                    })
                  }
                >
                  {isHindi ? 'नोट जोड़ें' : 'Add Note'}
                </Button>
              </div>

              <div className="space-y-2">
                {(p.internalNotes || []).map((n: any) => (
                  <div key={n.noteId} className="p-2.5 rounded-xl bg-amber-50/50 border border-amber-200/70 flex items-start justify-between gap-2">
                    <div className="flex-1">
                      {editingNote?.id === n.noteId ? (
                        <div className="flex gap-2">
                          <input
                            value={editingNote!.content}
                            onChange={(e) => setEditingNote({ id: n.noteId, content: e.target.value })}
                            className="flex-1 h-8 px-2 rounded border border-slate-300 text-xs bg-white"
                          />
                          <Button
                            size="sm"
                            onClick={() =>
                              runAction(`edit-note-${n.noteId}`, async () => {
                                await api.patch(`/retailer/customers/${effectiveCustomerId}/notes/${n.noteId}`, {
                                  content: editingNote!.content,
                                });
                                setEditingNote(null);
                                onNotifySuccess('Note updated');
                              })
                            }
                          >
                            Save
                          </Button>
                        </div>
                      ) : (
                        <div className="text-slate-800 font-medium">{n.content}</div>
                      )}
                      <div className="text-[11px] text-slate-500 mt-1">
                        {n.authorName} ({n.authorRole}) • {formatDateIST(n.updatedAt || n.createdAt)}
                        {n.editHistory?.length ? ` • Edited (${n.editHistory.length})` : ''}
                      </div>
                    </div>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingNote({ id: n.noteId, content: n.content })}
                        className="p-1 text-slate-500 hover:text-blue-600"
                      >
                        <Edit3 className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          runAction(`del-note-${n.noteId}`, async () => {
                            await api.delete(`/retailer/customers/${effectiveCustomerId}/notes/${n.noteId}`);
                            onNotifySuccess('Note removed');
                          })
                        }
                        className="p-1 text-slate-500 hover:text-rose-600"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                {(p.internalNotes || []).length === 0 && (
                  <div className="text-slate-400">No internal notes recorded yet.</div>
                )}
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  };

  // PAGE 6: PURCHASE HISTORY
  const renderPurchaseHistory = () => {
    const customers = listData?.items || [];
    const orders = purchasesData?.items || [];
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'ग्राहक खरीद इतिहास (ऑर्डर स्नैपशॉट)' : 'Customer Purchase History (Immutable Order Snapshots)'}
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <select
              value={effectiveCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[220px]"
            >
              <option value="">-- Select customer --</option>
              {customers.map((c: any) => (
                <option key={c.customerId} value={c.customerId}>
                  {c.fullName} ({c.customerCode})
                </option>
              ))}
            </select>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Order # / Invoice #..."
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            />
          </div>
        </Card>

        {!effectiveCustomerId ? (
          <Card className="p-8 text-center text-sm text-slate-500">Select a customer above to inspect purchase history.</Card>
        ) : purchasesLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading purchase history...</Card>
        ) : orders.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No purchase orders found for this customer at your store.</Card>
        ) : (
          <div className="space-y-3">
            {orders.map((o: any) => (
              <Card key={o._id} className="p-4 space-y-2 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-black">{o.orderNumber}</span>
                    <StatusPill status={o.status} />
                    <Badge className="bg-slate-100 text-slate-700">{o.paymentMode} • {o.paymentStatus}</Badge>
                  </div>
                  <div className="flex items-center gap-2">
                    <strong className="text-sm">{formatINR(o.totalPaise)}</strong>
                    <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>
                      <FileText className="w-3.5 h-3.5 mr-1" /> Invoice
                    </Button>
                  </div>
                </div>
                <div className="text-slate-500">
                  {formatDateIST(o.createdAt)} • Subtotal {formatINR(o.subtotalPaise)} • Discount -{formatINR(o.discountPaise)} • Tax {formatINR(o.taxPaise)} • Delivery {formatINR(o.deliveryFeePaise)}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {(o.items || []).map((it: any, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200">
                      {it.name} x{it.quantity} ({formatINR(it.lineTotalPaise)})
                    </span>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  };

  // PAGE 7: CUSTOMER SALES ANALYTICS
  const renderSalesAnalytics = () => {
    const s = salesData?.summary || {};
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'ग्राहक बिक्री एवं राजस्व विश्लेषण' : 'Customer Sales & Revenue Analytics'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'क्रेडिट बिक्री को नकद/ऑनलाइन प्राप्ति से अलग दर्शाया गया है।' : 'Strict accounting separation: Retailer Credit orders are tracked separately from collected cash/gateway revenue.'}
            </p>
          </div>
          {renderDatePresets()}
        </Card>

        {salesLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Calculating customer sales analytics...</Card>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <Card className="p-3.5"><div className="text-xs text-slate-500">Gross Order Value</div><div className="text-lg font-black mt-1">{formatINR(s.totalGrossOrderValuePaise || 0)}</div></Card>
              <Card className="p-3.5"><div className="text-xs text-slate-500">Discounts / Refunds</div><div className="text-lg font-black mt-1 text-rose-700">-{formatINR((s.totalDiscountsPaise || 0) + (s.totalRefundsPaise || 0))}</div></Card>
              <Card className="p-3.5"><div className="text-xs text-slate-500">Net Customer Sales</div><div className="text-lg font-black mt-1 text-emerald-700">{formatINR(s.netCustomerSalesPaise || 0)}</div></Card>
              <Card className="p-3.5"><div className="text-xs text-slate-500">Collected Cash/Digital vs Credit</div><div className="text-sm font-black mt-1 text-blue-700">{formatINR(s.collectedNonCreditPaymentsPaise || 0)} / {formatINR(s.creditUtilizedOrdersPaise || 0)}</div></Card>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">Sales by Payment Method</h4>
                <div className="space-y-1.5 text-xs">
                  {(salesData?.salesByMethod || []).map((m: any) => (
                    <div key={m.method} className="flex justify-between p-2 rounded-lg bg-slate-50">
                      <span className="font-bold uppercase">{m.method}</span>
                      <span>{m.orders} orders • Gross: {formatINR(m.grossPaise)} • Collected: <strong>{formatINR(m.collectedPaise)}</strong></span>
                    </div>
                  ))}
                </div>
              </Card>
              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">Sales by Segment</h4>
                <div className="space-y-1.5 text-xs">
                  {(salesData?.salesBySegment || []).map((sg: any) => (
                    <div key={sg.segment} className="flex justify-between p-2 rounded-lg bg-slate-50">
                      <span className="font-bold">{sg.segment}</span>
                      <span>{sg.customers} customers • <strong>{formatINR(sg.revenuePaise)}</strong></span>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    );
  };

  // PAGE 8 & 9: CREDIT ELIGIBILITY & CREDIT OUTSTANDING
  const renderCreditPages = () => {
    const rows = listData?.items || [];
    const isOut = activeSection === 'crm_credit_outstanding';
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {isOut
                ? isHindi ? 'ग्राहक क्रेडिट बकाया खाता' : 'Customer Credit / Udhaar Outstanding'
                : isHindi ? 'ग्राहक क्रेडिट पात्रता एवं सीमा प्रबंधन' : 'Customer Credit Eligibility & Facility Approval'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'यह मौजूदा रिटेलर खाता बही से जुड़ा है (B2B या थर्ड-पार्टी ऋण से अलग)।' : 'Integrated strictly with Retailer Khata ledger — separated from B2B wholesale & 3rd-party lender credit.'}
            </p>
          </div>
          <div className="flex gap-2">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customer..."
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            />
            {isOut && (
              <select
                value={listFilter}
                onChange={(e) => setListFilter(e.target.value)}
                className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white"
              >
                <option value="credit_outstanding">Outstanding Balance</option>
                <option value="overdue">Overdue Only</option>
                <option value="all">All Customers</option>
              </select>
            )}
          </div>
        </Card>

        {listLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading credit records...</Card>
        ) : rows.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No customers match this credit view.</Card>
        ) : (
          <div className="space-y-3">
            {rows.map((c: any) => (
              <Card key={c.customerId} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <strong className="text-sm text-slate-900">{c.fullName}</strong>
                    <Badge className="bg-indigo-50 text-indigo-800">{c.creditEligibilityStatus}</Badge>
                    {c.overdueAmountPaise > 0 && <Badge className="bg-rose-50 text-rose-800">Overdue: {formatINR(c.overdueAmountPaise)}</Badge>}
                  </div>
                  <div className="text-slate-500 mt-1">
                    Orders: {c.completedOrders} completed • LTV: {formatINR(c.lifetimeValuePaise)} • Limit: {formatINR(c.creditLimitPaise)} • Outstanding: <strong>{formatINR(c.creditOutstandingPaise)}</strong> • Available: {formatINR(c.availableCreditPaise)}
                    {c.nextDueDate ? ` • Due: ${formatDateIST(c.nextDueDate)}` : ''}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setCreditModalCustomer({
                        customerId: c.customerId,
                        fullName: c.fullName,
                        limitRupees: String(Math.max(500, Math.round((c.creditLimitPaise || 100000) / 100))),
                        durationDays: 15,
                        repayRupees: '',
                        payRef: '',
                        reason: '',
                        mode: 'limit',
                        requestId: c.pendingCreditRequestId,
                      })
                    }
                  >
                    {c.pendingCreditRequestId ? 'Review & Approve' : 'Configure Limit'}
                  </Button>
                  {c.creditOutstandingPaise > 0 && (
                    <Button
                      size="sm"
                      onClick={() =>
                        setCreditModalCustomer({
                          customerId: c.customerId,
                          fullName: c.fullName,
                          limitRupees: '',
                          durationDays: 15,
                          repayRupees: String(Math.round(c.creditOutstandingPaise / 100)),
                          payRef: `REP-${Date.now().toString().slice(-6)}`,
                          reason: 'Store counter repayment',
                          mode: 'repay',
                        })
                      }
                    >
                      Record Repayment
                    </Button>
                  )}
                  {c.creditAccountId && c.creditFacilityStatus === 'active' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={() =>
                        runAction(`susp-${c.customerId}`, async () => {
                          await api.post(`/retailer/customers/${c.customerId}/credit-action`, {
                            action: 'suspend',
                            reason: 'Suspended by retailer credit review',
                          });
                          onNotifySuccess(`Suspended credit for ${c.fullName}`);
                        })
                      }
                    >
                      Suspend
                    </Button>
                  )}
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  };

  // PAGE 10: PAYMENT HISTORY
  const renderPaymentHistory = () => {
    const rows = paymentsData?.items || [];
    return (
      <div className="space-y-4">
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'ग्राहक भुगतान इतिहास' : 'Customer Payment History'}
            </h3>
            {renderDatePresets()}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search Txn ID, Order #, Customer..."
              className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white"
            />
            <select value={payMethodFilter} onChange={(e) => setPayMethodFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
              <option value="all">All Payment Methods</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="netbanking">Net Banking</option>
              <option value="cash">Cash on Delivery</option>
              <option value="shopkeeper_credit">Retailer Credit</option>
              <option value="lender_financing">3rd-Party Lender</option>
            </select>
            <select value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
              <option value="all">All Statuses</option>
              <option value="successful">Successful</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
        </Card>

        {paymentsLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading payment records...</Card>
        ) : rows.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No payment transactions matched.</Card>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold">
                  <th className="p-3">Transaction / Ref</th>
                  <th className="p-3">Order #</th>
                  <th className="p-3">Customer</th>
                  <th className="p-3">Method</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any, i: number) => (
                  <tr key={`${r.transactionId}-${i}`} className="border-b border-slate-100">
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{r.transactionId}</div>
                      <div className="text-[11px] text-slate-500">Ref: {r.transactionReference} • {formatDateIST(r.paymentDate)}</div>
                    </td>
                    <td className="p-3 font-medium">{r.orderNumber || '—'}</td>
                    <td className="p-3">{r.customerName}</td>
                    <td className="p-3 uppercase font-bold">{r.paymentMethod}</td>
                    <td className="p-3 font-black">{formatINR(r.amountPaise)}</td>
                    <td className="p-3"><Badge className="bg-slate-100 text-slate-800">{r.paymentStatus}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    );
  };

  // PAGE 11: CUSTOMER SEGMENTS
  const renderSegments = () => {
    const rows = listData?.items || [];
    return (
      <div className="space-y-4">
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'ग्राहक विभाजन (सेगमेंट)' : 'Dynamic Customer Segmentation'}
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {SEGMENTS_LIST.map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSegmentFilter(s.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  segmentFilter === s.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {isHindi ? s.hi : s.en}
              </button>
            ))}
          </div>
        </Card>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {rows.map((c: any) => (
            <Card key={c.customerId} className="p-4 space-y-2 text-xs">
              <div className="flex justify-between items-start">
                <div>
                  <div className="font-black text-sm text-slate-900">{c.fullName}</div>
                  <div className="text-slate-500">{c.customerCode} • {c.mobile}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => openProfile(c.customerId)}>View</Button>
              </div>
              <div className="flex flex-wrap gap-1">
                {(c.segments || []).map((sg: string) => (
                  <Badge key={sg} className="bg-blue-50 text-blue-700 text-[10px]">{sg.replace(/_/g, ' ')}</Badge>
                ))}
              </div>
              <div className="text-slate-600 pt-1">
                Orders: <strong>{c.totalOrders}</strong> • LTV: <strong>{formatINR(c.lifetimeValuePaise)}</strong>
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  };

  // PAGE 12: CUSTOMER ACTIVITY TIMELINE
  const renderActivity = () => (
    <Card className="p-5 space-y-4">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-black text-slate-900">
          {isHindi ? 'ग्राहक गतिविधि टाइमलाइन' : 'Chronological Customer Activity Timeline'}
        </h3>
        <Button size="sm" variant="outline" onClick={() => invalidateAllCrm()}>
          <RefreshCw className="w-3.5 h-3.5 mr-1" /> Refresh
        </Button>
      </div>
      {activityLoading ? (
        <div className="text-sm text-slate-500 py-6 text-center">Loading activity events...</div>
      ) : activityData.length === 0 ? (
        <div className="text-sm text-slate-500 py-6 text-center">No store customer activities recorded yet.</div>
      ) : (
        <div className="space-y-2 text-xs">
          {activityData.map((ev: any) => (
            <div key={ev.eventId} className="p-3 rounded-xl border border-slate-100 flex flex-wrap justify-between items-center gap-2 hover:bg-slate-50">
              <div>
                <div className="flex items-center gap-2">
                  <Badge className="bg-blue-50 text-blue-700">{ev.activityType}</Badge>
                  <strong className="text-slate-900">{ev.customerName}</strong>
                  <span className="text-slate-500">Ref: {ev.reference}</span>
                </div>
                {ev.details && <div className="text-slate-500 mt-0.5">{ev.details}</div>}
              </div>
              <div className="text-right">
                {typeof ev.amountPaise === 'number' && <div className="font-bold">{formatINR(ev.amountPaise)}</div>}
                <div className="text-[11px] text-slate-500">{formatDateIST(ev.timestamp)}</div>
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );

  // PAGE 13: CUSTOMER REPORTS (12 REPORTS + CSV)
  const renderReports = () => (
    <div className="space-y-4">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'ग्राहक रिपोर्ट्स (12 प्रकार)' : 'Customer Reports & Filtered Exports'}</h3>
          <Button size="sm" variant="outline" onClick={exportReportCsv}>
            <Download className="w-3.5 h-3.5 mr-1" /> Export CSV
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select value={reportType} onChange={(e) => setReportType(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white">
            {REPORT_TYPES.map((rt) => (
              <option key={rt.id} value={rt.id}>{isHindi ? rt.hi : rt.en}</option>
            ))}
          </select>
          {renderDatePresets()}
        </div>
      </Card>
      {reportsLoading ? (
        <Card className="p-8 text-center text-sm text-slate-500">Generating report...</Card>
      ) : (
        <Card className="p-4 space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50">Records: <strong>{reportsData?.rows?.length ?? 0}</strong></div>
            {typeof reportsData?.summary?.totalSalesPaise === 'number' && (
              <div className="p-3 rounded-xl bg-emerald-50">Net Sales: <strong>{formatINR(reportsData.summary.totalSalesPaise)}</strong></div>
            )}
            {typeof reportsData?.summary?.totalCreditOutstandingPaise === 'number' && (
              <div className="p-3 rounded-xl bg-orange-50">Credit Outstanding: <strong>{formatINR(reportsData.summary.totalCreditOutstandingPaise)}</strong></div>
            )}
          </div>
          <div className="text-xs text-slate-500">Showing live store-isolated records matching active report &amp; filters. Use Export CSV to download.</div>
        </Card>
      )}
    </div>
  );

  // PAGE 14: CUSTOMER SETTINGS
  const renderSettings = () => (
    <Card className="p-5 space-y-4">
      <h3 className="text-base font-black text-slate-900">
        {isHindi ? 'ग्राहक CRM विभाजन एवं गोपनीयता सेटिंग्स' : 'Customer Segmentation, Credit Eligibility & Privacy Settings'}
      </h3>
      {!settingsForm ? (
        <div className="text-sm text-slate-500 py-6">Loading CRM settings...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="font-bold text-slate-600">New Customer Acquisition Window (days)</label>
            <input type="number" value={settingsForm.newCustomerWindowDays ?? 30} onChange={(e) => setSettingsForm({ ...settingsForm, newCustomerWindowDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Regular Customer Min Completed Orders</label>
            <input type="number" value={settingsForm.regularMinCompletedOrders ?? 3} onChange={(e) => setSettingsForm({ ...settingsForm, regularMinCompletedOrders: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Regular Evaluation Window (days)</label>
            <input type="number" value={settingsForm.regularEvaluationDays ?? 90} onChange={(e) => setSettingsForm({ ...settingsForm, regularEvaluationDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Inactive Customer Threshold (days)</label>
            <input type="number" value={settingsForm.inactiveAfterDays ?? 60} onChange={(e) => setSettingsForm({ ...settingsForm, inactiveAfterDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">High-Value Customer Threshold (INR)</label>
            <input type="number" value={settingsForm.highValueMinRupees ?? 5000} onChange={(e) => setSettingsForm({ ...settingsForm, highValueMinRupees: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Credit Eligibility Min Completed Orders</label>
            <input type="number" value={settingsForm.creditEligibilityMinOrders ?? 2} onChange={(e) => setSettingsForm({ ...settingsForm, creditEligibilityMinOrders: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 sm:col-span-2 cursor-pointer">
            <input type="checkbox" checked={Boolean(settingsForm.maskContactForBasicStaff)} onChange={(e) => setSettingsForm({ ...settingsForm, maskContactForBasicStaff: e.target.checked })} />
            <span>Mask customer phone &amp; email for staff without sensitive CRM permission</span>
          </label>
          <div className="sm:col-span-2 flex justify-end">
            <Button
              disabled={Boolean(busyKey)}
              onClick={() =>
                runAction('save-crm-settings', async () => {
                  await api.put('/retailer/customers/settings', {
                    newCustomerWindowDays: Number(settingsForm.newCustomerWindowDays || 30),
                    regularMinCompletedOrders: Number(settingsForm.regularMinCompletedOrders || 3),
                    regularEvaluationDays: Number(settingsForm.regularEvaluationDays || 90),
                    inactiveAfterDays: Number(settingsForm.inactiveAfterDays || 60),
                    highValueMinSpentPaise: Math.round(Number(settingsForm.highValueMinRupees || 5000) * 100),
                    creditEligibilityMinOrders: Number(settingsForm.creditEligibilityMinOrders || 2),
                    maskContactForBasicStaff: Boolean(settingsForm.maskContactForBasicStaff),
                  });
                  onNotifySuccess(isHindi ? 'ग्राहक CRM सेटिंग्स सहेजी गईं' : 'Customer CRM settings updated');
                })
              }
            >
              {isHindi ? 'सेटिंग्स सहेजें' : 'Save CRM Settings'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );

  return (
    <div className="space-y-4">
      {activeSection === 'crm_customer_dashboard' && renderDashboard()}
      {['crm_all_customers', 'crm_new_customers', 'crm_regular_customers'].includes(activeSection) && renderCustomerTable()}
      {activeSection === 'crm_customer_profiles' && renderCustomerProfile()}
      {activeSection === 'crm_purchase_history' && renderPurchaseHistory()}
      {activeSection === 'crm_sales_analytics' && renderSalesAnalytics()}
      {['crm_credit_eligibility', 'crm_credit_outstanding'].includes(activeSection) && renderCreditPages()}
      {activeSection === 'crm_payment_history' && renderPaymentHistory()}
      {activeSection === 'crm_customer_segments' && renderSegments()}
      {activeSection === 'crm_customer_activity' && renderActivity()}
      {activeSection === 'crm_customer_reports' && renderReports()}
      {activeSection === 'crm_customer_settings' && renderSettings()}

      {/* Credit Configuration / Repayment Modal */}
      {creditModalCustomer && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white">
            <h4 className="text-base font-black text-slate-900">
              {creditModalCustomer.mode === 'repay'
                ? `Record Khata Repayment (${creditModalCustomer.fullName})`
                : `Configure Store Credit (${creditModalCustomer.fullName})`}
            </h4>
            {creditModalCustomer.mode === 'repay' ? (
              <div className="space-y-2 text-xs">
                <label className="font-bold text-slate-600">Repayment Amount (INR)</label>
                <input
                  type="number"
                  value={creditModalCustomer.repayRupees}
                  onChange={(e) => setCreditModalCustomer({ ...creditModalCustomer, repayRupees: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200"
                />
                <label className="font-bold text-slate-600">Receipt / UPI Reference</label>
                <input
                  value={creditModalCustomer.payRef}
                  onChange={(e) => setCreditModalCustomer({ ...creditModalCustomer, payRef: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200"
                />
              </div>
            ) : (
              <div className="space-y-2 text-xs">
                <label className="font-bold text-slate-600">Approved Credit Limit (INR)</label>
                <input
                  type="number"
                  value={creditModalCustomer.limitRupees}
                  onChange={(e) => setCreditModalCustomer({ ...creditModalCustomer, limitRupees: e.target.value })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200"
                />
                <label className="font-bold text-slate-600">Tenure (Days)</label>
                <select
                  value={creditModalCustomer.durationDays}
                  onChange={(e) => setCreditModalCustomer({ ...creditModalCustomer, durationDays: Number(e.target.value) as 7 | 15 | 30 })}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 bg-white"
                >
                  <option value={7}>7 Days</option>
                  <option value={15}>15 Days</option>
                  <option value={30}>30 Days</option>
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setCreditModalCustomer(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction('crm-credit-save', async () => {
                    if (creditModalCustomer.mode === 'repay') {
                      await api.post(`/retailer/customers/${creditModalCustomer.customerId}/credit-action`, {
                        action: 'record_repayment',
                        repaymentAmountPaise: Math.round(Number(creditModalCustomer.repayRupees || 0) * 100),
                        paymentMethod: 'cash',
                        paymentReference: creditModalCustomer.payRef || undefined,
                      });
                    } else if (creditModalCustomer.requestId) {
                      await api.post(`/retailer/customers/${creditModalCustomer.customerId}/credit-action`, {
                        action: 'approve_request',
                        requestId: creditModalCustomer.requestId,
                        creditLimitPaise: Math.round(Number(creditModalCustomer.limitRupees || 1000) * 100),
                        durationDays: creditModalCustomer.durationDays,
                      });
                    } else {
                      await api.post(`/retailer/customers/${creditModalCustomer.customerId}/credit-action`, {
                        action: 'configure_limit',
                        creditLimitPaise: Math.round(Number(creditModalCustomer.limitRupees || 1000) * 100),
                        durationDays: creditModalCustomer.durationDays,
                      });
                    }
                    onNotifySuccess('Customer credit updated via Khata ledger');
                    setCreditModalCustomer(null);
                  })
                }
              >
                Confirm
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Invoice Viewer Modal */}
      {invoiceOrderId && invoiceDetail && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-6 space-y-4 bg-white max-h-[90vh] overflow-auto">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <div className="text-xs font-bold uppercase text-blue-700">Order Invoice Snapshot</div>
                <h4 className="text-lg font-black">{invoiceDetail.invoiceNumber}</h4>
                <div className="text-xs text-slate-500">Order: {invoiceDetail.orderNumber}</div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5 mr-1" /> Print
                </Button>
                <button type="button" onClick={() => setInvoiceOrderId('')}><X className="w-5 h-5 text-slate-500" /></button>
              </div>
            </div>
            <div className="text-xs space-y-1">
              {(invoiceDetail.items || []).map((it: any, i: number) => (
                <div key={i} className="flex justify-between py-1 border-b border-slate-100">
                  <span>{it.name} x{it.quantity}</span>
                  <strong>{formatINR(it.lineTotalPaise)}</strong>
                </div>
              ))}
              <div className="flex justify-between pt-2 text-sm font-black">
                <span>Grand Total</span>
                <span>{formatINR(invoiceDetail.totals?.totalPaise)}</span>
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
