import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  BookOpen,
  CalendarClock,
  CheckCircle2,
  Clock3,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Landmark,
  Loader2,
  RefreshCw,
  Search,
  Send,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';

export type CreditSubmenuMode =
  | 'credit_dashboard'
  | 'credit_settings'
  | 'credit_requests'
  | 'credit_approved'
  | 'credit_pending'
  | 'credit_rejected'
  | 'credit_limits'
  | 'credit_ledger'
  | 'credit_sales'
  | 'credit_repayments'
  | 'credit_partial_repayments'
  | 'credit_outstanding'
  | 'credit_overdue'
  | 'credit_upcoming'
  | 'credit_adjustments'
  | 'credit_statements'
  | 'credit_reports'
  | 'credit_notifications';

const SUBMENU_TABS: Array<{ id: CreditSubmenuMode; en: string; hi: string }> = [
  { id: 'credit_dashboard', en: 'Credit Dashboard', hi: 'क्रेडिट डैशबोर्ड' },
  { id: 'credit_settings', en: 'Credit Settings', hi: 'क्रेडिट सेटिंग्स' },
  { id: 'credit_requests', en: 'Credit Requests', hi: 'क्रेडिट अनुरोध' },
  { id: 'credit_approved', en: 'Approved Accounts', hi: 'स्वीकृत खाते' },
  { id: 'credit_pending', en: 'Pending Requests', hi: 'लंबित अनुरोध' },
  { id: 'credit_rejected', en: 'Rejected Requests', hi: 'अस्वीकृत अनुरोध' },
  { id: 'credit_limits', en: 'Retailer Credit Limits', hi: 'क्रेडिट सीमाएँ' },
  { id: 'credit_ledger', en: 'Credit Ledger', hi: 'क्रेडिट बहीखाता' },
  { id: 'credit_sales', en: 'Credit Sales', hi: 'क्रेडिट बिक्री' },
  { id: 'credit_repayments', en: 'Repayments', hi: 'पुनर्भुगतान' },
  { id: 'credit_partial_repayments', en: 'Partial Repayments', hi: 'आंशिक भुगतान' },
  { id: 'credit_outstanding', en: 'Outstanding Amount', hi: 'बकाया राशि' },
  { id: 'credit_overdue', en: 'Overdue Accounts', hi: 'अतिदेय खाते' },
  { id: 'credit_upcoming', en: 'Upcoming Repayments', hi: 'आगामी भुगतान' },
  { id: 'credit_adjustments', en: 'Credit Adjustments', hi: 'क्रेडिट समायोजन' },
  { id: 'credit_statements', en: 'Credit Statements', hi: 'क्रेडिट स्टेटमेंट' },
  { id: 'credit_reports', en: 'Credit Reports', hi: 'क्रेडिट रिपोर्ट' },
  { id: 'credit_notifications', en: 'Credit Notifications', hi: 'क्रेडिट सूचनाएँ' },
];

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: string | Date): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

interface CreditAccountRow {
  _id: string;
  buyerId: string;
  retailerName: string;
  businessName: string;
  mobile: string;
  status: string;
  creditLimitPaise: number;
  outstandingPaise: number;
  availableCreditPaise: number;
  maxOutstandingPaise?: number;
  durationDays: number;
  dueDateRule?: string;
  eligibilityStatus?: string;
  specialConditions?: string;
  nextDueDate?: string;
  isOverdue: boolean;
  daysOverdue: number;
  daysToDue: number | null;
  utilizationPct: number;
  totalCreditIssuedPaise?: number;
  totalRepaidPaise?: number;
}

