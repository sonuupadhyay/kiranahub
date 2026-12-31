import { useEffect, useMemo, useState } from 'react';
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
  Bell,
  CalendarClock,
  CheckCircle2,
  Download,
  Eye,
  FileText,
  IndianRupee,
  Printer,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../../utils/format';

export type CreditSubTab =
  | 'credit_dashboard'
  | 'credit_settings'
  | 'credit_customers'
  | 'active_credit_accounts'
  | 'credit_limit_management'
  | 'credit_transactions'
  | 'record_repayment'
  | 'repayment_history'
  | 'outstanding_balances'
  | 'upcoming_due_payments'
  | 'overdue_accounts'
  | 'credit_ledger'
  | 'customer_statements'
  | 'credit_reports_analytics'
  | 'credit_notifications'
  | 'credit_permissions';

interface Props {
  activeSection: CreditSubTab;
  onNavigateSection: (tab: CreditSubTab) => void;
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
  { id: 'previous_month', en: 'Previous Month', hi: 'पिछला माह' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const CHART_COLORS = ['#1d4ed8', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#0ea5e9', '#14b8a6'];

export function RetailerCreditManagementModule({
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
  const [custFilter, setCustFilter] = useState('all');
  const [txnTypeFilter, setTxnTypeFilter] = useState('all');
  const [dueFilter, setDueFilter] = useState('15_days');
  const [overdueBucket, setOverdueBucket] = useState('all');
  const [page, setPage] = useState(1);
  const [busyKey, setBusyKey] = useState('');

  // Selected entities & modals
  const [selectedCustomerId, setSelectedCustomerId] = useState('');
  const [limitModalCust, setLimitModalCust] = useState<{
    customerId: string;
    fullName: string;
    limitRupees: string;
    outstandingPaise: number;
    tenureDays: string;
    dueDateRule: string;
    maxOutstandingRupees: string;
    requireTermsAcceptance: boolean;
    reason: string;
  } | null>(null);
  const [grantForm, setGrantForm] = useState({
    customerMobile: '',
    limitRupees: '5000',
    durationDays: '15',
    reason: '',
  });
  const [reqEditLimits, setReqEditLimits] = useState<Record<string, string>>({});
  const [reqEditDays, setReqEditDays] = useState<Record<string, string>>({});
  const [reqEditNotes, setReqEditNotes] = useState<Record<string, string>>({});
  const [repayForm, setRepayForm] = useState({
    customerId: '',
    amountRupees: '',
    paymentMethod: 'cash',
    paymentReference: '',
    notes: '',
  });
  const [lastReceipt, setLastReceipt] = useState<any | null>(null);
  const [reverseModalTxn, setReverseModalTxn] = useState<{ ref: string; amountPaise: number; type: string } | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [adjForm, setAdjForm] = useState({ customerId: '', adjustmentType: 'CREDIT_ADJUSTMENT', amountRupees: '', reason: '' });

  useEffect(() => {
    setPage(1);
  }, [activeSection, search, custFilter, txnTypeFilter, dueFilter, overdueBucket, datePreset]);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-cred-') });
    };
    window.addEventListener('rh:retailer-credit-event', handler);
    return () => window.removeEventListener('rh:retailer-credit-event', handler);
  }, [qc]);

  const dateQueryStr = useMemo(() => {
    const p = new URLSearchParams({ datePreset });
    if (datePreset === 'custom' && startDate) p.set('startDate', startDate);
    if (datePreset === 'custom' && endDate) p.set('endDate', endDate);
    return p.toString();
  }, [datePreset, startDate, endDate]);

  // Queries
  const { data: dashData, isLoading: dashLoading } = useQuery({
    queryKey: ['retailer-cred-dashboard', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/credit/dashboard?${dateQueryStr}`)).data.data,
    enabled: activeSection === 'credit_dashboard',
    refetchInterval: 25_000,
  });

  const { data: settingsData } = useQuery({
    queryKey: ['retailer-cred-settings'],
    queryFn: async () => (await api.get('/retailer/credit/settings')).data.data,
    enabled: activeSection === 'credit_settings',
  });
  const [settingsForm, setSettingsForm] = useState<any>(null);
  useEffect(() => {
    if (settingsData && !settingsForm) {
      setSettingsForm({
        ...settingsData,
        defaultLimitRupees: Math.round((settingsData.defaultCreditLimitPaise || 500000) / 100),
        maxCustOutRupees: Math.round((settingsData.maximumCustomerOutstandingPaise || 5000000) / 100),
        maxPortOutRupees: Math.round((settingsData.maximumPortfolioOutstandingPaise || 0) / 100),
      });
    }
  }, [settingsData, settingsForm]);

  const effectiveCustFilter =
    activeSection === 'active_credit_accounts'
      ? 'active'
      : activeSection === 'outstanding_balances'
        ? custFilter === 'all'
          ? 'outstanding'
          : custFilter
        : custFilter;

  const { data: customersData, isLoading: customersLoading } = useQuery({
    queryKey: ['retailer-cred-customers', activeSection, effectiveCustFilter, search, page],
    queryFn: async () => {
      const q = new URLSearchParams({ filter: effectiveCustFilter, page: String(page), limit: '20' });
      if (search.trim()) q.set('search', search.trim());
      return (await api.get(`/retailer/credit/customers?${q.toString()}`)).data.data;
    },
    enabled: [
      'credit_customers',
      'active_credit_accounts',
      'credit_limit_management',
      'record_repayment',
      'outstanding_balances',
      'credit_ledger',
      'customer_statements',
    ].includes(activeSection),
    refetchInterval: 25_000,
  });

  const { data: requestsData = [] } = useQuery({
    queryKey: ['retailer-cred-requests'],
    queryFn: async () => (await api.get('/retailer/credit/requests?status=all')).data.data || [],
    enabled: ['credit_dashboard', 'credit_customers', 'active_credit_accounts', 'credit_limit_management', 'outstanding_balances'].includes(activeSection),
    refetchInterval: 20_000,
  });

  const pendingRequests = useMemo(
    () => (requestsData as any[]).filter((r) => ['pending', 'under_review', 'more_info_required'].includes(r.status)),
    [requestsData]
  );

  const effectiveSelectedCustId = selectedCustomerId || customersData?.items?.find((c: any) => c.hasAccount)?.customerId || '';

  const { data: customerDetailData } = useQuery({
    queryKey: ['retailer-cred-customer-detail', selectedCustomerId],
    queryFn: async () => (await api.get(`/retailer/credit/customers/${selectedCustomerId}`)).data.data,
    enabled: Boolean(selectedCustomerId) && ['credit_customers', 'active_credit_accounts'].includes(activeSection),
  });

  const { data: txnsData, isLoading: txnsLoading } = useQuery({
    queryKey: ['retailer-cred-txns', activeSection, txnTypeFilter, search, page],
    queryFn: async () => {
      const q = new URLSearchParams({ page: String(page), limit: '25' });
      if (txnTypeFilter !== 'all') q.set('type', txnTypeFilter);
      if (search.trim()) q.set('search', search.trim());
      return (await api.get(`/retailer/credit/ledger?${q.toString()}`)).data.data;
    },
    enabled: ['credit_transactions', 'credit_ledger'].includes(activeSection),
    refetchInterval: 25_000,
  });

  const { data: repaymentsData = [], isLoading: repaymentsLoading } = useQuery({
    queryKey: ['retailer-cred-repayments', txnTypeFilter],
    queryFn: async () => {
      const q = new URLSearchParams();
      if (txnTypeFilter !== 'all') q.set('verificationStatus', txnTypeFilter);
      return (await api.get(`/retailer/credit/repayments?${q.toString()}`)).data.data;
    },
    enabled: activeSection === 'repayment_history',
    refetchInterval: 25_000,
  });

  const { data: upcomingData = [], isLoading: upcomingLoading } = useQuery({
    queryKey: ['retailer-cred-upcoming', dueFilter],
    queryFn: async () => (await api.get(`/retailer/credit/upcoming-due?filter=${dueFilter}`)).data.data,
    enabled: activeSection === 'upcoming_due_payments',
    refetchInterval: 25_000,
  });

  const { data: overdueData = [], isLoading: overdueLoading } = useQuery({
    queryKey: ['retailer-cred-overdue', overdueBucket],
    queryFn: async () => (await api.get(`/retailer/credit/overdue?bucket=${overdueBucket}`)).data.data,
    enabled: activeSection === 'overdue_accounts',
    refetchInterval: 25_000,
  });

  const { data: statementData, isLoading: statementLoading } = useQuery({
    queryKey: ['retailer-cred-statement', effectiveSelectedCustId, startDate, endDate],
    queryFn: async () => {
      const q = new URLSearchParams();
      if (startDate) q.set('startDate', startDate);
      if (endDate) q.set('endDate', endDate);
      return (await api.get(`/retailer/credit/customers/${effectiveSelectedCustId}/statement?${q.toString()}`)).data.data;
    },
    enabled: activeSection === 'customer_statements' && Boolean(effectiveSelectedCustId),
  });

  const { data: reportsData, isLoading: reportsLoading } = useQuery({
    queryKey: ['retailer-cred-reports', dateQueryStr],
    queryFn: async () => (await api.get(`/retailer/credit/reports?${dateQueryStr}`)).data.data,
    enabled: activeSection === 'credit_reports_analytics',
  });

  const { data: notifsData } = useQuery({
    queryKey: ['retailer-cred-notifications'],
    queryFn: async () => (await api.get('/retailer/credit/notifications')).data.data,
    enabled: activeSection === 'credit_notifications',
  });

  const { data: permRoles = [] } = useQuery({
    queryKey: ['retailer-cred-permissions'],
    queryFn: async () => (await api.get('/retailer/credit/permissions')).data.data,
    enabled: activeSection === 'credit_permissions',
  });

  const invalidateAllCredit = async () => {
    await qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-cred-') });
    await qc.invalidateQueries({ queryKey: ['retailer-dash-overview'] });
    await qc.invalidateQueries({ queryKey: ['retailer-crm-list'] });
  };

  const runAction = async (key: string, fn: () => Promise<void>) => {
    if (busyKey) return;
    setBusyKey(key);
    try {
      await fn();
      await invalidateAllCredit();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusyKey('');
    }
  };

  const exportCsv = (rows: Array<any>, filename: string) => {
    if (!rows.length) {
      onNotifyError(isHindi ? 'निर्यात के लिए कोई डेटा नहीं है।' : 'No rows to export.');
      return;
    }
    const headers = ['Customer Code', 'Customer Name', 'Mobile', 'Credit Limit INR', 'Outstanding INR', 'Available INR', 'Overdue INR', 'Status'];
    const lines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.customerCode,
          `"${r.fullName}"`,
          r.mobile,
          ((r.creditLimitPaise || 0) / 100).toFixed(2),
          ((r.outstandingPaise || 0) / 100).toFixed(2),
          ((r.availableCreditPaise || 0) / 100).toFixed(2),
          ((r.overdueAmountPaise || 0) / 100).toFixed(2),
          r.accountStatus,
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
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
            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold ${
              datePreset === p.id ? 'bg-blue-600 text-white' : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {isHindi ? p.hi : p.en}
          </button>
        ))}
      </div>
      {datePreset === 'custom' && (
        <div className="flex items-center gap-1.5">
          <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-8 px-2 rounded border border-slate-200 text-xs bg-white" />
          <span>→</span>
          <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-8 px-2 rounded border border-slate-200 text-xs bg-white" />
        </div>
      )}
    </div>
  );

  const renderPendingRequestsPanel = () => {
    if (pendingRequests.length === 0) return null;
    return (
      <Card className="p-4 border-amber-200 bg-amber-50/50 space-y-3">
        <div className="flex items-center justify-between">
          <h4 className="text-sm font-black text-amber-950 flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-amber-700" />
            {isHindi
              ? `लंबित ग्राहक क्रेडिट अनुरोध (${pendingRequests.length})`
              : `Pending Customer Credit Requests (${pendingRequests.length})`}
          </h4>
          <Badge tone="amber">{pendingRequests.length} Action Needed</Badge>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 text-xs">
          {pendingRequests.map((r: any) => (
            <div key={r._id} className="p-3.5 rounded-xl bg-white border border-amber-200 space-y-2.5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-extrabold text-slate-900 text-sm">{r.customerName}</div>
                  <div className="text-slate-500">+91 {r.customerMobile} • {r.requestNumber}</div>
                  <div className="text-slate-700 mt-1">
                    {isHindi ? 'अनुरोधित सीमा:' : 'Requested:'} <strong>{formatINR(r.requestedLimitPaise)}</strong> ({r.preferredTenureDays} days)
                  </div>
                  {r.reason && <div className="text-[11px] text-slate-500 italic mt-0.5">&ldquo;{r.reason}&rdquo;</div>}
                </div>
                <StatusPill status={r.status} />
              </div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min={100}
                  value={reqEditLimits[r._id] ?? String(Math.round((r.requestedLimitPaise || 200000) / 100))}
                  onChange={(e) => setReqEditLimits({ ...reqEditLimits, [r._id]: e.target.value })}
                  placeholder="Limit ₹"
                  className="h-8 px-2 rounded border border-slate-200"
                />
                <select
                  value={reqEditDays[r._id] ?? String(r.preferredTenureDays || 15)}
                  onChange={(e) => setReqEditDays({ ...reqEditDays, [r._id]: e.target.value })}
                  className="h-8 px-2 rounded border border-slate-200 bg-white"
                >
                  <option value="7">7 Days</option>
                  <option value="15">15 Days</option>
                  <option value="30">30 Days</option>
                </select>
                <input
                  value={reqEditNotes[r._id] || ''}
                  onChange={(e) => setReqEditNotes({ ...reqEditNotes, [r._id]: e.target.value })}
                  placeholder={isHindi ? 'नोट / कारण' : 'Note / reason'}
                  className="h-8 px-2 rounded border border-slate-200"
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    runAction(`req-app-${r._id}`, async () => {
                      const limitRupees = Number(reqEditLimits[r._id] ?? Math.round((r.requestedLimitPaise || 200000) / 100));
                      await api.post(`/retailer/credit/requests/${r._id}/decide`, {
                        decision: 'approve',
                        approvedLimitPaise: Math.round(limitRupees * 100),
                        durationDays: Number(reqEditDays[r._id] ?? r.preferredTenureDays ?? 15),
                        notes: reqEditNotes[r._id] || 'Approved via Retailer Credit panel',
                      });
                      onNotifySuccess(`Approved credit of ${formatINR(Math.round(limitRupees * 100))} for ${r.customerName}`);
                    })
                  }
                >
                  {isHindi ? 'स्वीकृत करें' : 'Approve & Grant'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    runAction(`req-info-${r._id}`, async () => {
                      await api.post(`/retailer/credit/requests/${r._id}/decide`, {
                        decision: 'request_info',
                        notes: reqEditNotes[r._id]?.trim() || 'Please share address verification or household reference.',
                      });
                      onNotifySuccess(`Requested more details from ${r.customerName}`);
                    })
                  }
                >
                  {isHindi ? 'जानकारी माँगें' : 'Request Info'}
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={Boolean(busyKey)}
                  onClick={() =>
                    runAction(`req-rej-${r._id}`, async () => {
                      await api.post(`/retailer/credit/requests/${r._id}/decide`, {
                        decision: 'reject',
                        rejectionReason: reqEditNotes[r._id]?.trim() || 'Does not meet store credit policy',
                      });
                      onNotifySuccess(`Declined credit request from ${r.customerName}`);
                    })
                  }
                >
                  {isHindi ? 'अस्वीकार' : 'Reject'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>
    );
  };

  // 1. CREDIT DASHBOARD (16 KPIs + 9 Charts)
  const renderDashboard = () => {
    const k = dashData?.kpis || {};
    const c = dashData?.charts || {};
    const kpiList: Array<{ label: string; value: string | number; tone: string; tab: CreditSubTab; filter?: string }> = [
      { label: isHindi ? 'कुल क्रेडिट ग्राहक' : 'Total Credit Customers', value: k.totalCreditCustomers ?? 0, tone: 'from-blue-600 to-indigo-700 text-white', tab: 'credit_customers', filter: 'all' },
      { label: isHindi ? 'सक्रिय खाते' : 'Active Credit Accounts', value: k.activeCreditAccounts ?? 0, tone: 'bg-emerald-50 text-emerald-900 border-emerald-200', tab: 'active_credit_accounts' },
      { label: isHindi ? 'क्रेडिट सक्षम ग्राहक' : 'Credit-Enabled', value: k.creditEnabledCustomers ?? 0, tone: 'bg-sky-50 text-sky-900 border-sky-200', tab: 'credit_customers', filter: 'active' },
      { label: isHindi ? 'कुल क्रेडिट सीमा' : 'Total Credit Limit', value: formatINR(k.totalCreditLimitPaise ?? 0), tone: 'bg-white border-slate-200', tab: 'credit_limit_management' },
      { label: isHindi ? 'उपयोग किया गया क्रेडिट' : 'Total Credit Utilized', value: formatINR(k.totalCreditUtilizedPaise ?? 0), tone: 'bg-amber-50 text-amber-900 border-amber-200', tab: 'outstanding_balances' },
      { label: isHindi ? 'उपलब्ध क्रेडिट' : 'Total Available Credit', value: formatINR(k.totalAvailableCreditPaise ?? 0), tone: 'bg-green-50 text-green-900 border-green-200', tab: 'credit_customers' },
      { label: isHindi ? 'कुल बकाया शेष' : 'Total Outstanding', value: formatINR(k.totalOutstandingBalancePaise ?? 0), tone: 'bg-orange-600 text-white', tab: 'outstanding_balances' },
      { label: isHindi ? 'आज की क्रेडिट बिक्री' : "Today's Credit Sales", value: formatINR(k.todaysCreditSalesPaise ?? 0), tone: 'bg-white border-slate-200', tab: 'credit_transactions' },
      { label: isHindi ? 'मासिक क्रेडिट बिक्री' : 'Monthly Credit Sales', value: formatINR(k.monthlyCreditSalesPaise ?? 0), tone: 'bg-indigo-50 text-indigo-900 border-indigo-200', tab: 'credit_transactions' },
      { label: isHindi ? 'आज की चुकौती' : "Today's Repayments", value: formatINR(k.todaysRepaymentsPaise ?? 0), tone: 'bg-emerald-600 text-white', tab: 'repayment_history' },
      { label: isHindi ? 'मासिक चुकौती' : 'Monthly Repayments', value: formatINR(k.monthlyRepaymentsPaise ?? 0), tone: 'bg-teal-50 text-teal-900 border-teal-200', tab: 'repayment_history' },
      { label: isHindi ? 'आगामी देय भुगतान' : 'Upcoming Due Payments', value: k.upcomingDuePaymentsCount ?? 0, tone: 'bg-yellow-50 text-yellow-900 border-yellow-200', tab: 'upcoming_due_payments' },
      { label: isHindi ? 'अतिदेय ग्राहक' : 'Overdue Customers', value: k.overdueCustomersCount ?? 0, tone: 'bg-rose-50 text-rose-900 border-rose-200', tab: 'overdue_accounts' },
      { label: isHindi ? 'कुल अतिदेय राशि' : 'Total Overdue Amount', value: formatINR(k.totalOverdueAmountPaise ?? 0), tone: 'bg-rose-600 text-white', tab: 'overdue_accounts' },
      { label: isHindi ? 'पूर्ण चुकौती खाते' : 'Fully Repaid Accounts', value: k.fullyRepaidAccountsCount ?? 0, tone: 'bg-cyan-50 text-cyan-900 border-cyan-200', tab: 'credit_customers', filter: 'fully_repaid' },
      { label: isHindi ? 'निलंबित खाते' : 'Suspended Accounts', value: k.suspendedCreditAccountsCount ?? 0, tone: 'bg-slate-900 text-white', tab: 'credit_customers', filter: 'suspended' },
    ];

    return (
      <div className="space-y-5">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-gradient-to-r from-indigo-50 via-white to-amber-50 border-indigo-100">
          <div>
            <h3 className="text-base font-black text-slate-900">
              {isHindi ? 'ग्राहक क्रेडिट / उधार डैशबोर्ड' : 'Retailer Customer Credit / Udhaar Dashboard'}
            </h3>
            <p className="text-xs text-slate-500">
              {isHindi ? 'अपरिवर्तनीय खाता बही और वास्तविक समय सिंक द्वारा संचालित' : 'Ledger-reconciled customer credit exposure, collections & overdue analytics'}
            </p>
          </div>
          {renderDatePresets()}
        </Card>

        {renderPendingRequestsPanel()}

        {dashLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading credit dashboard...</Card>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-3">
              {kpiList.map((card, idx) => {
                const isGrad = card.tone.includes('text-white');
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      if (card.filter) setCustFilter(card.filter);
                      onNavigateSection(card.tab);
                    }}
                    className={`text-left rounded-2xl p-3.5 transition-all hover:-translate-y-0.5 hover:shadow-md border ${
                      isGrad ? `bg-gradient-to-br ${card.tone} border-transparent` : card.tone
                    }`}
                  >
                    <div className={`text-[11px] font-bold uppercase ${isGrad ? 'text-white/85' : 'opacity-75'}`}>{card.label}</div>
                    <div className="text-lg font-black mt-1 truncate">{card.value}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">1. Monthly Credit Sales (INR)</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.monthlyCreditSales || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="salesRupees" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">2. Monthly Repayments (INR)</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.monthlyRepayments || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="repaymentsRupees" fill="#10b981" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">3. Outstanding Balance Trends</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={c.outstandingBalanceTrends || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="outstandingRupees" name="Outstanding" stroke="#ef4444" strokeWidth={2} />
                      <Line type="monotone" dataKey="repaymentsRupees" name="Repaid" stroke="#10b981" strokeWidth={2} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">4. Credit Utilization</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={c.creditUtilization || []} dataKey="value" nameKey="name" cx="50%" cy="50%" innerRadius={40} outerRadius={72} label>
                        {(c.creditUtilization || []).map((_: unknown, i: number) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">5. Paid vs Unpaid Amounts</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={c.paidVsUnpaid || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={72} label>
                        {(c.paidVsUnpaid || []).map((_: unknown, i: number) => (
                          <Cell key={i} fill={['#10b981', '#f97316'][i % 2]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">6. Overdue vs Current Accounts</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={c.overdueVsCurrent || []} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={72} label>
                        {(c.overdueVsCurrent || []).map((_: unknown, i: number) => (
                          <Cell key={i} fill={['#ef4444', '#0ea5e9'][i % 2]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">7. Top Credit Customers</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.topCreditCustomers || []} layout="vertical">
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis type="number" tick={{ fontSize: 11 }} />
                      <YAxis dataKey="name" type="category" width={100} tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="totalPurchasesRupees" name="Purchases" fill="#6366f1" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4">
                <h4 className="text-sm font-black mb-2">8. Repayment Performance (Monthly)</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={c.repaymentPerformance || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="creditSalesRupees" name="Credit Sales" stroke="#f59e0b" />
                      <Line type="monotone" dataKey="repaymentsRupees" name="Repayments" stroke="#10b981" />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 lg:col-span-2">
                <h4 className="text-sm font-black mb-2">9. Credit Transaction Distribution</h4>
                <div className="h-52">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={c.transactionDistribution || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="type" tick={{ fontSize: 11 }} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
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

  // 2. CREDIT SETTINGS
  const renderSettings = () => (
    <Card className="p-5 space-y-4">
      <h3 className="text-base font-black text-slate-900">
        {isHindi ? 'ग्राहक क्रेडिट / उधार नीति और सेटिंग्स' : 'Retailer Customer Credit Policy & Settings'}
      </h3>
      {!settingsForm ? (
        <div className="text-sm text-slate-500 py-6">Loading credit settings...</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={Boolean(settingsForm.enabled)} onChange={(e) => setSettingsForm({ ...settingsForm, enabled: e.target.checked })} />
            <span>{isHindi ? 'ग्राहक क्रेडिट / उधार सक्षम करें' : 'Enable Customer Credit Facility'}</span>
          </label>
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={Boolean(settingsForm.allowNewTransactions)} onChange={(e) => setSettingsForm({ ...settingsForm, allowNewTransactions: e.target.checked })} />
            <span>{isHindi ? 'नए क्रेडिट ऑर्डर की अनुमति दें' : 'Allow New Credit Transactions (Uncheck to pause new credit)'}</span>
          </label>
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={Boolean(settingsForm.requireTermsAcceptance)} onChange={(e) => setSettingsForm({ ...settingsForm, requireTermsAcceptance: e.target.checked })} />
            <span>{isHindi ? 'चेकआउट से पहले ग्राहक द्वारा शर्तें स्वीकार करना अनिवार्य' : 'Require Explicit Customer Terms Acceptance Before Credit Orders'}</span>
          </label>
          <label className="flex items-center gap-2 p-3 rounded-xl border border-slate-200 cursor-pointer">
            <input type="checkbox" checked={Boolean(settingsForm.blockWhenOverdue)} onChange={(e) => setSettingsForm({ ...settingsForm, blockWhenOverdue: e.target.checked })} />
            <span>{isHindi ? 'अतिदेय बकाया होने पर नए क्रेडिट ऑर्डर रोकें' : 'Block New Credit Orders When Overdue Exists'}</span>
          </label>
          <div>
            <label className="font-bold text-slate-600">Default Credit Limit (INR)</label>
            <input type="number" value={settingsForm.defaultLimitRupees ?? 5000} onChange={(e) => setSettingsForm({ ...settingsForm, defaultLimitRupees: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Max Outstanding Per Customer (INR)</label>
            <input type="number" value={settingsForm.maxCustOutRupees ?? 50000} onChange={(e) => setSettingsForm({ ...settingsForm, maxCustOutRupees: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Default Tenure (Days: 7/15/30/45/60/Custom)</label>
            <input type="number" min={1} max={365} value={settingsForm.defaultTenureDays ?? 15} onChange={(e) => setSettingsForm({ ...settingsForm, defaultTenureDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Due Date Calculation Rule</label>
            <select value={settingsForm.dueDateRule || 'days_after_purchase'} onChange={(e) => setSettingsForm({ ...settingsForm, dueDateRule: e.target.value })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1 bg-white">
              <option value="days_after_purchase">Days After Purchase</option>
              <option value="order_date">From Order Date</option>
              <option value="invoice_date">From Invoice Date</option>
              <option value="fixed_tenure">Fixed Tenure</option>
              <option value="fixed_calendar_day">Fixed Monthly Date</option>
            </select>
          </div>
          <div>
            <label className="font-bold text-slate-600">Grace Period (Days)</label>
            <input type="number" min={0} max={60} value={settingsForm.gracePeriodDays ?? 0} onChange={(e) => setSettingsForm({ ...settingsForm, gracePeriodDays: Number(e.target.value) })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
          </div>
          <div>
            <label className="font-bold text-slate-600">Approval Requirement Policy</label>
            <select value={settingsForm.approvalPolicy || 'auto_within_rules'} onChange={(e) => setSettingsForm({ ...settingsForm, approvalPolicy: e.target.value })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1 bg-white">
              <option value="auto_within_rules">Auto Within Configured Rules</option>
              <option value="retailer_approval_always">Retailer Approval Always Required</option>
            </select>
          </div>
          <div className="sm:col-span-2 flex justify-end pt-2">
            <Button
              disabled={Boolean(busyKey)}
              onClick={() =>
                runAction('save-cred-settings', async () => {
                  await api.patch('/retailer/credit/settings', {
                    enabled: Boolean(settingsForm.enabled),
                    allowNewTransactions: Boolean(settingsForm.allowNewTransactions),
                    requireTermsAcceptance: Boolean(settingsForm.requireTermsAcceptance),
                    blockWhenOverdue: Boolean(settingsForm.blockWhenOverdue),
                    defaultCreditLimitPaise: Math.round(Number(settingsForm.defaultLimitRupees || 5000) * 100),
                    maximumCustomerOutstandingPaise: Math.round(Number(settingsForm.maxCustOutRupees || 50000) * 100),
                    defaultTenureDays: Number(settingsForm.defaultTenureDays || 15),
                    dueDateRule: settingsForm.dueDateRule || 'days_after_purchase',
                    gracePeriodDays: Number(settingsForm.gracePeriodDays || 0),
                    approvalPolicy: settingsForm.approvalPolicy || 'auto_within_rules',
                  });
                  onNotifySuccess(isHindi ? 'क्रेडिट सेटिंग्स सफलतापूर्वक सहेजी गईं' : 'Credit policy settings updated cleanly');
                })
              }
            >
              {isHindi ? 'सेटिंग्स सहेजें' : 'Save Credit Settings'}
            </Button>
          </div>
        </div>
      )}
    </Card>
  );

  // 3, 4, 5, 9: CREDIT CUSTOMERS / ACTIVE / LIMIT MANAGEMENT / OUTSTANDING BALANCES
  const renderCustomersDirectory = () => {
    const rows = customersData?.items || [];
    const pg = customersData?.pagination || { page: 1, pages: 1, total: 0 };

    return (
      <div className="space-y-4">
        {renderPendingRequestsPanel()}

        <Card className="p-4 space-y-3 border-blue-200 bg-blue-50/40">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              {isHindi ? 'मोबाइल नंबर से सीधे ग्राहक को क्रेडिट दें' : 'Grant / Update Customer Credit by Mobile'}
            </h4>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction('grant-by-mobile', async () => {
                const limitPaise = Math.round(Number(grantForm.limitRupees || 0) * 100);
                await api.post('/retailer/credit/grant', {
                  customerMobile: grantForm.customerMobile.trim(),
                  creditLimitPaise: limitPaise,
                  durationDays: Number(grantForm.durationDays || 15),
                  reason: grantForm.reason.trim() || 'Granted directly by retailer',
                });
                onNotifySuccess(`Granted ${formatINR(limitPaise)} credit to +91 ${grantForm.customerMobile.trim()}`);
                setGrantForm({ customerMobile: '', limitRupees: '5000', durationDays: '15', reason: '' });
              });
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs"
          >
            <input
              required
              pattern="^[6-9]\d{9}$"
              maxLength={10}
              value={grantForm.customerMobile}
              onChange={(e) => setGrantForm({ ...grantForm, customerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              placeholder={isHindi ? '10-अंकीय मोबाइल नंबर' : 'Customer 10-digit Mobile'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <input
              required
              type="number"
              min={100}
              value={grantForm.limitRupees}
              onChange={(e) => setGrantForm({ ...grantForm, limitRupees: e.target.value })}
              placeholder={isHindi ? 'क्रेडिट सीमा (₹)' : 'Credit Limit (₹)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <select
              value={grantForm.durationDays}
              onChange={(e) => setGrantForm({ ...grantForm, durationDays: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            >
              <option value="7">7 Days</option>
              <option value="15">15 Days</option>
              <option value="30">30 Days</option>
            </select>
            <input
              value={grantForm.reason}
              onChange={(e) => setGrantForm({ ...grantForm, reason: e.target.value })}
              placeholder={isHindi ? 'टिप्पणी (वैकल्पिक)' : 'Audit note (optional)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <Button type="submit" size="sm" disabled={Boolean(busyKey)}>
              {isHindi ? 'क्रेडिट स्वीकृत करें' : 'Grant Credit'}
            </Button>
          </form>
        </Card>

        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {activeSection === 'active_credit_accounts'
                ? 'Active Credit Accounts'
                : activeSection === 'credit_limit_management'
                  ? 'Individual Credit Limit & Terms Management'
                  : activeSection === 'outstanding_balances'
                    ? 'Customer Outstanding Balances (Ledger Reconciled)'
                    : 'Credit Customers Directory'} ({pg.total})
            </h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Name, ID, Mobile, Order #, Txn Ref..." className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white w-56" />
            {activeSection === 'credit_customers' && (
              <select value={custFilter} onChange={(e) => setCustFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
                <option value="all">All Customers</option>
                <option value="active">Active Accounts</option>
                <option value="pending_approval">Pending Approval</option>
                <option value="credit_disabled">Credit Disabled</option>
                <option value="suspended">Suspended Accounts</option>
                <option value="fully_repaid">Fully Repaid</option>
                <option value="overdue">Overdue</option>
                <option value="near_limit">Near Credit Limit (80%+)</option>
                <option value="high_outstanding">Outstanding &gt; 0</option>
              </select>
            )}
          </div>
        </Card>

        {customersLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading credit accounts...</Card>
        ) : rows.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No credit customers found.</Card>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold">
                  <th className="p-3">Customer</th>
                  <th className="p-3">Limit &amp; Available</th>
                  <th className="p-3">Used / Outstanding</th>
                  <th className="p-3">Due &amp; Overdue</th>
                  <th className="p-3">Status &amp; Terms</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r: any) => (
                  <tr key={r.customerId} className="border-b border-slate-100 hover:bg-slate-50/70">
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{r.fullName}</div>
                      <div className="text-[11px] text-slate-500">{r.customerCode} • {r.mobile}</div>
                    </td>
                    <td className="p-3">
                      <div className="font-bold">{formatINR(r.creditLimitPaise)}</div>
                      <div className="text-[11px] text-emerald-700">Avail: {formatINR(r.availableCreditPaise)}</div>
                      {r.isOverLimit && (
                        <div className="text-[10px] font-bold text-rose-600">Over-limit (+{formatINR(r.overLimitPaise)})</div>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="font-black text-slate-900">{formatINR(r.outstandingPaise)}</div>
                      <div className="text-[11px] text-slate-500">
                        Util: {r.utilizationPct ?? 0}% • {r.isLedgerReconciled ? '✓ Reconciled' : `Ledger ${formatINR(r.ledgerReconciledPaise)}`}
                      </div>
                    </td>
                    <td className="p-3">
                      <div>Due: {r.nextDueDate ? formatDateIST(r.nextDueDate) : '—'}</div>
                      {r.overdueAmountPaise > 0 && <div className="text-rose-600 font-bold">Overdue: {formatINR(r.overdueAmountPaise)}</div>}
                    </td>
                    <td className="p-3 space-y-1">
                      <div><StatusPill status={r.accountStatus} /></div>
                      <div className="text-[10px] text-slate-500">
                        {r.requiresExplicitTermsAcceptance ? (r.termsAccepted ? 'Terms Accepted ✓' : 'Awaiting Terms Acceptance') : 'Standard Terms'}
                      </div>
                    </td>
                    <td className="p-3 text-right">
                      <div className="flex flex-wrap gap-1 justify-end">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setLimitModalCust({
                              customerId: r.customerId,
                              fullName: r.fullName,
                              limitRupees: String(Math.max(100, Math.round((r.creditLimitPaise || 500000) / 100))),
                              outstandingPaise: r.outstandingPaise || 0,
                              tenureDays: String(r.durationDays || 15),
                              dueDateRule: r.dueDateRule || 'days_after_purchase',
                              maxOutstandingRupees: String(Math.max(100, Math.round((r.creditLimitPaise || 500000) / 100))),
                              requireTermsAcceptance: Boolean(r.requiresExplicitTermsAcceptance),
                              reason: '',
                            })
                          }
                        >
                          {r.hasAccount ? 'Limit / Terms' : 'Enable Credit'}
                        </Button>
                        {r.hasAccount && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setSelectedCustomerId(r.customerId);
                                if (activeSection === 'outstanding_balances') onNavigateSection('customer_statements');
                              }}
                            >
                              <Eye className="w-3.5 h-3.5" />
                            </Button>
                            {r.outstandingPaise > 0 && (
                              <Button
                                size="sm"
                                onClick={() => {
                                  setRepayForm({
                                    customerId: r.customerId,
                                    amountRupees: String(Math.round(r.outstandingPaise / 100)),
                                    paymentMethod: 'cash',
                                    paymentReference: `REP-${Date.now().toString().slice(-6)}`,
                                    notes: 'Store counter repayment',
                                  });
                                  onNavigateSection('record_repayment');
                                }}
                              >
                                Repay
                              </Button>
                            )}
                            {r.creditEnabled && (
                              <Button
                                size="sm"
                                variant="ghost"
                                onClick={() =>
                                  runAction(`dis-${r.customerId}`, async () => {
                                    await api.post(`/retailer/credit/customers/${r.customerId}/disable`, { reason: 'Paused new purchases by retailer' });
                                    onNotifySuccess(`Disabled new credit for ${r.fullName} (repayments remain open)`);
                                  })
                                }
                              >
                                Disable New
                              </Button>
                            )}
                            {r.accountStatus === 'suspended' && (
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() =>
                                  runAction(`react-${r.customerId}`, async () => {
                                    await api.patch(`/retailer/credit/customers/${r.customerId}/status`, { status: 'active', reason: 'Reactivated after review' });
                                    onNotifySuccess(`Reactivated credit for ${r.fullName}`);
                                  })
                                }
                              >
                                Reactivate
                              </Button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {customerDetailData && selectedCustomerId && (
          <Card className="p-4 space-y-2 text-xs border-blue-200 bg-blue-50/30">
            <div className="flex justify-between items-center">
              <strong className="text-sm">Credit Profile: {customerDetailData.customer?.fullName} ({customerDetailData.customer?.mobile})</strong>
              <button type="button" onClick={() => setSelectedCustomerId('')}><X className="w-4 h-4" /></button>
            </div>
            <div>Approved Limit: {formatINR(customerDetailData.account?.creditLimitPaise || 0)} • Outstanding: {formatINR(customerDetailData.account?.outstandingPaise || 0)} • Available: {formatINR(customerDetailData.account?.availableCreditPaise || 0)} • Recent Credit Orders: {customerDetailData.recentOrders?.length || 0}</div>
          </Card>
        )}
      </div>
    );
  };

  // 6 & 12: TRANSACTIONS & IMMUTABLE LEDGER
  const renderLedgerOrTransactions = () => {
    const items = txnsData?.items || [];
    const pg = txnsData?.pagination || { page: 1, pages: 1, total: 0 };
    return (
      <div className="space-y-4">
        {renderPendingRequestsPanel()}

        <Card className="p-4 space-y-3 border-blue-200 bg-blue-50/40">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              {isHindi ? 'मोबाइल नंबर से सीधे ग्राहक को क्रेडिट दें' : 'Grant / Update Customer Credit by Mobile'}
            </h4>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction('grant-by-mobile', async () => {
                const limitPaise = Math.round(Number(grantForm.limitRupees || 0) * 100);
                await api.post('/retailer/credit/grant', {
                  customerMobile: grantForm.customerMobile.trim(),
                  creditLimitPaise: limitPaise,
                  durationDays: Number(grantForm.durationDays || 15),
                  reason: grantForm.reason.trim() || 'Granted directly by retailer',
                });
                onNotifySuccess(`Granted ${formatINR(limitPaise)} credit to +91 ${grantForm.customerMobile.trim()}`);
                setGrantForm({ customerMobile: '', limitRupees: '5000', durationDays: '15', reason: '' });
              });
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs"
          >
            <input
              required
              pattern="^[6-9]\d{9}$"
              maxLength={10}
              value={grantForm.customerMobile}
              onChange={(e) => setGrantForm({ ...grantForm, customerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              placeholder={isHindi ? '10-अंकीय मोबाइल नंबर' : 'Customer 10-digit Mobile'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <input
              required
              type="number"
              min={100}
              value={grantForm.limitRupees}
              onChange={(e) => setGrantForm({ ...grantForm, limitRupees: e.target.value })}
              placeholder={isHindi ? 'क्रेडिट सीमा (₹)' : 'Credit Limit (₹)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <select
              value={grantForm.durationDays}
              onChange={(e) => setGrantForm({ ...grantForm, durationDays: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            >
              <option value="7">7 Days</option>
              <option value="15">15 Days</option>
              <option value="30">30 Days</option>
            </select>
            <input
              value={grantForm.reason}
              onChange={(e) => setGrantForm({ ...grantForm, reason: e.target.value })}
              placeholder={isHindi ? 'टिप्पणी (वैकल्पिक)' : 'Audit note (optional)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <Button type="submit" size="sm" disabled={Boolean(busyKey)}>
              {isHindi ? 'क्रेडिट स्वीकृत करें' : 'Grant Credit'}
            </Button>
          </form>
        </Card>

        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">
              {activeSection === 'credit_ledger' ? 'Immutable Customer Credit Ledger' : 'Credit Transactions'} ({pg.total})
            </h3>
            <p className="text-xs text-slate-500">Posted financial entries are append-only &amp; cannot be deleted. Corrections use signed reversals/adjustments.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Ref / Order #..." className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white" />
            <select value={txnTypeFilter} onChange={(e) => setTxnTypeFilter(e.target.value)} className="h-9 px-2.5 rounded-lg border border-slate-200 text-xs bg-white">
              <option value="all">All Types</option>
              <option value="credit_sale">Credit Sale</option>
              <option value="partial_repayment">Partial Repayment</option>
              <option value="full_repayment">Full Repayment</option>
              <option value="CREDIT_LIMIT_CHANGE">Limit Change</option>
              <option value="CREDIT_REVERSAL">Credit Reversal</option>
              <option value="REPAYMENT_REVERSAL">Repayment Reversal</option>
              <option value="CREDIT_ADJUSTMENT">Credit Adjustment</option>
              <option value="DEBIT_ADJUSTMENT">Debit Adjustment</option>
            </select>
          </div>
        </Card>

        {activeSection === 'credit_ledger' && (
          <Card className="p-4 space-y-2 text-xs">
            <div className="font-bold text-slate-800">Authorized Balance Adjustment (Audited &amp; Immutable)</div>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2">
              <select value={adjForm.customerId} onChange={(e) => setAdjForm({ ...adjForm, customerId: e.target.value })} className="h-9 px-2 rounded border border-slate-200 bg-white">
                <option value="">-- Customer --</option>
                {(customersData?.items || []).filter((c: any) => c.hasAccount).map((c: any) => (
                  <option key={c.customerId} value={c.customerId}>{c.fullName}</option>
                ))}
              </select>
              <select value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value })} className="h-9 px-2 rounded border border-slate-200 bg-white">
                <option value="CREDIT_ADJUSTMENT">Credit Adjustment (Reduce)</option>
                <option value="DEBIT_ADJUSTMENT">Debit Adjustment (Add)</option>
              </select>
              <input type="number" placeholder="Amount (INR)" value={adjForm.amountRupees} onChange={(e) => setAdjForm({ ...adjForm, amountRupees: e.target.value })} className="h-9 px-2 rounded border border-slate-200" />
              <input placeholder="Mandatory Reason..." value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} className="h-9 px-2 rounded border border-slate-200" />
              <Button
                size="sm"
                disabled={!adjForm.customerId || !adjForm.amountRupees || adjForm.reason.trim().length < 4 || Boolean(busyKey)}
                onClick={() =>
                  runAction('post-adj', async () => {
                    await api.post('/retailer/credit/adjustments', {
                      customerId: adjForm.customerId,
                      adjustmentType: adjForm.adjustmentType,
                      amountPaise: Math.round(Number(adjForm.amountRupees) * 100),
                      reason: adjForm.reason.trim(),
                    });
                    setAdjForm({ ...adjForm, amountRupees: '', reason: '' });
                    onNotifySuccess('Adjustment entry posted immutably');
                  })
                }
              >
                Post Adjustment
              </Button>
            </div>
          </Card>
        )}

        {txnsLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading ledger entries...</Card>
        ) : (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-slate-600 font-bold">
                  <th className="p-3">Ledger Ref &amp; Date</th>
                  <th className="p-3">Customer</th>
                  <th className="p-3">Type &amp; Ref</th>
                  <th className="p-3">Debit (+)</th>
                  <th className="p-3">Credit (-)</th>
                  <th className="p-3">Balance After</th>
                  <th className="p-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {items.map((t: any) => (
                  <tr key={t.transactionRef} className="border-b border-slate-100">
                    <td className="p-3">
                      <div className="font-bold">{t.transactionRef}</div>
                      <div className="text-[11px] text-slate-500">{formatDateIST(t.createdAt)}</div>
                    </td>
                    <td className="p-3">{t.customerName}</td>
                    <td className="p-3">
                      <Badge className="bg-slate-100 text-slate-800">{t.type}</Badge>
                      <div className="text-[11px] text-slate-500 mt-0.5">{t.orderNumber || t.paymentReference || t.notes}</div>
                    </td>
                    <td className="p-3 font-bold text-rose-700">{t.debitPaise > 0 ? formatINR(t.debitPaise) : '—'}</td>
                    <td className="p-3 font-bold text-emerald-700">{t.creditPaise > 0 ? formatINR(t.creditPaise) : '—'}</td>
                    <td className="p-3 font-black">{formatINR(t.balanceAfterPaise)}</td>
                    <td className="p-3 text-right">
                      {!['reversal', 'CREDIT_REVERSAL', 'REPAYMENT_REVERSAL', 'CREDIT_LIMIT_CHANGE'].includes(t.type) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReverseReason('');
                            setReverseModalTxn({ ref: t.transactionRef, amountPaise: t.amountPaise, type: t.type });
                          }}
                        >
                          Reverse
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
    );
  };

  // 7: RECORD REPAYMENT + RECEIPT
  const renderRecordRepayment = () => {
    const accounts = (customersData?.items || []).filter((c: any) => c.hasAccount);
    const chosen = accounts.find((c: any) => c.customerId === repayForm.customerId);
    return (
      <div className="space-y-4">
        <Card className="p-5 space-y-4">
          <h3 className="text-base font-black text-slate-900">Record Customer Credit Repayment</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="font-bold text-slate-600">Select Customer Credit Account</label>
              <select
                value={repayForm.customerId}
                onChange={(e) => setRepayForm({ ...repayForm, customerId: e.target.value })}
                className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1 bg-white"
              >
                <option value="">-- Select customer --</option>
                {accounts.map((c: any) => (
                  <option key={c.customerId} value={c.customerId}>
                    {c.fullName} (Outstanding: {formatINR(c.outstandingPaise)})
                  </option>
                ))}
              </select>
              {chosen && (
                <div className="text-[11px] text-slate-600 mt-1">
                  Outstanding: <strong>{formatINR(chosen.outstandingPaise)}</strong> • Limit: {formatINR(chosen.creditLimitPaise)}
                </div>
              )}
            </div>
            <div>
              <label className="font-bold text-slate-600">Repayment Amount (INR)</label>
              <input type="number" min={1} value={repayForm.amountRupees} onChange={(e) => setRepayForm({ ...repayForm, amountRupees: e.target.value })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
            </div>
            <div>
              <label className="font-bold text-slate-600">Payment Method</label>
              <select value={repayForm.paymentMethod} onChange={(e) => setRepayForm({ ...repayForm, paymentMethod: e.target.value })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1 bg-white">
                <option value="cash">Cash (Received at Store)</option>
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="gateway">Online Gateway</option>
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600">Payment Reference / Receipt #</label>
              <input value={repayForm.paymentReference} onChange={(e) => setRepayForm({ ...repayForm, paymentReference: e.target.value })} placeholder="Auto-generated if blank" className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
            </div>
            <div className="sm:col-span-2">
              <label className="font-bold text-slate-600">Notes</label>
              <input value={repayForm.notes} onChange={(e) => setRepayForm({ ...repayForm, notes: e.target.value })} className="w-full h-9 px-3 rounded-lg border border-slate-200 mt-1" />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button
                disabled={!repayForm.customerId || !repayForm.amountRupees || Boolean(busyKey)}
                onClick={() =>
                  runAction('record-rep', async () => {
                    const res = await api.post('/retailer/credit/repayments', {
                      customerId: repayForm.customerId,
                      amountPaise: Math.round(Number(repayForm.amountRupees) * 100),
                      paymentMethod: repayForm.paymentMethod,
                      paymentReference: repayForm.paymentReference || undefined,
                      notes: repayForm.notes || 'Recorded by retailer',
                    });
                    setLastReceipt(res.data.data.transaction);
                    setRepayForm({ ...repayForm, amountRupees: '', paymentReference: '', notes: '' });
                    onNotifySuccess('Repayment verified & posted to ledger');
                  })
                }
              >
                Post Repayment &amp; Generate Receipt
              </Button>
            </div>
          </div>
        </Card>

        {lastReceipt && (
          <Card className="p-5 border-emerald-200 bg-emerald-50/40 space-y-2 text-xs">
            <div className="flex justify-between items-center">
              <strong className="text-sm text-emerald-900">Repayment Receipt: {lastReceipt.transactionRef}</strong>
              <Button size="sm" variant="outline" onClick={() => window.print()}>
                <Printer className="w-3.5 h-3.5 mr-1" /> Print Receipt
              </Button>
            </div>
            <div>Paid: <strong>{formatINR(lastReceipt.amountPaise)}</strong> ({lastReceipt.paymentMethod}) • Previous Balance: {formatINR(lastReceipt.balanceBeforePaise)} → Remaining Balance: <strong>{formatINR(lastReceipt.balanceAfterPaise)}</strong></div>
          </Card>
        )}
      </div>
    );
  };

  // 8: REPAYMENT HISTORY
  const renderRepaymentHistory = () => (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap justify-between items-center gap-2">
        <h3 className="text-sm font-black text-slate-900">Customer Credit Repayment History</h3>
        <select value={txnTypeFilter} onChange={(e) => setTxnTypeFilter(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white">
          <option value="all">All Verification Statuses</option>
          <option value="verified">Verified</option>
          <option value="pending_verification">Pending Verification</option>
          <option value="rejected">Rejected / Failed</option>
        </select>
      </Card>
      {repaymentsLoading ? (
        <Card className="p-8 text-center text-sm text-slate-500">Loading repayments...</Card>
      ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 font-bold text-slate-600">
                <th className="p-3">Repayment ID</th>
                <th className="p-3">Customer</th>
                <th className="p-3">Method &amp; Ref</th>
                <th className="p-3">Paid</th>
                <th className="p-3">Balance After</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {repaymentsData.map((r: any) => (
                <tr key={r.transactionRef} className="border-b border-slate-100">
                  <td className="p-3">
                    <div className="font-bold">{r.transactionRef}</div>
                    <div className="text-[11px] text-slate-500">{formatDateIST(r.createdAt)}</div>
                  </td>
                  <td className="p-3">{r.customerId?.fullName || 'Customer'}</td>
                  <td className="p-3 uppercase">{r.paymentMethod} • {r.paymentReference}</td>
                  <td className="p-3 font-black text-emerald-700">{formatINR(r.amountPaise)}</td>
                  <td className="p-3">{formatINR(r.balanceAfterPaise)}</td>
                  <td className="p-3"><StatusPill status={r.verificationStatus || 'verified'} /></td>
                  <td className="p-3 text-right">
                    {r.verificationStatus === 'pending_verification' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          runAction(`ver-${r.transactionRef}`, async () => {
                            await api.post(`/retailer/credit/repayments/${r.transactionRef}/verify`, { action: 'confirm' });
                            onNotifySuccess(`Verified cash repayment ${r.transactionRef}`);
                          })
                        }
                      >
                        Confirm Cash
                      </Button>
                    )}
                    {r.verificationStatus === 'verified' && r.type !== 'REPAYMENT_REVERSAL' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setReverseReason('');
                          setReverseModalTxn({ ref: r.transactionRef, amountPaise: r.amountPaise, type: r.type });
                        }}
                      >
                        Reverse
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );

  // 10 & 11: UPCOMING DUE & OVERDUE ACCOUNTS
  const renderDuePages = () => {
    const isOverdue = activeSection === 'overdue_accounts';
    const items = isOverdue ? overdueData : upcomingData;
    return (
      <div className="space-y-4">
        {renderPendingRequestsPanel()}

        <Card className="p-4 space-y-3 border-blue-200 bg-blue-50/40">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              {isHindi ? 'मोबाइल नंबर से सीधे ग्राहक को क्रेडिट दें' : 'Grant / Update Customer Credit by Mobile'}
            </h4>
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runAction('grant-by-mobile', async () => {
                const limitPaise = Math.round(Number(grantForm.limitRupees || 0) * 100);
                await api.post('/retailer/credit/grant', {
                  customerMobile: grantForm.customerMobile.trim(),
                  creditLimitPaise: limitPaise,
                  durationDays: Number(grantForm.durationDays || 15),
                  reason: grantForm.reason.trim() || 'Granted directly by retailer',
                });
                onNotifySuccess(`Granted ${formatINR(limitPaise)} credit to +91 ${grantForm.customerMobile.trim()}`);
                setGrantForm({ customerMobile: '', limitRupees: '5000', durationDays: '15', reason: '' });
              });
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 text-xs"
          >
            <input
              required
              pattern="^[6-9]\d{9}$"
              maxLength={10}
              value={grantForm.customerMobile}
              onChange={(e) => setGrantForm({ ...grantForm, customerMobile: e.target.value.replace(/\D/g, '').slice(0, 10) })}
              placeholder={isHindi ? '10-अंकीय मोबाइल नंबर' : 'Customer 10-digit Mobile'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <input
              required
              type="number"
              min={100}
              value={grantForm.limitRupees}
              onChange={(e) => setGrantForm({ ...grantForm, limitRupees: e.target.value })}
              placeholder={isHindi ? 'क्रेडिट सीमा (₹)' : 'Credit Limit (₹)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <select
              value={grantForm.durationDays}
              onChange={(e) => setGrantForm({ ...grantForm, durationDays: e.target.value })}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            >
              <option value="7">7 Days</option>
              <option value="15">15 Days</option>
              <option value="30">30 Days</option>
            </select>
            <input
              value={grantForm.reason}
              onChange={(e) => setGrantForm({ ...grantForm, reason: e.target.value })}
              placeholder={isHindi ? 'टिप्पणी (वैकल्पिक)' : 'Audit note (optional)'}
              className="h-9 px-3 rounded-lg border border-slate-200 bg-white"
            />
            <Button type="submit" size="sm" disabled={Boolean(busyKey)}>
              {isHindi ? 'क्रेडिट स्वीकृत करें' : 'Grant Credit'}
            </Button>
          </form>
        </Card>

        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-black text-slate-900">
            {isOverdue ? 'Overdue Customer Credit Accounts & Aging' : 'Upcoming Due Payments'}
          </h3>
          {isOverdue ? (
            <select value={overdueBucket} onChange={(e) => setOverdueBucket(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white">
              <option value="all">All Overdue Buckets</option>
              <option value="1_7">1–7 Days Overdue</option>
              <option value="8_15">8–15 Days Overdue</option>
              <option value="16_30">16–30 Days Overdue</option>
              <option value="31_60">31–60 Days Overdue</option>
              <option value="60_plus">More Than 60 Days</option>
            </select>
          ) : (
            <select value={dueFilter} onChange={(e) => setDueFilter(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white">
              <option value="today">Due Today</option>
              <option value="tomorrow">Due Tomorrow</option>
              <option value="7_days">Due Within 7 Days</option>
              <option value="15_days">Due Within 15 Days</option>
            </select>
          )}
        </Card>

        {(isOverdue ? overdueLoading : upcomingLoading) ? (
          <Card className="p-8 text-center text-sm text-slate-500">Loading due schedules...</Card>
        ) : items.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">No due obligations in this category.</Card>
        ) : (
          <div className="space-y-2.5">
            {items.map((o: any) => (
              <Card key={o._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <strong className="text-sm text-slate-900">{o.customerName}</strong>
                    <span className="text-slate-500">{o.customerMobile}</span>
                    <Badge className={isOverdue ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'}>
                      {isOverdue ? `${o.daysOverdue} days overdue` : `Due in ${o.daysRemaining} days`}
                    </Badge>
                  </div>
                  <div className="text-slate-500 mt-1">
                    Ref: {o.orderNumber || o.obligationNumber} • Due Date: {formatDateIST(o.dueDate)} • Remaining: <strong>{formatINR(o.remainingPaise)}</strong>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      runAction(`rem-${o._id}`, async () => {
                        await api.post(`/retailer/credit/upcoming-due/${o._id}/remind`, {});
                        onNotifySuccess(`Reminder dispatched to ${o.customerName}`);
                      })
                    }
                  >
                    <Bell className="w-3.5 h-3.5 mr-1" /> Send Reminder
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      setRepayForm({
                        customerId: String(o.customerId?._id || o.customerId),
                        amountRupees: String(Math.round(o.remainingPaise / 100)),
                        paymentMethod: 'cash',
                        paymentReference: `REP-${Date.now().toString().slice(-6)}`,
                        notes: `Settlement for ${o.obligationNumber}`,
                      });
                      onNavigateSection('record_repayment');
                    }}
                  >
                    Record Repayment
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  };

  // 13: STATEMENTS
  const renderStatements = () => {
    const accounts = (customersData?.items || []).filter((c: any) => c.hasAccount);
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap justify-between items-center gap-3">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-blue-600" />
            <h3 className="text-sm font-black text-slate-900">Customer Credit Statement</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            <select value={effectiveSelectedCustId} onChange={(e) => setSelectedCustomerId(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs bg-white min-w-[220px]">
              <option value="">-- Select customer --</option>
              {accounts.map((c: any) => (
                <option key={c.customerId} value={c.customerId}>{c.fullName}</option>
              ))}
            </select>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5 mr-1" /> Print / PDF
            </Button>
          </div>
        </Card>
        {statementLoading || !statementData ? (
          <Card className="p-8 text-center text-sm text-slate-500">Select a credit customer above to generate statement.</Card>
        ) : (
          <Card className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl">
              <div>Opening Balance: <strong>{formatINR(statementData.openingBalancePaise)}</strong></div>
              <div>Total Credit Sales: <strong>{formatINR(statementData.totalPurchasesPaise)}</strong></div>
              <div>Total Repayments: <strong className="text-emerald-700">{formatINR(statementData.totalRepaymentsPaise)}</strong></div>
              <div>Closing Balance: <strong className="text-rose-700">{formatINR(statementData.closingBalancePaise)}</strong></div>
            </div>
            <div className="space-y-1.5">
              {(statementData.entries || []).map((e: any) => (
                <div key={e.transactionRef} className="flex justify-between p-2 border-b border-slate-100">
                  <span>{formatDateIST(e.createdAt)} • <strong>{e.type}</strong> ({e.transactionRef})</span>
                  <span>{formatINR(e.amountPaise)} → Bal: <strong>{formatINR(e.balanceAfterPaise)}</strong></span>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    );
  };

  // 14: REPORTS & ANALYTICS
  const renderReports = () => {
    const s = reportsData?.summary || {};
    const aging = reportsData?.aging || {};
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap justify-between items-center gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">Credit Reports, Aging &amp; Recovery Analytics</h3>
          </div>
          <div className="flex flex-wrap gap-2">
            {renderDatePresets()}
            <Button size="sm" variant="outline" onClick={() => exportCsv(reportsData?.customers || [], `credit-report-${datePreset}.csv`)}>
              <Download className="w-3.5 h-3.5 mr-1" /> Export CSV
            </Button>
          </div>
        </Card>
        {reportsLoading ? (
          <Card className="p-8 text-center text-sm text-slate-500">Generating credit report...</Card>
        ) : (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <Card className="p-3.5">Window Credit Sales: <div className="text-base font-black mt-1">{formatINR(s.totalCreditSalesWindowPaise || 0)}</div></Card>
              <Card className="p-3.5">Window Repayments: <div className="text-base font-black text-emerald-700 mt-1">{formatINR(s.totalRepaidWindowPaise || 0)}</div></Card>
              <Card className="p-3.5">Recovery Rate: <div className="text-base font-black text-blue-700 mt-1">{s.recoveryRatePct ?? 0}%</div></Card>
              <Card className="p-3.5">Total Outstanding: <div className="text-base font-black text-rose-700 mt-1">{formatINR(s.totalOutstandingBalancePaise || 0)}</div></Card>
            </div>
            <Card className="p-4 text-xs">
              <h4 className="font-black text-sm mb-2">Overdue Aging Breakdown</h4>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                <div className="p-2 rounded bg-slate-50">1–7 Days: <strong>{formatINR(aging.bucket_1_7 || 0)}</strong></div>
                <div className="p-2 rounded bg-amber-50">8–15 Days: <strong>{formatINR(aging.bucket_8_15 || 0)}</strong></div>
                <div className="p-2 rounded bg-orange-50">16–30 Days: <strong>{formatINR(aging.bucket_16_30 || 0)}</strong></div>
                <div className="p-2 rounded bg-rose-50">31–60 Days: <strong>{formatINR(aging.bucket_31_60 || 0)}</strong></div>
                <div className="p-2 rounded bg-red-100">60+ Days: <strong>{formatINR(aging.bucket_60_plus || 0)}</strong></div>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  };

  // 15 & 16: CREDIT NOTIFICATIONS & PERMISSIONS
  const renderNotifications = () => (
    <Card className="p-5 space-y-3 text-xs">
      <h3 className="text-base font-black text-slate-900">Credit Alerts &amp; Reminder Dispatch Log</h3>
      {(notifsData?.notifications || []).length === 0 ? (
        <div className="text-slate-400 py-6 text-center">No credit notifications logged yet.</div>
      ) : (
        (notifsData?.notifications || []).map((n: any) => (
          <div key={n._id} className="p-3 rounded-xl border border-slate-100 flex justify-between">
            <div><strong>{n.title}</strong><div className="text-slate-500">{n.message}</div></div>
            <span className="text-slate-400">{formatDateIST(n.createdAt)}</span>
          </div>
        ))
      )}
    </Card>
  );

  const renderPermissions = () => (
    <Card className="p-5 space-y-3 text-xs">
      <h3 className="text-base font-black text-slate-900">Credit Role Permissions &amp; Approval Matrix</h3>
      <div className="space-y-2">
        {permRoles.map((r: any) => (
          <div key={r._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap justify-between items-center gap-2">
            <div>
              <div className="font-bold text-slate-900">{r.name} ({r.roleCode})</div>
              <div className="text-slate-500">{r.description}</div>
            </div>
            <div className="flex flex-wrap gap-1">
              {['khata.manage', 'credit.approve', 'credit.limit.manage', 'credit.repayment.record', 'credit.reverse', 'credit.adjust'].map((perm) => {
                const has = (r.permissions || []).includes(perm);
                return (
                  <button
                    key={perm}
                    type="button"
                    onClick={() =>
                      runAction(`perm-${r.roleCode}-${perm}`, async () => {
                        const nextPerms = has
                          ? r.permissions.filter((p: string) => p !== perm)
                          : [...r.permissions, perm];
                        await api.patch('/retailer/credit/permissions', {
                          roles: [{ roleCode: r.roleCode, permissions: nextPerms }],
                        });
                        onNotifySuccess(`Updated ${perm} for ${r.name}`);
                      })
                    }
                    className={`px-2 py-1 rounded text-[10px] font-bold border ${
                      has ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {perm}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </Card>
  );

  return (
    <div className="space-y-4">
      {activeSection === 'credit_dashboard' && renderDashboard()}
      {activeSection === 'credit_settings' && renderSettings()}
      {['credit_customers', 'active_credit_accounts', 'credit_limit_management', 'outstanding_balances'].includes(activeSection) && renderCustomersDirectory()}
      {['credit_transactions', 'credit_ledger'].includes(activeSection) && renderLedgerOrTransactions()}
      {activeSection === 'record_repayment' && renderRecordRepayment()}
      {activeSection === 'repayment_history' && renderRepaymentHistory()}
      {['upcoming_due_payments', 'overdue_accounts'].includes(activeSection) && renderDuePages()}
      {activeSection === 'customer_statements' && renderStatements()}
      {activeSection === 'credit_reports_analytics' && renderReports()}
      {activeSection === 'credit_notifications' && renderNotifications()}
      {activeSection === 'credit_permissions' && renderPermissions()}

      {/* Limit & Terms Configuration Modal */}
      {limitModalCust && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white text-xs">
            <h4 className="text-base font-black text-slate-900">Configure Credit Limit — {limitModalCust.fullName}</h4>
            <div>
              <label className="font-bold text-slate-600">Credit Limit (INR)</label>
              <input type="number" value={limitModalCust.limitRupees} onChange={(e) => setLimitModalCust({ ...limitModalCust, limitRupees: e.target.value })} className="w-full h-9 px-3 rounded border border-slate-200 mt-1" />
              <div className="mt-1 flex justify-between text-[11px] text-slate-500">
                <span>Current Used / Outstanding: <strong>{formatINR(limitModalCust.outstandingPaise)}</strong></span>
                <span>
                  New Available:{' '}
                  <strong className="text-emerald-700">
                    {formatINR(Math.max(0, Math.round(Number(limitModalCust.limitRupees || 0) * 100) - limitModalCust.outstandingPaise))}
                  </strong>
                </span>
              </div>
              {Math.round(Number(limitModalCust.limitRupees || 0) * 100) < limitModalCust.outstandingPaise && (
                <div className="mt-1.5 p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-semibold text-amber-900">
                  {isHindi
                    ? 'नई सीमा वर्तमान बकाया से कम है — बकाया राशि सुरक्षित रहेगी और उपलब्ध क्रेडिट ₹0 हो जाएगा।'
                    : 'New limit is below current outstanding — existing debt stays intact and available credit becomes ₹0 until repaid.'}
                </div>
              )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold text-slate-600">Tenure (Days)</label>
                <input type="number" value={limitModalCust.tenureDays} onChange={(e) => setLimitModalCust({ ...limitModalCust, tenureDays: e.target.value })} className="w-full h-9 px-3 rounded border border-slate-200 mt-1" />
              </div>
              <div>
                <label className="font-bold text-slate-600">Due Date Rule</label>
                <select value={limitModalCust.dueDateRule} onChange={(e) => setLimitModalCust({ ...limitModalCust, dueDateRule: e.target.value })} className="w-full h-9 px-2 rounded border border-slate-200 mt-1 bg-white">
                  <option value="days_after_purchase">Days After Purchase</option>
                  <option value="order_date">Order Date</option>
                  <option value="invoice_date">Invoice Date</option>
                  <option value="fixed_calendar_day">Fixed Monthly Day</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={limitModalCust.requireTermsAcceptance} onChange={(e) => setLimitModalCust({ ...limitModalCust, requireTermsAcceptance: e.target.checked })} />
              <span>Require customer terms acceptance before credit checkout</span>
            </label>
            <input value={limitModalCust.reason} onChange={(e) => setLimitModalCust({ ...limitModalCust, reason: e.target.value })} placeholder="Audit reason for limit change..." className="w-full h-9 px-3 rounded border border-slate-200" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setLimitModalCust(null)}>Cancel</Button>
              <Button
                size="sm"
                disabled={Boolean(busyKey)}
                onClick={() =>
                  runAction('save-limit', async () => {
                    await api.patch(`/retailer/credit/customers/${limitModalCust.customerId}/limit`, {
                      creditLimitPaise: Math.round(Number(limitModalCust.limitRupees || 5000) * 100),
                      durationDays: Number(limitModalCust.tenureDays || 15),
                      dueDateRule: limitModalCust.dueDateRule,
                      requireTermsAcceptance: limitModalCust.requireTermsAcceptance,
                      reason: limitModalCust.reason || 'Updated via Credit Management',
                    });
                    onNotifySuccess(`Updated credit terms for ${limitModalCust.fullName}`);
                    setLimitModalCust(null);
                  })
                }
              >
                Save Credit Terms
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* Reverse Transaction Modal */}
      {reverseModalTxn && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 bg-white text-xs">
            <h4 className="text-base font-black text-slate-900">Reverse Entry ({reverseModalTxn.ref})</h4>
            <p className="text-slate-500">Creates a permanent offsetting reversal entry without deleting or editing history. Amount: <strong>{formatINR(reverseModalTxn.amountPaise)}</strong></p>
            <textarea rows={2} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder="Mandatory reversal reason (min 4 chars)..." className="w-full p-2 rounded border border-slate-200" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setReverseModalTxn(null)}>Cancel</Button>
              <Button
                size="sm"
                variant="danger"
                disabled={reverseReason.trim().length < 4 || Boolean(busyKey)}
                onClick={() =>
                  runAction('rev-txn', async () => {
                    await api.post(`/retailer/credit/transactions/${reverseModalTxn.ref}/reverse`, {
                      reason: reverseReason.trim(),
                    });
                    onNotifySuccess(`Reversal posted for ${reverseModalTxn.ref}`);
                    setReverseModalTxn(null);
                  })
                }
              >
                Confirm Reversal
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