export function WholesalerCreditModule({
  mode = 'credit_dashboard',
  initialFilter,
  onNavigateTab,
  notify,
}: {
  mode?: CreditSubmenuMode;
  initialFilter?: 'all' | 'outstanding' | 'overdue';
  onNavigateTab?: (nextTab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const L = (en: string, hi: string) => (isHindi ? hi : en);
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [buyerFilter, setBuyerFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dueStatusFilter, setDueStatusFilter] = useState(initialFilter === 'overdue' ? 'overdue' : initialFilter === 'outstanding' ? 'upcoming' : 'all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [profileRetailerId, setProfileRetailerId] = useState<string | null>(null);
  const [ledgerRetailerId, setLedgerRetailerId] = useState<string>('all');
  const [stmtRetailerId, setStmtRetailerId] = useState<string>('');
  const [approveModal, setApproveModal] = useState<{ id: string; businessName: string; limitInr: string; periodDays: string; dueDateRule: 'net_days' | 'end_of_month' | 'fixed_cycle'; conditions: string } | null>(null);
  const [rejectModal, setRejectModal] = useState<{ id: string; businessName: string; reason: string } | null>(null);
  const [repayForm, setRepayForm] = useState({ accountId: '', amountInr: '', method: 'upi' as 'upi' | 'cash' | 'bank_transfer' | 'cheque' | 'online', ref: '', notes: '' });
  const [adjForm, setAdjForm] = useState({ accountId: '', adjustmentType: 'credit_note' as const, amountInr: '', originalRef: '', reason: '', approveImmediately: true });

  useEffect(() => {
    if (initialFilter === 'overdue') setDueStatusFilter('overdue');
  }, [initialFilter]);

  useEffect(() => {
    const onWcEvt = () => {
      qc.invalidateQueries({ queryKey: ['ws-credit'] });
      qc.invalidateQueries({ queryKey: ['ws-erp-credit'] });
    };
    window.addEventListener('rh:wholesaler-credit-event', onWcEvt);
    return () => window.removeEventListener('rh:wholesaler-credit-event', onWcEvt);
  }, [qc]);

  const invalidateCredit = () => {
    qc.invalidateQueries({ queryKey: ['ws-credit'] });
    qc.invalidateQueries({ queryKey: ['ws-erp-credit'] });
    qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
  };

  const { data: dashData, isLoading: dashLoading, refetch: refetchDash } = useQuery({
    queryKey: ['ws-credit', 'dashboard', search, buyerFilter, statusFilter, dueStatusFilter, fromDate, toDate],
    queryFn: async () => {
      const p = new URLSearchParams({ status: statusFilter, dueStatus: dueStatusFilter });
      if (search.trim()) p.set('search', search.trim());
      if (buyerFilter) p.set('buyerId', buyerFilter);
      if (fromDate) p.set('from', fromDate);
      if (toDate) p.set('to', toDate);
      return (await api.get(`/wholesalers/credit/dashboard?${p.toString()}`)).data.data;
    },
    refetchInterval: 20_000,
  });

  const { data: settingsData, refetch: refetchSettings } = useQuery({
    queryKey: ['ws-credit', 'settings'],
    queryFn: async () => (await api.get('/wholesalers/credit/settings')).data.data,
    enabled: mode === 'credit_settings',
  });

  const reqStatusQuery = mode === 'credit_pending' ? 'pending' : mode === 'credit_rejected' ? 'rejected' : 'all';
  const { data: requestsList = [], isLoading: reqLoading } = useQuery({
    queryKey: ['ws-credit', 'requests', reqStatusQuery],
    queryFn: async () => (await api.get(`/wholesalers/credit/requests?status=${reqStatusQuery}`)).data.data,
    enabled: ['credit_requests', 'credit_pending', 'credit_rejected'].includes(mode),
  });

  const { data: ledgerData, isLoading: ledgerLoading } = useQuery({
    queryKey: ['ws-credit', 'ledger', ledgerRetailerId, fromDate, toDate],
    queryFn: async () => {
      const p = new URLSearchParams();
      if (fromDate) p.set('from', fromDate);
      if (toDate) p.set('to', toDate);
      return (await api.get(`/wholesalers/credit/ledger/${ledgerRetailerId || 'all'}?${p.toString()}`)).data.data;
    },
    enabled: mode === 'credit_ledger',
  });

  const { data: salesList = [], isLoading: salesLoading } = useQuery({
    queryKey: ['ws-credit', 'sales'],
    queryFn: async () => (await api.get('/wholesalers/credit/sales')).data.data,
    enabled: mode === 'credit_sales',
  });

  const repayKind = mode === 'credit_partial_repayments' ? 'partial' : 'all';
  const { data: repaymentsList = [], isLoading: repLoading } = useQuery({
    queryKey: ['ws-credit', 'repayments', repayKind],
    queryFn: async () => (await api.get(`/wholesalers/credit/repayments?kind=${repayKind}`)).data.data,
    enabled: ['credit_repayments', 'credit_partial_repayments'].includes(mode),
  });

  const { data: outstandingList = [] } = useQuery({
    queryKey: ['ws-credit', 'outstanding'],
    queryFn: async () => (await api.get('/wholesalers/credit/outstanding')).data.data,
    enabled: mode === 'credit_outstanding',
  });

  const { data: overdueList = [] } = useQuery({
    queryKey: ['ws-credit', 'overdue'],
    queryFn: async () => (await api.get('/wholesalers/credit/overdue')).data.data,
    enabled: mode === 'credit_overdue',
  });

  const { data: upcomingData } = useQuery({
    queryKey: ['ws-credit', 'upcoming'],
    queryFn: async () => (await api.get('/wholesalers/credit/upcoming')).data.data,
    enabled: mode === 'credit_upcoming',
  });

  const { data: adjustmentsList = [] } = useQuery({
    queryKey: ['ws-credit', 'adjustments'],
    queryFn: async () => (await api.get('/wholesalers/credit/adjustments')).data.data,
    enabled: mode === 'credit_adjustments',
  });

  const { data: statementsOverview } = useQuery({
    queryKey: ['ws-credit', 'statements'],
    queryFn: async () => (await api.get('/wholesalers/credit/statements')).data.data,
    enabled: mode === 'credit_statements',
  });

  const activeStmtId = stmtRetailerId || statementsOverview?.accounts?.[0]?._id || '';
  const { data: activeStmtDetail } = useQuery({
    queryKey: ['ws-credit', 'statement-detail', activeStmtId, fromDate, toDate],
    queryFn: async () => {
      const p = new URLSearchParams();
      if (fromDate) p.set('from', fromDate);
      if (toDate) p.set('to', toDate);
      return (await api.get(`/wholesalers/credit/statements/${activeStmtId}?${p.toString()}`)).data.data;
    },
    enabled: mode === 'credit_statements' && !!activeStmtId,
  });

  const { data: reportsData } = useQuery({
    queryKey: ['ws-credit', 'reports'],
    queryFn: async () => (await api.get('/wholesalers/credit/reports')).data.data,
    enabled: mode === 'credit_reports',
  });

  const { data: creditNotifications = [] } = useQuery({
    queryKey: ['ws-credit', 'notifications'],
    queryFn: async () => (await api.get('/wholesalers/credit/notifications')).data.data,
    enabled: mode === 'credit_notifications',
  });

  const { data: profileDetail, isLoading: profileLoading } = useQuery({
    queryKey: ['ws-credit', 'account-profile', profileRetailerId],
    queryFn: async () => (await api.get(`/wholesalers/credit/accounts/${profileRetailerId}`)).data.data,
    enabled: !!profileRetailerId,
  });

  const [policyForm, setPolicyForm] = useState({
    supplierCreditEnabled: true,
    defaultCreditLimitInr: '100000',
    defaultTenureDays: '30',
    defaultDueDateRule: 'net_days' as 'net_days' | 'end_of_month' | 'fixed_cycle',
    maxOutstandingInr: '500000',
    minPurchaseInr: '0',
    maxPerOrderInr: '0',
    eligibilityPolicy: 'all_approved_retailers' as 'all_approved_retailers' | 'gst_verified_only' | 'custom_whitelist',
    requireApproval: true,
    reminderCooldownHours: '24',
    terms: '',
  });

  useEffect(() => {
    if (!settingsData) return;
    const cs = settingsData.creditSettings || {};
    setPolicyForm({
      supplierCreditEnabled: settingsData.supplierCreditEnabled ?? true,
      defaultCreditLimitInr: String(Math.round((cs.defaultCreditLimitPaise ?? 10000000) / 100)),
      defaultTenureDays: String(cs.defaultTenureDays ?? 30),
      defaultDueDateRule: cs.defaultDueDateRule || 'net_days',
      maxOutstandingInr: String(Math.round((cs.maxOutstandingPaise ?? 50000000) / 100)),
      minPurchaseInr: String(Math.round((cs.minPurchaseForCreditPaise ?? 0) / 100)),
      maxPerOrderInr: String(Math.round((cs.maxCreditPerOrderPaise ?? 0) / 100)),
      eligibilityPolicy: cs.creditEligibilityPolicy || 'all_approved_retailers',
      requireApproval: cs.requireApproval ?? true,
      reminderCooldownHours: String(cs.reminderCooldownHours ?? 24),
      terms: cs.terms || '',
    });
  }, [settingsData]);

  const accounts: CreditAccountRow[] = dashData?.accounts || [];
  const kpis = dashData?.kpis;

  const downloadAuthBlob = async (url: string, filename: string) => {
    try {
      const res = await api.get(url, { responseType: 'blob' });
      const objUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = objUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(objUrl);
    } catch {
      notify(L('Download failed', 'डाउनलोड विफल रहा'));
    }
  };

  const approveMutation = useMutation({
    mutationFn: async (v: NonNullable<typeof approveModal>) =>
      (await api.post(`/wholesalers/credit/requests/${v.id}/approve`, {
        approvedLimitPaise: Math.round(Number(v.limitInr || 0) * 100),
        creditPeriodDays: Number(v.periodDays || 30),
        dueDateRule: v.dueDateRule,
        specialConditions: v.conditions || undefined,
      })).data,
    onSuccess: (r) => {
      notify(r.message || L('Credit approved', 'क्रेडिट स्वीकृत'));
      setApproveModal(null);
      invalidateCredit();
    },
    onError: (e: { response?: { data?: { message?: string } } }) => notify(e.response?.data?.message || L('Approval failed', 'स्वीकृति विफल')),
  });

  const rejectMutation = useMutation({
    mutationFn: async (v: NonNullable<typeof rejectModal>) =>
      (await api.post(`/wholesalers/credit/requests/${v.id}/reject`, { reason: v.reason })).data,
    onSuccess: (r) => {
      notify(r.message || L('Credit request rejected', 'क्रेडिट अनुरोध अस्वीकृत'));
      setRejectModal(null);
      invalidateCredit();
    },
    onError: (e: { response?: { data?: { message?: string } } }) => notify(e.response?.data?.message || L('Rejection failed', 'अस्वीकृति विफल')),
  });

  const kpiCards = useMemo(() => {
    if (!kpis) return [];
    return [
      { id: 'issued', label: L('Total Credit Issued', 'कुल जारी क्रेडिट'), val: fmtInr(kpis.totalCreditIssuedPaise), tab: 'credit_approved' as CreditSubmenuMode, tone: 'from-blue-50 to-indigo-50 border-blue-200 text-blue-900' },
      { id: 'out', label: L('Total Outstanding', 'कुल बकाया राशि'), val: fmtInr(kpis.totalOutstandingPaise), tab: 'credit_outstanding' as CreditSubmenuMode, tone: 'from-amber-50 to-orange-50 border-amber-200 text-amber-950' },
      { id: 'cap', label: L('Available Capacity', 'उपलब्ध क्रेडिट क्षमता'), val: fmtInr(kpis.availableCreditCapacityPaise), tab: 'credit_limits' as CreditSubmenuMode, tone: 'from-emerald-50 to-green-50 border-emerald-200 text-emerald-900' },
      { id: 'coll', label: L('Amount Collected', 'कुल वसूली राशि'), val: fmtInr(kpis.amountCollectedPaise), tab: 'credit_repayments' as CreditSubmenuMode, tone: 'from-teal-50 to-emerald-50 border-teal-200 text-teal-900' },
      { id: 'up', label: L('Upcoming Repayments', 'आगामी पुनर्भुगतान'), val: fmtInr(kpis.upcomingRepaymentsPaise), tab: 'credit_upcoming' as CreditSubmenuMode, tone: 'from-sky-50 to-cyan-50 border-sky-200 text-sky-900' },
      { id: 'ov', label: L('Overdue Amount', 'अतिदेय राशि'), val: fmtInr(kpis.overdueAmountPaise), tab: 'credit_overdue' as CreditSubmenuMode, tone: 'from-rose-50 to-red-50 border-rose-200 text-rose-900' },
      { id: 'ret', label: L('Total Credit Retailers', 'कुल क्रेडिट विक्रेता'), val: String(kpis.totalCreditRetailers), tab: 'credit_dashboard' as CreditSubmenuMode, tone: 'from-slate-50 to-gray-100 border-slate-200 text-slate-900' },
      { id: 'act', label: L('Active Credit Accounts', 'सक्रिय क्रेडिट खाते'), val: String(kpis.activeCreditAccounts), tab: 'credit_approved' as CreditSubmenuMode, tone: 'from-blue-50 to-sky-50 border-blue-200 text-blue-900' },
      { id: 'pend', label: L('Pending Requests', 'लंबित अनुरोध'), val: String(kpis.pendingCreditRequests), tab: 'credit_pending' as CreditSubmenuMode, tone: 'from-yellow-50 to-amber-50 border-yellow-200 text-yellow-900' },
      { id: 'app', label: L('Approved Requests', 'स्वीकृत अनुरोध'), val: String(kpis.approvedCreditRequests), tab: 'credit_requests' as CreditSubmenuMode, tone: 'from-green-50 to-emerald-50 border-green-200 text-green-900' },
      { id: 'rej', label: L('Rejected Requests', 'अस्वीकृत अनुरोध'), val: String(kpis.rejectedCreditRequests), tab: 'credit_rejected' as CreditSubmenuMode, tone: 'from-pink-50 to-rose-50 border-pink-200 text-pink-900' },
      { id: 'near', label: L('Near Credit Limit (≥80%)', 'सीमा के करीब (≥80%)'), val: String(kpis.retailersNearCreditLimit), tab: 'credit_limits' as CreditSubmenuMode, tone: 'from-orange-50 to-amber-50 border-orange-200 text-orange-900' },
      { id: 'exc', label: L('Exceeding Credit Limit', 'सीमा से अधिक बकाया'), val: String(kpis.retailersExceedingCreditLimit), tab: 'credit_overdue' as CreditSubmenuMode, tone: 'from-red-50 to-rose-50 border-red-200 text-red-950' },
      { id: 'sales', label: L('Total Credit Sales', 'कुल क्रेडिट बिक्री'), val: fmtInr(kpis.totalCreditSalesPaise), tab: 'credit_sales' as CreditSubmenuMode, tone: 'from-indigo-50 to-violet-50 border-indigo-200 text-indigo-900' },
      { id: 'repaid', label: L('Total Repayments Recd', 'कुल प्राप्त पुनर्भुगतान'), val: fmtInr(kpis.totalRepaymentsReceivedPaise), tab: 'credit_repayments' as CreditSubmenuMode, tone: 'from-cyan-50 to-teal-50 border-cyan-200 text-cyan-900' },
    ];
  }, [kpis, isHindi]);

  const displayedAccounts = useMemo(() => {
    if (mode === 'credit_approved') return accounts.filter((a) => a.status === 'active');
    return accounts;
  }, [accounts, mode]);

  return (
    <div className="space-y-5">
      {/* 18-Submenu Header Bar */}
      <div className="bg-white/90 backdrop-blur rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {SUBMENU_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => onNavigateTab?.(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                mode === t.id
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {L(t.en, t.hi)}
            </button>
          ))}
        </div>
      </div>

      {/* 15 Live Credit Dashboard KPIs */}
      {kpiCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {kpiCards.map((c) => (
            <button
              key={c.id}
              onClick={() => onNavigateTab?.(c.tab)}
              className={`text-left p-3.5 rounded-2xl border bg-gradient-to-br ${c.tone} hover:shadow-md transition-all`}
            >
              <div className="text-[11px] font-semibold opacity-80 truncate">{c.label}</div>
              <div className="text-lg font-extrabold mt-1 tracking-tight">{c.val}</div>
            </button>
          ))}
        </div>
      )}

      {/* SUBMENU: DASHBOARD / APPROVED / LIMITS */}
      {['credit_dashboard', 'credit_approved', 'credit_limits'].includes(mode) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-blue-600" />
                  {mode === 'credit_limits'
                    ? L('Retailer-Wise Credit Limits & Controls', 'खुदरा-वार क्रेडिट सीमाएँ व नियंत्रण')
                    : mode === 'credit_approved'
                      ? L('Approved Credit Accounts', 'स्वीकृत क्रेडिट खाते')
                      : L('Retailer Credit / Udhaar Directory', 'खुदरा क्रेडिट / उधार निर्देशिका')}
                </h2>
                <p className="text-xs text-slate-500">
                  {L('Reconciled per-retailer ledgers, atomic limits, overdue tracking & instant profile inspection.', 'प्रत्येक खुदरा विक्रेता का पृथक बहीखाता, सीमा प्रबंधन और अतिदेय निगरानी।')}
                </p>
              </div>
              <div className="flex gap-2">
                <button onClick={() => refetchDash()} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-bold text-slate-700">
                  <RefreshCw className="w-3.5 h-3.5" /> {L('Refresh', 'रीफ़्रेश')}
                </button>
                <button onClick={() => downloadAuthBlob('/wholesalers/credit/dashboard?export=csv', 'credit-accounts.csv')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button onClick={() => downloadAuthBlob('/wholesalers/credit/dashboard?export=xlsx', 'credit-accounts.xlsx')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800">
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={L('Search business, retailer name or mobile...', 'व्यवसाय, खुदरा विक्रेता या मोबाइल खोजें...')}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white">
                <option value="all">{L('All Account Status', 'सभी खाता स्थिति')}</option>
                <option value="active">{L('Active', 'सक्रिय')}</option>
                <option value="pending">{L('Pending', 'लंबित')}</option>
                <option value="blocked">{L('Disabled / Blocked', 'निष्क्रिय / ब्लॉक')}</option>
                <option value="rejected">{L('Rejected', 'अस्वीकृत')}</option>
              </select>
              <select value={dueStatusFilter} onChange={(e) => setDueStatusFilter(e.target.value)} className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white">
                <option value="all">{L('All Due States', 'सभी देय स्थिति')}</option>
                <option value="upcoming">{L('Upcoming Dues', 'आगामी देय')}</option>
                <option value="overdue">{L('Overdue Only', 'केवल अतिदेय')}</option>
              </select>
              <select value={buyerFilter} onChange={(e) => setBuyerFilter(e.target.value)} className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white">
                <option value="">{L('All Retailers', 'सभी खुदरा विक्रेता')}</option>
                {(dashData?.retailersMeta || []).map((r: { buyerId: string; businessName: string }) => (
                  <option key={r.buyerId} value={r.buyerId}>{r.businessName}</option>
                ))}
              </select>
              <div className="flex gap-1.5">
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border border-slate-200" />
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border border-slate-200" />
              </div>
            </div>
          </div>

          {dashLoading ? (
            <div className="p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : displayedAccounts.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No credit accounts match the selected filters.', 'चयनित फ़िल्टर के लिए कोई क्रेडिट खाता नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Retailer & Business', 'खुदरा विक्रेता व व्यवसाय')}</th>
                    <th className="px-4 py-3">{L('Credit Limit', 'क्रेडिट सीमा')}</th>
                    <th className="px-4 py-3">{L('Outstanding', 'बकाया')}</th>
                    <th className="px-4 py-3">{L('Available', 'उपलब्ध')}</th>
                    <th className="px-4 py-3">{L('Due Date & Tenure', 'देय तिथि व अवधि')}</th>
                    <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {displayedAccounts.map((a) => (
                    <tr key={a._id} className="hover:bg-blue-50/30">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{a.businessName}</div>
                        <div className="text-[11px] text-slate-500">{a.retailerName} · {a.mobile}</div>
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-800">{fmtInr(a.creditLimitPaise)}</td>
                      <td className="px-4 py-3 font-extrabold text-amber-700">{fmtInr(a.outstandingPaise)}</td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-emerald-700">{fmtInr(a.availableCreditPaise)}</div>
                        <div className="text-[10px] text-slate-400">{a.utilizationPct}% {L('used', 'उपयोग')}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{a.nextDueDate ? new Date(a.nextDueDate).toLocaleDateString('en-IN') : '—'}</div>
                        <div className="text-[11px] text-slate-500">{a.durationDays}d · {a.dueDateRule || 'net_days'}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase border ${a.status === 'active' ? (a.isOverdue ? 'bg-rose-100 text-rose-800 border-rose-200' : 'bg-emerald-100 text-emerald-800 border-emerald-200') : 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {a.isOverdue ? L('OVERDUE', 'अतिदेय') : a.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={async () => {
                              await api.patch(`/wholesalers/credit/accounts/${a._id}/settings`, {
                                enabled: a.status !== 'active',
                                reason: a.status === 'active' ? 'Temporarily paused by wholesaler' : 'Re-enabled by wholesaler',
                              });
                              invalidateCredit();
                              notify(L('Account status updated', 'खाता स्थिति अपडेट हुई'));
                            }}
                            className={`px-2.5 py-1.5 rounded-lg font-bold text-white ${a.status === 'active' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-emerald-600 hover:bg-emerald-700'}`}
                          >
                            {a.status === 'active' ? L('Disable', 'बंद करें') : L('Enable', 'चालू करें')}
                          </button>
                          <button
                            onClick={() => setProfileRetailerId(a._id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                          >
                            <Eye className="w-3.5 h-3.5" /> {L('Profile', 'प्रोफ़ाइल')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: CREDIT SETTINGS */}
      {mode === 'credit_settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Settings className="w-4 h-4 text-blue-600" />
                {L('General Credit Facility Policy', 'सामान्य क्रेडिट सुविधा नीति')}
              </h2>
              <label className="flex items-center gap-2 font-bold text-sm">
                <input
                  type="checkbox"
                  checked={policyForm.supplierCreditEnabled}
                  onChange={(e) => setPolicyForm({ ...policyForm, supplierCreditEnabled: e.target.checked })}
                />
                {policyForm.supplierCreditEnabled ? L('Credit Facility Enabled', 'क्रेडिट सुविधा सक्रिय') : L('Credit Facility Disabled', 'क्रेडिट सुविधा निष्क्रिय')}
              </label>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Default Credit Limit (₹)', 'डिफ़ॉल्ट क्रेडिट सीमा (₹)')}</label>
                <input type="number" value={policyForm.defaultCreditLimitInr} onChange={(e) => setPolicyForm({ ...policyForm, defaultCreditLimitInr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Default Tenure (Days)', 'डिफ़ॉल्ट अवधि (दिन)')}</label>
                <input type="number" value={policyForm.defaultTenureDays} onChange={(e) => setPolicyForm({ ...policyForm, defaultTenureDays: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Due Date Rule', 'देय तिथि नियम')}</label>
                <select value={policyForm.defaultDueDateRule} onChange={(e) => setPolicyForm({ ...policyForm, defaultDueDateRule: e.target.value as typeof policyForm.defaultDueDateRule })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                  <option value="net_days">{L('Net Credit Days', 'निश्चित दिन')}</option>
                  <option value="end_of_month">{L('End of Month', 'माह का अंत')}</option>
                  <option value="fixed_cycle">{L('Fixed Cycle (15th/30th)', 'निश्चित चक्र')}</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Max Outstanding Cap (₹)', 'अधिकतम बकाया सीमा (₹)')}</label>
                <input type="number" value={policyForm.maxOutstandingInr} onChange={(e) => setPolicyForm({ ...policyForm, maxOutstandingInr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Min Order for Credit (₹)', 'न्यूनतम खरीद राशि (₹)')}</label>
                <input type="number" value={policyForm.minPurchaseInr} onChange={(e) => setPolicyForm({ ...policyForm, minPurchaseInr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Max Credit per Order (₹)', 'प्रति ऑर्डर अधिकतम क्रेडिट (₹)')}</label>
                <input type="number" value={policyForm.maxPerOrderInr} onChange={(e) => setPolicyForm({ ...policyForm, maxPerOrderInr: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Credit Eligibility', 'क्रेडिट पात्रता')}</label>
                <select value={policyForm.eligibilityPolicy} onChange={(e) => setPolicyForm({ ...policyForm, eligibilityPolicy: e.target.value as typeof policyForm.eligibilityPolicy })} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                  <option value="all_approved_retailers">{L('All Approved Retailers', 'सभी स्वीकृत खुदरा विक्रेता')}</option>
                  <option value="gst_verified_only">{L('GST Verified Only', 'केवल GST सत्यापित')}</option>
                  <option value="custom_whitelist">{L('Custom Approval List', 'कस्टम अनुमोदन')}</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Reminder Cooldown (Hours)', 'रिमाइंडर अंतराल (घंटे)')}</label>
                <input type="number" value={policyForm.reminderCooldownHours} onChange={(e) => setPolicyForm({ ...policyForm, reminderCooldownHours: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
              </div>
              <div className="flex items-end pb-2">
                <label className="flex items-center gap-2 font-bold">
                  <input type="checkbox" checked={policyForm.requireApproval} onChange={(e) => setPolicyForm({ ...policyForm, requireApproval: e.target.checked })} />
                  {L('Require Approval', 'अनुमोदन आवश्यक')}
                </label>
              </div>
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{L('Credit Terms & Conditions', 'क्रेडिट नियम व शर्तें')}</label>
              <textarea rows={3} value={policyForm.terms} onChange={(e) => setPolicyForm({ ...policyForm, terms: e.target.value })} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
            </div>
            <button
              onClick={async () => {
                await api.patch('/wholesalers/credit/settings', {
                  supplierCreditEnabled: policyForm.supplierCreditEnabled,
                  defaultCreditLimitPaise: Math.round(Number(policyForm.defaultCreditLimitInr || 0) * 100),
                  defaultTenureDays: Number(policyForm.defaultTenureDays || 30),
                  defaultDueDateRule: policyForm.defaultDueDateRule,
                  maxOutstandingPaise: Math.round(Number(policyForm.maxOutstandingInr || 0) * 100),
                  minPurchaseForCreditPaise: Math.round(Number(policyForm.minPurchaseInr || 0) * 100),
                  maxCreditPerOrderPaise: Math.round(Number(policyForm.maxPerOrderInr || 0) * 100),
                  creditEligibilityPolicy: policyForm.eligibilityPolicy,
                  requireApproval: policyForm.requireApproval,
                  reminderCooldownHours: Number(policyForm.reminderCooldownHours || 24),
                  terms: policyForm.terms,
                });
                refetchSettings();
                invalidateCredit();
                notify(L('Credit policy updated cleanly', 'क्रेडिट नीति सफलतापूर्वक सहेजी गई'));
              }}
              className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold"
            >
              {L('Save Credit Policy', 'क्रेडिट नीति सहेजें')}
            </button>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
            <h3 className="font-extrabold text-slate-900 text-sm">{L('Policy Audit Trail', 'नीति ऑडिट लॉग')}</h3>
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {(settingsData?.auditLogs || []).map((log: { _id: string; action: string; summary: string; actorName: string; createdAt: string }) => (
                <div key={log._id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-100">
                  <div className="font-bold text-slate-800">{log.action}</div>
                  <div className="text-slate-600 mt-0.5">{log.summary}</div>
                  <div className="text-[10px] text-slate-400 mt-0.5">{log.actorName} · {fmtDate(log.createdAt)}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* SUBMENU: CREDIT REQUESTS / PENDING / REJECTED */}
      {['credit_requests', 'credit_pending', 'credit_rejected'].includes(mode) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              {mode === 'credit_pending'
                ? L('Pending Credit Requests', 'लंबित क्रेडिट अनुरोध')
                : mode === 'credit_rejected'
                  ? L('Rejected Credit Requests', 'अस्वीकृत क्रेडिट अनुरोध')
                  : L('All Retailer Credit Requests', 'सभी खुदरा क्रेडिट अनुरोध')}
            </h2>
          </div>
          {reqLoading ? (
            <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : requestsList.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No credit requests found.', 'कोई क्रेडिट अनुरोध नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Request ID & Date', 'अनुरोध ID व दिनांक')}</th>
                    <th className="px-4 py-3">{L('Retailer Business', 'खुदरा विक्रेता व्यवसाय')}</th>
                    <th className="px-4 py-3">{L('Requested Limit / Period', 'अनुरोधित सीमा / अवधि')}</th>
                    <th className="px-4 py-3">{L('Existing Out. & History', 'वर्तमान बकाया व इतिहास')}</th>
                    <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {requestsList.map((r: { _id: string; accountId?: string; requestNumber: string; businessName: string; retailerName: string; mobile: string; requestedLimitPaise: number; requestedTenureDays: number; existingOutstandingPaise: number; purchaseCount: number; totalPurchaseVolumePaise: number; businessReason: string; status: string; createdAt: string }) => (
                    <tr key={r._id} className="hover:bg-slate-50">
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{r.requestNumber}</div>
                        <div className="text-[11px] text-slate-500">{fmtDate(r.createdAt)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{r.businessName}</div>
                        <div className="text-[11px] text-slate-500">{r.retailerName} · {r.mobile}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-blue-700">{fmtInr(r.requestedLimitPaise)}</div>
                        <div className="text-[11px] text-slate-500">{r.requestedTenureDays || 30}d · {r.businessReason}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{L('Out', 'बकाया')}: <b>{fmtInr(r.existingOutstandingPaise)}</b></div>
                        <div className="text-[11px] text-slate-500">{r.purchaseCount} {L('orders', 'ऑर्डर')} ({fmtInr(r.totalPurchaseVolumePaise)})</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase bg-amber-50 text-amber-800 border border-amber-200">{r.status}</span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {['submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(r.status) && (
                            <>
                              <button
                                onClick={() =>
                                  setApproveModal({
                                    id: r._id,
                                    businessName: r.businessName,
                                    limitInr: String(Math.round((r.requestedLimitPaise || 10000000) / 100)),
                                    periodDays: String(r.requestedTenureDays || 30),
                                    dueDateRule: 'net_days',
                                    conditions: '',
                                  })
                                }
                                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white font-bold"
                              >
                                {L('Approve', 'स्वीकार')}
                              </button>
                              <button
                                onClick={async () => {
                                  const note = window.prompt(L('Specify additional information or document required:', 'अतिरिक्त जानकारी या दस्तावेज़ लिखें:'));
                                  if (!note || note.trim().length < 4) return;
                                  try {
                                    await api.post(`/wholesalers/credit/requests/${r._id}/request-info`, { note: note.trim() });
                                    invalidateCredit();
                                    notify(L('Additional information requested from retailer', 'अतिरिक्त जानकारी अनुरोध भेजा गया'));
                                  } catch (e: any) {
                                    notify(e?.response?.data?.message || L('Request failed', 'अनुरोध विफल'));
                                  }
                                }}
                                className="px-2.5 py-1.5 rounded-lg bg-amber-500 text-white font-bold"
                              >
                                {L('Ask Info', 'जानकारी मांगें')}
                              </button>
                              <button
                                onClick={() => setRejectModal({ id: r._id, businessName: r.businessName, reason: '' })}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white font-bold"
                              >
                                {L('Reject', 'अस्वीकार')}
                              </button>
                            </>
                          )}
                          {r.accountId && (
                            <button onClick={() => setProfileRetailerId(r.accountId!)} className="px-2.5 py-1.5 rounded-lg bg-slate-100 font-bold text-slate-700">
                              {L('History', 'इतिहास')}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: IMMUTABLE CREDIT LEDGER */}
      {mode === 'credit_ledger' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-blue-600" />
                {L('Immutable Retailer Credit Ledger', 'अपरिवर्तनीय खुदरा क्रेडिट बहीखाता')}
              </h2>
              {ledgerData?.summary && (
                <p className="text-xs text-slate-600 mt-0.5">
                  {L('Sales', 'बिक्री')}: <b>{fmtInr(ledgerData.summary.salesPaise)}</b> · {L('Repayments', 'पुनर्भुगतान')}: <b>{fmtInr(ledgerData.summary.repaymentsPaise)}</b> · {L('Reconciled Balance', 'समन्वित बकाया')}: <b className="text-amber-700">{fmtInr(ledgerData.summary.reconciledBalancePaise)}</b>
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <select value={ledgerRetailerId} onChange={(e) => setLedgerRetailerId(e.target.value)} className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white">
                <option value="all">{L('All Retailers', 'सभी खुदरा विक्रेता')}</option>
                {accounts.map((a) => (
                  <option key={a._id} value={a._id}>{a.businessName}</option>
                ))}
              </select>
              <button onClick={() => downloadAuthBlob(`/wholesalers/credit/ledger/${ledgerRetailerId || 'all'}?export=csv`, 'credit-ledger.csv')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800">
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button onClick={() => downloadAuthBlob(`/wholesalers/credit/ledger/${ledgerRetailerId || 'all'}?export=xlsx`, 'credit-ledger.xlsx')} className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800">
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
              </button>
            </div>
          </div>
          {ledgerLoading ? (
            <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Txn ID & Date', 'लेनदेन ID व दिनांक')}</th>
                    <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                    <th className="px-4 py-3">{L('Type', 'प्रकार')}</th>
                    <th className="px-4 py-3">{L('Debit / Credit', 'डेबिट / क्रेडिट')}</th>
                    <th className="px-4 py-3">{L('Before -> After Balance', 'पूर्व -> शेष बकाया')}</th>
                    <th className="px-4 py-3">{L('Ref & Remarks', 'संदर्भ व टिप्पणी')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(ledgerData?.transactions || []).map((t: { _id: string; transactionRef: string; createdAt: string; buyerId?: { fullName?: string; mobile?: string }; type: string; entrySide?: string; amountPaise: number; balanceBeforePaise: number; balanceAfterPaise: number; paymentMethod?: string; paymentReference?: string; notes?: string }) => {
                    const isDr = ['credit_sale', 'debit_adjustment'].includes(t.type) || t.entrySide === 'debit';
                    return (
                      <tr key={t._id} className="hover:bg-slate-50">
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{t.transactionRef}</div>
                          <div className="text-[11px] text-slate-500">{fmtDate(t.createdAt)}</div>
                        </td>
                        <td className="px-4 py-3">{t.buyerId?.fullName || 'Retailer'}</td>
                        <td className="px-4 py-3 uppercase font-semibold">{t.type.replace(/_/g, ' ')}</td>
                        <td className={`px-4 py-3 font-extrabold ${isDr ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {isDr ? <ArrowUpRight className="w-3.5 h-3.5 inline mr-1" /> : <ArrowDownLeft className="w-3.5 h-3.5 inline mr-1" />}
                          {isDr ? '+' : '-'}{fmtInr(t.amountPaise)}
                        </td>
                        <td className="px-4 py-3">{fmtInr(t.balanceBeforePaise)} → <b>{fmtInr(t.balanceAfterPaise)}</b></td>
                        <td className="px-4 py-3 text-slate-600">{t.paymentReference || '-'} · {t.notes}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: CREDIT SALES */}
      {mode === 'credit_sales' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <IndianRupee className="w-4 h-4 text-indigo-600" />
              {L('B2B Order Credit Sales', 'B2B ऑर्डर क्रेडिट बिक्री')}
            </h2>
          </div>
          {salesLoading ? (
            <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Txn Ref', 'लेनदेन संदर्भ')}</th>
                    <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                    <th className="px-4 py-3">{L('Order & Invoice', 'ऑर्डर व चालान')}</th>
                    <th className="px-4 py-3">{L('Amount', 'राशि')}</th>
                    <th className="px-4 py-3">{L('Due Date', 'देय तिथि')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {salesList.map((s: { _id: string; transactionRef: string; businessName: string; mobile: string; orderId?: { orderNumber?: string; invoiceNumber?: string }; invoiceNumber?: string; amountPaise: number; dueDate?: string; createdAt: string }) => (
                    <tr key={s._id} className="hover:bg-slate-50">
                      <td className="px-4 py-3 font-bold">{s.transactionRef}<div className="text-[11px] text-slate-500">{fmtDate(s.createdAt)}</div></td>
                      <td className="px-4 py-3"><b>{s.businessName}</b> · {s.mobile}</td>
                      <td className="px-4 py-3">{s.orderId?.orderNumber || '—'} · INV {s.orderId?.invoiceNumber || s.invoiceNumber || '—'}</td>
                      <td className="px-4 py-3 font-extrabold text-indigo-700">{fmtInr(s.amountPaise)}</td>
                      <td className="px-4 py-3">{s.dueDate ? new Date(s.dueDate).toLocaleDateString('en-IN') : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: REPAYMENTS & PARTIAL REPAYMENTS */}
      {['credit_repayments', 'credit_partial_repayments'].includes(mode) && (
        <div className="space-y-4">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-emerald-600" />
              {L('Record & Verify Retailer Repayment (Partial or Full)', 'खुदरा पुनर्भुगतान दर्ज व सत्यापित करें')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <select value={repayForm.accountId} onChange={(e) => setRepayForm({ ...repayForm, accountId: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="">{L('Select Credit Account', 'क्रेडिट खाता चुनें')}</option>
                {accounts.filter((a) => a.outstandingPaise > 0).map((a) => (
                  <option key={a._id} value={a._id}>{a.businessName} ({fmtInr(a.outstandingPaise)} due)</option>
                ))}
              </select>
              <input value={repayForm.amountInr} onChange={(e) => setRepayForm({ ...repayForm, amountInr: e.target.value })} type="number" placeholder={L('Amount Paid (INR)', 'भुगतान राशि (₹)')} className="px-3 py-2 rounded-xl border border-slate-200" />
              <select value={repayForm.method} onChange={(e) => setRepayForm({ ...repayForm, method: e.target.value as typeof repayForm.method })} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="upi">UPI</option>
                <option value="bank_transfer">Bank Transfer</option>
                <option value="cash">Cash</option>
                <option value="cheque">Cheque</option>
                <option value="online">Online</option>
              </select>
              <input value={repayForm.ref} onChange={(e) => setRepayForm({ ...repayForm, ref: e.target.value })} placeholder={L('UTR / Cheque / Ref No', 'UTR / संदर्भ नं')} className="px-3 py-2 rounded-xl border border-slate-200" />
              <button
                onClick={async () => {
                  try {
                    await api.post('/wholesalers/credit/repayments', {
                      accountId: repayForm.accountId,
                      amountPaidPaise: Math.round(Number(repayForm.amountInr || 0) * 100),
                      paymentMethod: repayForm.method,
                      paymentReference: repayForm.ref || `RPY${Date.now()}`,
                      notes: repayForm.notes || undefined,
                    });
                    setRepayForm({ accountId: '', amountInr: '', method: 'upi', ref: '', notes: '' });
                    invalidateCredit();
                    notify(L('Verified repayment recorded in ledger', 'सत्यापित पुनर्भुगतान बहीखाते में दर्ज हुआ'));
                  } catch (e: unknown) {
                    const err = e as { response?: { data?: { message?: string } } };
                    notify(err.response?.data?.message || L('Repayment failed', 'भुगतान विफल'));
                  }
                }}
                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
              >
                {L('Record Payment', 'भुगतान दर्ज करें')}
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
            {repLoading ? (
              <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="px-4 py-3">{L('Repayment ID', 'पुनर्भुगतान ID')}</th>
                      <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                      <th className="px-4 py-3">{L('Paid / Remaining', 'भुगतान / शेष')}</th>
                      <th className="px-4 py-3">{L('Method & Ref', 'माध्यम व संदर्भ')}</th>
                      <th className="px-4 py-3">{L('Verification', 'सत्यापन')}</th>
                      <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {repaymentsList.map((r: { _id: string; repaymentNumber: string; businessName: string; amountPaidPaise: number; remainingOutstandingPaise: number; repaymentKind: string; paymentMethod: string; paymentReference: string; verificationStatus: string; createdAt: string }) => (
                      <tr key={r._id} className="hover:bg-slate-50">
                        <td className="px-4 py-3 font-bold">{r.repaymentNumber}<div className="text-[11px] text-slate-500">{fmtDate(r.createdAt)}</div></td>
                        <td className="px-4 py-3">{r.businessName}</td>
                        <td className="px-4 py-3">
                          <b className="text-emerald-700">{fmtInr(r.amountPaidPaise)}</b> ({r.repaymentKind})
                          <div className="text-[11px] text-slate-500">{L('Rem', 'शेष')}: {fmtInr(r.remainingOutstandingPaise)}</div>
                        </td>
                        <td className="px-4 py-3 uppercase">{r.paymentMethod} · {r.paymentReference}</td>
                        <td className="px-4 py-3">
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold uppercase bg-blue-50 text-blue-800 border border-blue-200">{r.verificationStatus}</span>
                        </td>
                        <td className="px-4 py-3 text-right">
                          {r.verificationStatus === 'pending_verification' && (
                            <div className="inline-flex gap-1.5">
                              <button
                                onClick={async () => {
                                  await api.post(`/wholesalers/credit/repayments/${r._id}/verify`, { decision: 'verify' });
                                  invalidateCredit();
                                  notify(L('Repayment verified & applied', 'पुनर्भुगतान सत्यापित'));
                                }}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                              >
                                {L('Verify', 'सत्यापित करें')}
                              </button>
                              <button
                                onClick={async () => {
                                  await api.post(`/wholesalers/credit/repayments/${r._id}/verify`, { decision: 'reject', rejectionReason: 'Payment reference not matched in bank statement' });
                                  invalidateCredit();
                                  notify(L('Repayment rejected', 'पुनर्भुगतान अस्वीकृत'));
                                }}
                                className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
                              >
                                {L('Reject', 'अस्वीकार')}
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUBMENU: OUTSTANDING */}
      {mode === 'credit_outstanding' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-slate-900">{L('Reconciled Outstanding Balances', 'समन्वित बकाया राशि सूची')}</h2>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                  <th className="px-4 py-3">{L('Ledger Issued / Repaid', 'जारी / पुनर्भुगतान')}</th>
                  <th className="px-4 py-3">{L('Current Outstanding', 'वर्तमान बकाया')}</th>
                  <th className="px-4 py-3">{L('Due Date', 'देय तिथि')}</th>
                  <th className="px-4 py-3">{L('Available Credit', 'उपलब्ध क्रेडिट')}</th>
                  <th className="px-4 py-3 text-right">{L('Profile', 'प्रोफ़ाइल')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {outstandingList.map((o: CreditAccountRow & { totalIssuedLedgerPaise: number; totalRepaidLedgerPaise: number }) => (
                  <tr key={o._id} className="hover:bg-slate-50">
                    <td className="px-4 py-3 font-bold">{o.businessName} <div className="text-[11px] font-normal text-slate-500">{o.mobile}</div></td>
                    <td className="px-4 py-3">{fmtInr(o.totalIssuedLedgerPaise)} / {fmtInr(o.totalRepaidLedgerPaise)}</td>
                    <td className="px-4 py-3 font-extrabold text-amber-700">{fmtInr(o.outstandingPaise)}</td>
                    <td className="px-4 py-3">{o.nextDueDate ? new Date(o.nextDueDate).toLocaleDateString('en-IN') : '—'}</td>
                    <td className="px-4 py-3 text-emerald-700 font-bold">{fmtInr(o.availableCreditPaise)}</td>
                    <td className="px-4 py-3 text-right"><button onClick={() => setProfileRetailerId(o._id)} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold">{L('View', 'देखें')}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBMENU: OVERDUE ACCOUNTS */}
      {mode === 'credit_overdue' && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100">
            <h2 className="text-base font-extrabold text-rose-800 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4" />
              {L('Overdue Accounts & Reminder Controls', 'अतिदेय खाते व रिमाइंडर नियंत्रण')}
            </h2>
          </div>
          {overdueList.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No overdue accounts found.', 'कोई अतिदेय खाता नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-rose-50/70 text-rose-900 font-bold border-b border-rose-200">
                  <tr>
                    <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                    <th className="px-4 py-3">{L('Last Order / Invoice', 'अंतिम ऑर्डर / चालान')}</th>
                    <th className="px-4 py-3">{L('Overdue Amount', 'अतिदेय राशि')}</th>
                    <th className="px-4 py-3">{L('Days Overdue', 'अतिदेय दिन')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overdueList.map((o: CreditAccountRow & { lastOrderNumber: string; lastInvoiceNumber: string }) => (
                    <tr key={o._id}>
                      <td className="px-4 py-3 font-bold">{o.businessName} · {o.mobile}</td>
                      <td className="px-4 py-3">{o.lastOrderNumber} / {o.lastInvoiceNumber}</td>
                      <td className="px-4 py-3 font-extrabold text-rose-700">{fmtInr(o.outstandingPaise)}</td>
                      <td className="px-4 py-3 font-bold text-rose-600">{o.daysOverdue} {L('days', 'दिन')}</td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          <button
                            onClick={async () => {
                              try {
                                await api.post(`/wholesalers/credit/overdue/${o._id}/remind`, { channel: 'in_app' });
                                invalidateCredit();
                                notify(L('Payment reminder sent', 'भुगतान रिमाइंडर भेजा गया'));
                              } catch (e: unknown) {
                                const err = e as { response?: { data?: { message?: string } } };
                                notify(err.response?.data?.message || L('Reminder rate limited', 'रिमाइंडर अंतराल सक्रिय'));
                              }
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold"
                          >
                            <Send className="w-3 h-3" /> {L('Remind', 'रिमाइंडर')}
                          </button>
                          <button
                            onClick={async () => {
                              await api.post(`/wholesalers/credit/overdue/${o._id}/follow-up`, {
                                followUpNote: 'Credit paused pending overdue settlement',
                                disableNewCredit: true,
                              });
                              invalidateCredit();
                              notify(L('Follow-up logged & new credit restricted', 'फ़ॉलो-अप दर्ज व नया क्रेडिट प्रतिबंधित'));
                            }}
                            className="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold"
                          >
                            {L('Pause New Credit', 'क्रेडिट रोकें')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: UPCOMING REPAYMENTS */}
      {mode === 'credit_upcoming' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h3 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-sky-600" /> {L('Upcoming Repayment Schedule', 'आगामी पुनर्भुगतान अनुसूची')}
            </h3>
            {(upcomingData?.upcoming || []).length === 0 ? (
              <div className="text-slate-500">{L('No upcoming dues.', 'कोई आगामी देय नहीं।')}</div>
            ) : (
              upcomingData.upcoming.map((u: CreditAccountRow) => (
                <div key={u._id} className="p-3 rounded-xl bg-sky-50/70 border border-sky-200 flex justify-between items-center">
                  <div>
                    <div className="font-bold text-slate-900">{u.businessName}</div>
                    <div className="text-slate-500">{L('Due', 'देय')}: {u.nextDueDate ? new Date(u.nextDueDate).toLocaleDateString('en-IN') : '—'} ({u.daysToDue ?? '—'}d)</div>
                  </div>
                  <div className="font-extrabold text-sky-800">{fmtInr(u.outstandingPaise)}</div>
                </div>
              ))
            )}
          </div>
          <div className="bg-white rounded-2xl border border-rose-200 p-4 space-y-2.5">
            <h3 className="font-extrabold text-rose-800 text-sm flex items-center gap-1.5">
              <Clock3 className="w-4 h-4" /> {L('Already Overdue Obligations', 'अतिदेय दायित्व')}
            </h3>
            {(upcomingData?.overdue || []).length === 0 ? (
              <div className="text-slate-500">{L('Zero overdue obligations.', 'कोई अतिदेय दायित्व नहीं।')}</div>
            ) : (
              upcomingData.overdue.map((u: CreditAccountRow) => (
                <div key={u._id} className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex justify-between items-center">
                  <div>
                    <div className="font-bold text-slate-900">{u.businessName}</div>
                    <div className="text-rose-700 font-semibold">{u.daysOverdue} {L('days overdue', 'दिन अतिदेय')}</div>
                  </div>
                  <div className="font-extrabold text-rose-800">{fmtInr(u.outstandingPaise)}</div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* SUBMENU: CREDIT ADJUSTMENTS */}
      {mode === 'credit_adjustments' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-violet-600" />
              {L('Create Auditable Credit / Debit Adjustment', 'ऑडिट योग्य क्रेडिट / डेबिट समायोजन जोड़ें')}
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
              <select value={adjForm.accountId} onChange={(e) => setAdjForm({ ...adjForm, accountId: e.target.value })} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="">{L('Select Account', 'खाता चुनें')}</option>
                {accounts.map((a) => <option key={a._id} value={a._id}>{a.businessName}</option>)}
              </select>
              <select value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value as typeof adjForm.adjustmentType })} className="px-3 py-2 rounded-xl border border-slate-200 bg-white">
                <option value="credit_note">credit_note</option>
                <option value="discount_adjustment">discount_adjustment</option>
                <option value="refund_adjustment">refund_adjustment</option>
                <option value="settlement_adjustment">settlement_adjustment</option>
                <option value="repayment_correction">repayment_correction</option>
                <option value="debit_adjustment">debit_adjustment</option>
              </select>
              <input type="number" value={adjForm.amountInr} onChange={(e) => setAdjForm({ ...adjForm, amountInr: e.target.value })} placeholder={L('Amount (INR)', 'राशि (₹)')} className="px-3 py-2 rounded-xl border border-slate-200" />
              <input value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder={L('Mandatory audit reason...', 'अनिवार्य कारण...')} className="px-3 py-2 rounded-xl border border-slate-200" />
              <button
                onClick={async () => {
                  try {
                    await api.post('/wholesalers/credit/adjustments', {
                      accountId: adjForm.accountId,
                      adjustmentType: adjForm.adjustmentType,
                      amountPaise: Math.round(Number(adjForm.amountInr || 0) * 100),
                      originalTransactionRef: adjForm.originalRef || undefined,
                      reason: adjForm.reason,
                      approveImmediately: adjForm.approveImmediately,
                    });
                    setAdjForm({ accountId: '', adjustmentType: 'credit_note', amountInr: '', originalRef: '', reason: '', approveImmediately: true });
                    invalidateCredit();
                    notify(L('Adjustment saved to ledger', 'समायोजन बहीखाते में सहेजा गया'));
                  } catch (e: unknown) {
                    const err = e as { response?: { data?: { message?: string } } };
                    notify(err.response?.data?.message || L('Adjustment failed', 'समायोजन विफल'));
                  }
                }}
                className="px-4 py-2 rounded-xl bg-violet-600 text-white font-bold"
              >
                {L('Post Adjustment', 'समायोजन दर्ज करें')}
              </button>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 overflow-x-auto">
            <table className="w-full text-left">
              <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                <tr>
                  <th className="px-4 py-3">{L('Adj Ref', 'समायोजन ID')}</th>
                  <th className="px-4 py-3">{L('Party & Type', 'पार्टी व प्रकार')}</th>
                  <th className="px-4 py-3">{L('Amount', 'राशि')}</th>
                  <th className="px-4 py-3">{L('Reason', 'कारण')}</th>
                  <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {adjustmentsList.map((ad: { _id: string; adjustmentRef: string; partyLabel: string; adjustmentType: string; amountPaise: number; reason: string; approvalStatus: string }) => (
                  <tr key={ad._id}>
                    <td className="px-4 py-3 font-bold">{ad.adjustmentRef}</td>
                    <td className="px-4 py-3">{ad.partyLabel} · <span className="uppercase">{ad.adjustmentType}</span></td>
                    <td className="px-4 py-3 font-bold">{fmtInr(ad.amountPaise)}</td>
                    <td className="px-4 py-3 text-slate-600">{ad.reason}</td>
                    <td className="px-4 py-3 uppercase font-bold">{ad.approvalStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBMENU: CREDIT STATEMENTS */}
      {mode === 'credit_statements' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <FileText className="w-4 h-4 text-blue-600" />
              {L('Retailer-Wise Reconciled Credit Statements', 'खुदरा-वार समन्वित क्रेडिट स्टेटमेंट')}
            </h2>
            <div className="flex flex-wrap gap-2">
              <select value={activeStmtId} onChange={(e) => setStmtRetailerId(e.target.value)} className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white">
                {(statementsOverview?.accounts || []).map((a: CreditAccountRow) => (
                  <option key={a._id} value={a._id}>{a.businessName}</option>
                ))}
              </select>
              {activeStmtId && (
                <>
                  <button onClick={() => downloadAuthBlob(`/wholesalers/credit/statements/${activeStmtId}?download=pdf`, `credit-statement-${activeStmtId}.pdf`)} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">PDF</button>
                  <button onClick={() => downloadAuthBlob(`/wholesalers/credit/statements/${activeStmtId}?download=csv`, `credit-statement-${activeStmtId}.csv`)} className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold">CSV</button>
                  <button onClick={() => downloadAuthBlob(`/wholesalers/credit/statements/${activeStmtId}?download=xlsx`, `credit-statement-${activeStmtId}.xlsx`)} className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-bold">Excel</button>
                </>
              )}
            </div>
          </div>
          {activeStmtDetail && (
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border"><div>{L('Opening', 'प्रारंभिक')}</div><b className="text-sm">{fmtInr(activeStmtDetail.openingBalancePaise)}</b></div>
              <div className="p-3 rounded-xl bg-indigo-50 border border-indigo-100"><div>{L('Credit Sales', 'क्रेडिट बिक्री')}</div><b className="text-sm">{fmtInr(activeStmtDetail.creditSalesPaise)}</b></div>
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100"><div>{L('Repayments', 'पुनर्भुगतान')}</div><b className="text-sm">{fmtInr(activeStmtDetail.repaymentsPaise)}</b></div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-100"><div>{L('Closing Out.', 'अंतिम बकाया')}</div><b className="text-sm">{fmtInr(activeStmtDetail.closingBalancePaise)}</b></div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><div>{L('Reconciled', 'समन्वित')}</div><b className="text-sm">{activeStmtDetail.reconciledWithAccount ? 'YES ✓' : 'CHECK'}</b></div>
            </div>
          )}
        </div>
      )}

      {/* SUBMENU: CREDIT REPORTS & FORECAST */}
      {mode === 'credit_reports' && reportsData && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <BarChart3 className="w-4 h-4 text-blue-600" /> {L('Overdue Ageing Breakdown', 'अतिदेय आयु विश्लेषण')}
            </h3>
            <div className="grid grid-cols-2 gap-2">
              <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100"><span>{L('Current Not Due', 'देय नहीं')}</span><div className="font-extrabold text-sm">{fmtInr(reportsData.ageing?.currentNotDuePaise)}</div></div>
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-100"><span>0–15 {L('Days', 'दिन')}</span><div className="font-extrabold text-sm">{fmtInr(reportsData.ageing?.bucket0To15Paise)}</div></div>
              <div className="p-3 rounded-xl bg-orange-50 border border-orange-100"><span>16–30 {L('Days', 'दिन')}</span><div className="font-extrabold text-sm">{fmtInr(reportsData.ageing?.bucket16To30Paise)}</div></div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><span>31+ {L('Days Overdue', 'दिन अतिदेय')}</span><div className="font-extrabold text-sm">{fmtInr((reportsData.ageing?.bucket31To60Paise || 0) + (reportsData.ageing?.bucket60PlusPaise || 0))}</div></div>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900">{L('Estimated Collection Forecast (30d)', 'अनुमानित वसूली पूर्वानुमान (30 दिन)')}</h3>
            <div className="p-3 rounded-xl bg-sky-50 border border-sky-200">
              <div className="font-extrabold text-base text-sky-900">{fmtInr(reportsData.estimatedForecast?.estimatedUpcomingCollectionPaise)}</div>
              <div className="text-[11px] text-sky-800 mt-1">
                {L('Estimate Method', 'अनुमान विधि')}: {reportsData.estimatedForecast?.methodology} ({reportsData.estimatedForecast?.historicalCollectionRatioPct}%)
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SUBMENU: CREDIT NOTIFICATIONS */}
      {mode === 'credit_notifications' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Bell className="w-4 h-4 text-blue-600" /> {L('Real-Time Credit & Udhaar Notifications', 'क्रेडिट और उधार सूचनाएँ')}
          </h3>
          {creditNotifications.length === 0 ? (
            <div className="text-slate-500 py-6 text-center">{L('No credit alerts yet.', 'अभी कोई क्रेडिट सूचना नहीं है।')}</div>
          ) : (
            creditNotifications.map((n: { _id: string; title: string; message: string; createdAt: string }) => (
              <div key={n._id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <div className="text-slate-600">{n.message}</div>
                </div>
                <span className="text-[11px] text-slate-400 whitespace-nowrap">{fmtDate(n.createdAt)}</span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Approve Request Modal */}
      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center"><h3 className="font-extrabold text-sm">{L('Approve Credit', 'क्रेडिट स्वीकृत करें')} · {approveModal.businessName}</h3><button onClick={() => setApproveModal(null)}><X className="w-4 h-4" /></button></div>
            <div><label className="font-bold block mb-1">{L('Approved Limit (INR)', 'स्वीकृत सीमा (₹)')}</label><input type="number" value={approveModal.limitInr} onChange={(e) => setApproveModal({ ...approveModal, limitInr: e.target.value })} className="w-full px-3 py-2 rounded-xl border" /></div>
            <div><label className="font-bold block mb-1">{L('Credit Period (Days)', 'अवधि (दिन)')}</label><input type="number" value={approveModal.periodDays} onChange={(e) => setApproveModal({ ...approveModal, periodDays: e.target.value })} className="w-full px-3 py-2 rounded-xl border" /></div>
            <div><label className="font-bold block mb-1">{L('Due Date Rule', 'देय तिथि नियम')}</label><select value={approveModal.dueDateRule} onChange={(e) => setApproveModal({ ...approveModal, dueDateRule: e.target.value as typeof approveModal.dueDateRule })} className="w-full px-3 py-2 rounded-xl border bg-white"><option value="net_days">net_days</option><option value="end_of_month">end_of_month</option><option value="fixed_cycle">fixed_cycle</option></select></div>
            <div><label className="font-bold block mb-1">{L('Special Conditions', 'विशेष शर्तें')}</label><input value={approveModal.conditions} onChange={(e) => setApproveModal({ ...approveModal, conditions: e.target.value })} className="w-full px-3 py-2 rounded-xl border" /></div>
            <button disabled={approveMutation.isPending} onClick={() => approveMutation.mutate(approveModal)} className="w-full py-2.5 rounded-xl bg-emerald-600 text-white font-bold">
              <CheckCircle2 className="w-4 h-4 inline mr-1" /> {L('Activate Credit Facility', 'क्रेडिट सुविधा सक्रिय करें')}
            </button>
          </div>
        </div>
      )}

      {/* Reject Request Modal */}
      {rejectModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center"><h3 className="font-extrabold text-sm">{L('Reject Credit Request', 'क्रेडिट अनुरोध अस्वीकार करें')} · {rejectModal.businessName}</h3><button onClick={() => setRejectModal(null)}><X className="w-4 h-4" /></button></div>
            <textarea rows={3} value={rejectModal.reason} onChange={(e) => setRejectModal({ ...rejectModal, reason: e.target.value })} placeholder={L('Mandatory rejection reason...', 'अस्वीकृति कारण लिखें...')} className="w-full px-3 py-2 rounded-xl border" />
            <button disabled={rejectMutation.isPending || rejectModal.reason.trim().length < 3} onClick={() => rejectMutation.mutate(rejectModal)} className="w-full py-2.5 rounded-xl bg-rose-600 text-white font-bold disabled:opacity-40">
              <XCircle className="w-4 h-4 inline mr-1" /> {L('Confirm Rejection', 'अस्वीकृति पुष्ट करें')}
            </button>
          </div>
        </div>
      )}

      {/* Retailer Full Credit Profile Modal */}
      {profileRetailerId && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-white rounded-3xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs shadow-2xl">
            <div className="flex items-center justify-between border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">
                {profileDetail?.account?.businessName || L('Loading Credit Profile...', 'क्रेडिट प्रोफ़ाइल लोड हो रही है...')}
              </h3>
              <button onClick={() => setProfileRetailerId(null)} className="p-1.5 rounded-lg bg-slate-100"><X className="w-4 h-4" /></button>
            </div>
            {profileLoading || !profileDetail ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="p-3 rounded-xl bg-slate-50 border space-y-1">
                    <div className="font-bold text-slate-900">{L('Retailer Details', 'खुदरा विक्रेता विवरण')}</div>
                    <div>{profileDetail.account.retailerName} · {profileDetail.account.mobile}</div>
                    <div>GSTIN: {profileDetail.account.gstin || 'Unregistered'}</div>
                    <div>{profileDetail.account.address} ({profileDetail.account.pincode})</div>
                  </div>
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-1">
                    <div className="font-bold text-blue-900">{L('Credit Facility', 'क्रेडिट सुविधा')}</div>
                    <div>{L('Limit', 'सीमा')}: <b>{fmtInr(profileDetail.account.creditLimitPaise)}</b></div>
                    <div>{L('Available', 'उपलब्ध')}: <b>{fmtInr(profileDetail.account.availableCreditPaise)}</b></div>
                    <div>{L('Outstanding', 'बकाया')}: <b className="text-amber-700">{fmtInr(profileDetail.account.outstandingPaise)}</b></div>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 space-y-1">
                    <div className="font-bold text-emerald-900">{L('Ledger Reconciliation', 'बहीखाता समन्वय')}</div>
                    <div>{L('Total Credit Sales', 'क्रेडिट बिक्री')}: {fmtInr(profileDetail.ledgerSummary.salesPaise)}</div>
                    <div>{L('Repayments Recd', 'पुनर्भुगतान')}: {fmtInr(profileDetail.ledgerSummary.repaymentsPaise)}</div>
                    <div>{L('Reconciled Bal', 'सत्यापित बकाया')}: <b>{fmtInr(profileDetail.ledgerSummary.reconciledBalancePaise)}</b></div>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <h4 className="font-extrabold text-slate-900">{L('Chronological Ledger Timeline', 'कालानुक्रमिक क्रेडिट लेज़र')}</h4>
                  {(profileDetail.transactions || []).map((t: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceBeforePaise: number; balanceAfterPaise: number; notes?: string; createdAt: string }) => (
                    <div key={t._id} className="p-2.5 rounded-xl bg-slate-50 border flex justify-between items-center">
                      <div>
                        <b>{t.transactionRef}</b> · <span className="uppercase">{t.type.replace(/_/g, ' ')}</span>
                        <div className="text-[11px] text-slate-500">{t.notes} · {fmtDate(t.createdAt)}</div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold">{fmtInr(t.amountPaise)}</div>
                        <div className="text-[10px] text-slate-500">{fmtInr(t.balanceBeforePaise)} → {fmtInr(t.balanceAfterPaise)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Keep AlertTriangle imported cleanly for any future alert badge */}
      {false && <AlertTriangle className="hidden" />}
    </div>
  );
}
