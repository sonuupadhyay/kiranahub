import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Building2,
  CreditCard,
  Download,
  FileText,
  IndianRupee,
  Search,
  Settings,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { formatDateIST, formatINR } from '../../../utils/format';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';

export type WholesalerCreditSubTab =
  | 'wc_dashboard'
  | 'wc_discover'
  | 'wc_requests'
  | 'wc_pending_approvals'
  | 'wc_approved_accounts'
  | 'wc_rejected_requests'
  | 'wc_limit_mgmt'
  | 'wc_utilization'
  | 'wc_purchase_orders'
  | 'wc_outstanding'
  | 'wc_upcoming_due'
  | 'wc_overdue'
  | 'wc_record_repayment'
  | 'wc_payment_history'
  | 'wc_ledger'
  | 'wc_statements'
  | 'wc_reports'
  | 'wc_notifications'
  | 'wc_settings';

interface Props {
  activeSection: WholesalerCreditSubTab;
  onNavigateSection: (sub: WholesalerCreditSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DATE_PRESETS = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'इस महीने' },
  { id: 'previous_month', en: 'Previous Month', hi: 'पिछला महीना' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

function CreditBarChart({
  title,
  rows,
  formatVal,
  barColor = 'bg-blue-600',
}: {
  title: string;
  rows: Array<{ label: string; value: number; sub?: string }>;
  formatVal: (v: number) => string;
  barColor?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card className="p-4 space-y-2.5 border border-slate-200/80 shadow-sm">
      <div className="text-xs font-black uppercase tracking-wider text-slate-900">{title}</div>
      {!rows.length ? (
        <p className="text-xs text-slate-400 py-5 text-center">No records in selected window.</p>
      ) : (
        <div className="space-y-2">
          {rows.slice(0, 6).map((r, i) => (
            <div key={`${r.label}-${i}`} className="space-y-1">
              <div className="flex justify-between text-xs font-semibold">
                <span className="truncate max-w-[60%] text-slate-700">{r.label}</span>
                <span className="font-bold text-slate-900">
                  {formatVal(r.value)}
                  {r.sub ? <span className="text-[11px] font-normal text-slate-500 ml-1">({r.sub})</span> : null}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div className={`h-full rounded-full ${barColor}`} style={{ width: `${Math.min(100, Math.round((r.value / max) * 100))}%` }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function RetailerWholesalerCreditModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();

  const [preset, setPreset] = useState('last_30_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Discover filters
  const [wsSearch, setWsSearch] = useState('');
  const [onlyServiceable, setOnlyServiceable] = useState(false);
  const [filterState, setFilterState] = useState('all');

  // Credit request form
  const [reqWsId, setReqWsId] = useState('');
  const [reqType, setReqType] = useState<'new_facility' | 'limit_increase' | 'tenure_change'>('new_facility');
  const [reqLimitRupees, setReqLimitRupees] = useState('50000');
  const [reqTenureDays, setReqTenureDays] = useState('30');
  const [reqMonthlyRupees, setReqMonthlyRupees] = useState('150000');
  const [reqReason, setReqReason] = useState('');
  const [reqAgreement, setReqAgreement] = useState(true);
  const [infoReplyId, setInfoReplyId] = useState('');
  const [infoReplyMsg, setInfoReplyMsg] = useState('');

  // Account Detail, Upcoming, Overdue, Ledger, Statements filters
  const [selectedAcctId, setSelectedAcctId] = useState('');
  const [dueWindow, setDueWindow] = useState('within_30_days');
  const [overdueBucket, setOverdueBucket] = useState('all');
  const [ledgerWsFilter, setLedgerWsFilter] = useState('');
  const [ledgerTypeFilter, setLedgerTypeFilter] = useState('all');

  // Repayment Form
  const [repayAcctId, setRepayAcctId] = useState('');
  const [repayRupees, setRepayRupees] = useState('');
  const [repayMethod, setRepayMethod] = useState<'upi' | 'bank_transfer' | 'online' | 'cheque'>('upi');
  const [repayRef, setRepayRef] = useState('');
  const [repayNotes, setRepayNotes] = useState('');
  const [busy, setBusy] = useState(false);

  // Settings
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const refresh = () => {
      qc.invalidateQueries({
        predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-wc-'),
        refetchType: 'active',
      });
    };
    window.addEventListener('rh:wholesaler-credit-event', refresh);
    return () => window.removeEventListener('rh:wholesaler-credit-event', refresh);
  }, [qc]);

  const { data: dashData } = useQuery({
    queryKey: ['retailer-wc-dashboard', preset, startDate, endDate],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/wholesaler-credit/dashboard?preset=${encodeURIComponent(preset)}${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`
        )
      ).data.data,
    enabled: ['wc_dashboard', 'wc_utilization', 'wc_limit_mgmt'].includes(activeSection),
  });

  const { data: discoverData } = useQuery({
    queryKey: ['retailer-wc-discover', wsSearch, onlyServiceable, filterState],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/wholesaler-credit/wholesalers?q=${encodeURIComponent(wsSearch)}&onlyServiceable=${onlyServiceable}&filterState=${encodeURIComponent(filterState)}`
        )
      ).data.data,
  });
  const wholesalers = discoverData?.wholesalers || [];

  const { data: requests = [] } = useQuery({
    queryKey: ['retailer-wc-requests', activeSection],
    queryFn: async () => {
      const st =
        activeSection === 'wc_pending_approvals'
          ? 'pending'
          : activeSection === 'wc_rejected_requests'
          ? 'rejected'
          : 'all';
      return (await api.get(`/retailer/wholesaler-credit/requests?status=${st}`)).data.data;
    },
    enabled: ['wc_requests', 'wc_pending_approvals', 'wc_rejected_requests'].includes(activeSection),
  });

  const { data: accounts = [] } = useQuery({
    queryKey: ['retailer-wc-accounts'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/accounts')).data.data,
  });

  const effectiveAcctId = selectedAcctId || accounts[0]?._id || '';

  const { data: accountDetail } = useQuery({
    queryKey: ['retailer-wc-account-detail', effectiveAcctId],
    queryFn: async () => (await api.get(`/retailer/wholesaler-credit/accounts/${effectiveAcctId}`)).data.data,
    enabled: Boolean(effectiveAcctId) && ['wc_approved_accounts', 'wc_limit_mgmt', 'wc_utilization'].includes(activeSection),
  });

  const { data: creditOrders = [] } = useQuery({
    queryKey: ['retailer-wc-purchases'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/purchases')).data.data,
    enabled: activeSection === 'wc_purchase_orders',
  });

  const { data: outstandingRows = [] } = useQuery({
    queryKey: ['retailer-wc-outstanding'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/outstanding')).data.data,
    enabled: activeSection === 'wc_outstanding',
  });

  const { data: upcomingRows = [] } = useQuery({
    queryKey: ['retailer-wc-upcoming', dueWindow],
    queryFn: async () => (await api.get(`/retailer/wholesaler-credit/upcoming-due?window=${encodeURIComponent(dueWindow)}`)).data.data,
    enabled: activeSection === 'wc_upcoming_due',
  });

  const { data: overdueRows = [] } = useQuery({
    queryKey: ['retailer-wc-overdue', overdueBucket],
    queryFn: async () => (await api.get(`/retailer/wholesaler-credit/overdue?bucket=${encodeURIComponent(overdueBucket)}`)).data.data,
    enabled: activeSection === 'wc_overdue',
  });

  const { data: repayments = [] } = useQuery({
    queryKey: ['retailer-wc-repayments'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/repayments')).data.data,
    enabled: ['wc_record_repayment', 'wc_payment_history'].includes(activeSection),
  });

  const { data: ledgerData } = useQuery({
    queryKey: ['retailer-wc-ledger', ledgerWsFilter, ledgerTypeFilter],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/wholesaler-credit/ledger?wholesalerId=${encodeURIComponent(ledgerWsFilter)}&type=${encodeURIComponent(ledgerTypeFilter)}`
        )
      ).data.data,
    enabled: activeSection === 'wc_ledger',
  });

  const { data: statementData } = useQuery({
    queryKey: ['retailer-wc-statement', effectiveAcctId],
    queryFn: async () => (await api.get(`/retailer/wholesaler-credit/accounts/${effectiveAcctId}/statement`)).data.data,
    enabled: Boolean(effectiveAcctId) && activeSection === 'wc_statements',
  });

  const { data: reportsData } = useQuery({
    queryKey: ['retailer-wc-reports', preset, startDate, endDate],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/wholesaler-credit/reports?preset=${encodeURIComponent(preset)}${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`
        )
      ).data.data,
    enabled: activeSection === 'wc_reports',
  });

  const { data: notifList = [] } = useQuery({
    queryKey: ['retailer-wc-notifications'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/notifications')).data.data,
    enabled: activeSection === 'wc_notifications',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['retailer-wc-settings'],
    queryFn: async () => (await api.get('/retailer/wholesaler-credit/settings')).data.data,
    enabled: activeSection === 'wc_settings',
  });

  useEffect(() => {
    if (settingsData && !settingsDraft) setSettingsDraft(settingsData);
  }, [settingsData, settingsDraft]);

  const invalidateAll = async () => {
    await qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-wc-') || String(q.queryKey[0] ?? '').startsWith('retailer-b2b-mkt-'),
    });
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    const wsId = reqWsId || wholesalers[0]?._id;
    if (!wsId) {
      onNotifyError(isHindi ? 'कृपया पहले क्रेडिट समर्थित होलसेलर चुनें।' : 'Select a credit-enabled wholesaler.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/retailer/wholesaler-credit/requests', {
        wholesalerId: wsId,
        requestType: reqType,
        requestedLimitPaise: Math.round(Number(reqLimitRupees || 0) * 100),
        requestedTenureDays: Math.max(1, Number(reqTenureDays || 30)),
        expectedMonthlyPurchasePaise: Math.round(Number(reqMonthlyRupees || 0) * 100),
        businessReason: reqReason.trim() || 'Working capital wholesale credit application',
        agreementAccepted: reqAgreement,
      });
      await invalidateAll();
      setReqReason('');
      onNotifySuccess(res.data.message || 'Credit request submitted for wholesaler approval.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleWithdraw = async (id: string) => {
    setBusy(true);
    try {
      await api.post(`/retailer/wholesaler-credit/requests/${id}/withdraw`, { reason: 'Withdrawn by retailer' });
      await invalidateAll();
      onNotifySuccess(isHindi ? 'क्रेडिट अनुरोध वापस ले लिया गया।' : 'Credit request withdrawn.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleReplyAdditionalInfo = async (id: string) => {
    if (infoReplyMsg.trim().length < 3) return;
    setBusy(true);
    try {
      await api.post(`/retailer/wholesaler-credit/requests/${id}/additional-info`, { message: infoReplyMsg.trim() });
      await invalidateAll();
      setInfoReplyId('');
      setInfoReplyMsg('');
      onNotifySuccess(isHindi ? 'अतिरिक्त जानकारी भेजी गई।' : 'Additional information submitted to wholesaler.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRecordRepayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetAcctId = repayAcctId || accounts.find((a: any) => a.outstandingPaise > 0)?._id;
    if (!targetAcctId) {
      onNotifyError(isHindi ? 'कृपया बकाया क्रेडिट खाता चुनें।' : 'Select an active wholesaler credit account with outstanding balance.');
      return;
    }
    const amtPaise = Math.round(Number(repayRupees || 0) * 100);
    if (amtPaise <= 0 || repayRef.trim().length < 3) {
      onNotifyError(isHindi ? 'वैध राशि और भुगतान संदर्भ दर्ज करें।' : 'Enter positive repayment amount and valid payment reference (min 3 chars).');
      return;
    }
    setBusy(true);
    try {
      const res = await api.post('/retailer/wholesaler-credit/repayments', {
        accountId: targetAcctId,
        amountPaidPaise: amtPaise,
        paymentMethod: repayMethod,
        paymentReference: repayRef.trim(),
        notes: repayNotes.trim() || undefined,
        idempotencyKey: `WC-RPY-${targetAcctId}-${Date.now()}`,
      });
      await invalidateAll();
      setRepayRupees('');
      setRepayRef('');
      setRepayNotes('');
      onNotifySuccess(res.data.message || 'Repayment submitted for wholesaler verification.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    setBusy(true);
    try {
      await api.put('/retailer/wholesaler-credit/settings', settingsDraft);
      await invalidateAll();
      onNotifySuccess(isHindi ? 'क्रेडिट खाता सेटिंग्स सहेजी गईं।' : 'Wholesaler credit preferences updated.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-2xl bg-gradient-to-r from-[#0F244D] via-[#1B3B7B] to-[#2563EB] text-white flex flex-wrap justify-between items-center gap-3 shadow-sm">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-widest text-blue-200">
            {isHindi ? 'मॉड्यूल 11 • होलसेलर-टू-रिटेलर B2B क्रेडिट' : 'Module 11 • Wholesaler-Wise B2B Credit Management'}
          </div>
          <h2 className="text-lg font-black">
            {isHindi ? 'होलसेलर क्रेडिट व सप्लायर उधार नियंत्रण' : 'Wholesaler Credit Limits, Dispatch Billing & Ledger'}
          </h2>
          <p className="text-xs text-blue-100 mt-0.5">
            {isHindi
              ? 'मॉड्यूल 9 (कस्टमर उधार) से पूरी तरह अलग • प्रत्येक होलसेलर के लिए स्वतंत्र क्रेडिट सीमा व बहीखाता'
              : 'Strictly isolated from Module 9 Customer Khata • Dedicated limit, reservation & ledger per wholesaler'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" className="bg-white/10 border-white/25 text-white hover:bg-white/20" onClick={() => onNavigateSection('wc_requests')}>
            {isHindi ? 'नया क्रेडिट अनुरोध' : 'Request Credit'}
          </Button>
          <Button size="sm" className="bg-white text-blue-900 hover:bg-blue-50 font-extrabold" onClick={() => onNavigateSection('wc_record_repayment')}>
            <IndianRupee className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'पुनर्भुगतान करें' : 'Record Repayment'}
          </Button>
        </div>
      </div>

      {/* 1. DASHBOARD */}
      {activeSection === 'wc_dashboard' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold ${preset === p.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  {isHindi ? p.hi : p.en}
                </button>
              ))}
            </div>
            {preset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-9 px-2.5 rounded-xl border border-slate-300" />
                <span>to</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-9 px-2.5 rounded-xl border border-slate-300" />
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            {[
              { k: isHindi ? 'कुल होलसेलर' : 'Total Wholesalers', v: dashData?.kpis?.totalWholesalers ?? 0 },
              { k: isHindi ? 'क्रेडिट देने वाले' : 'Credit Wholesalers', v: dashData?.kpis?.wholesalersOfferingCredit ?? 0 },
              { k: isHindi ? 'कुल आवेदन' : 'Credit Requests', v: dashData?.kpis?.totalCreditRequests ?? 0 },
              { k: isHindi ? 'लंबित अनुरोध' : 'Pending Approvals', v: dashData?.kpis?.pendingCreditRequests ?? 0 },
              { k: isHindi ? 'स्वीकृत खाते' : 'Approved Accounts', v: dashData?.kpis?.approvedCreditAccounts ?? 0 },
              { k: isHindi ? 'अस्वीकृत' : 'Rejected Requests', v: dashData?.kpis?.rejectedCreditRequests ?? 0 },
              { k: isHindi ? 'कुल स्वीकृत सीमा' : 'Total Approved Limit', v: formatINR(dashData?.kpis?.totalApprovedCreditLimitPaise ?? 0) },
              { k: isHindi ? 'प्रयुक्त क्रेडिट' : 'Total Used Credit', v: formatINR(dashData?.kpis?.totalUsedCreditPaise ?? 0) },
              { k: isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit', v: formatINR(dashData?.kpis?.totalAvailableCreditPaise ?? 0) },
              { k: isHindi ? 'कुल बकाया' : 'Total Outstanding', v: formatINR(dashData?.kpis?.totalOutstandingAmountPaise ?? 0) },
              { k: isHindi ? 'आगामी देय' : 'Upcoming Due', v: formatINR(dashData?.kpis?.upcomingDueAmountPaise ?? 0) },
              { k: isHindi ? 'कुल अतिदेय' : 'Total Overdue', v: formatINR(dashData?.kpis?.totalOverdueAmountPaise ?? 0) },
              { k: isHindi ? 'आज की क्रेडिट खरीद' : "Today's Credit POs", v: formatINR(dashData?.kpis?.todayCreditPurchasesPaise ?? 0) },
              { k: isHindi ? 'मासिक क्रेडिट खरीद' : 'Monthly Purchases', v: formatINR(dashData?.kpis?.monthlyCreditPurchasesPaise ?? 0) },
              { k: isHindi ? 'आज के भुगतान' : "Today's Repayments", v: formatINR(dashData?.kpis?.todayRepaymentsPaise ?? 0) },
              { k: isHindi ? 'मासिक भुगतान' : 'Monthly Repayments', v: formatINR(dashData?.kpis?.monthlyRepaymentsPaise ?? 0) },
              { k: isHindi ? 'सीमा के करीब खाते' : 'Near Limit Accounts', v: dashData?.kpis?.accountsNearCreditLimit ?? 0 },
              { k: isHindi ? 'निलंबित खाते' : 'Suspended Accounts', v: dashData?.kpis?.suspendedCreditAccounts ?? 0 },
            ].map((item) => (
              <Card key={item.k} className="p-3.5 border border-slate-200/80">
                <div className="text-[11px] font-bold text-slate-500 uppercase">{item.k}</div>
                <div className="text-base font-black text-slate-900 mt-1">{item.v}</div>
              </Card>
            ))}
          </div>

          <Card className="p-0 overflow-x-auto">
            <div className="p-4 border-b border-slate-100 text-xs font-black uppercase text-slate-800">
              Wholesaler-Wise Credit Exposure Table
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="p-3">Wholesaler</th>
                  <th className="p-3">Account #</th>
                  <th className="p-3">Warehouse</th>
                  <th className="p-3">Credit Limit</th>
                  <th className="p-3">Used (Incl. Rsv)</th>
                  <th className="p-3">Available</th>
                  <th className="p-3">Outstanding</th>
                  <th className="p-3">Upcoming / Overdue</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(dashData?.accounts || []).map((a: any) => (
                  <tr key={a._id} className="hover:bg-slate-50/70">
                    <td className="p-3 font-bold text-slate-900">{a.wholesalerName}</td>
                    <td className="p-3 text-slate-600">{a.accountNumber}</td>
                    <td className="p-3">{a.warehouseName}</td>
                    <td className="p-3 font-bold">{formatINR(a.creditLimitPaise)}</td>
                    <td className="p-3">{formatINR(a.usedCreditPaise)} ({a.utilizationPct}%)</td>
                    <td className="p-3 font-bold text-emerald-700">{formatINR(a.availableCreditPaise)}</td>
                    <td className="p-3 font-black text-rose-700">{formatINR(a.outstandingPaise)}</td>
                    <td className="p-3">
                      {formatINR(a.upcomingDuePaise)} / <span className="text-rose-700 font-bold">{formatINR(a.overduePaise)}</span>
                    </td>
                    <td className="p-3"><StatusPill status={a.status} /></td>
                    <td className="p-3">
                      <Button size="sm" variant="outline" onClick={() => { setSelectedAcctId(a._id); onNavigateSection('wc_approved_accounts'); }}>
                        View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <CreditBarChart title="1. Wholesaler Credit Utilization" rows={(dashData?.charts?.wholesalerUtilization || []).map((r: any) => ({ label: r.label, value: r.usedPaise, sub: `${r.utilizationPct}%` }))} formatVal={formatINR} />
            <CreditBarChart title="2. Monthly Credit Purchases" rows={(dashData?.charts?.monthlyCreditPurchases || []).map((r: any) => ({ label: r.month, value: r.amountPaise }))} formatVal={formatINR} barColor="bg-indigo-600" />
            <CreditBarChart title="3. Monthly Repayments" rows={(dashData?.charts?.monthlyRepayments || []).map((r: any) => ({ label: r.month, value: r.amountPaise }))} formatVal={formatINR} barColor="bg-emerald-600" />
            <CreditBarChart title="4. Outstanding Trends" rows={(dashData?.charts?.outstandingTrends || []).map((r: any) => ({ label: r.month, value: r.outstandingPaise }))} formatVal={formatINR} barColor="bg-amber-600" />
            <CreditBarChart title="5. Overdue Exposure" rows={(dashData?.charts?.overdueTrends || []).map((r: any) => ({ label: r.wholesalerName, value: r.overduePaise }))} formatVal={formatINR} barColor="bg-rose-600" />
            <CreditBarChart title="6. Credit Limit Distribution" rows={(dashData?.charts?.creditLimitDistribution || []).map((r: any) => ({ label: r.wholesalerName, value: r.limitPaise }))} formatVal={formatINR} barColor="bg-sky-600" />
            <CreditBarChart title="7. Payment Performance" rows={(dashData?.charts?.paymentPerformance || []).map((r: any) => ({ label: r.wholesalerName, value: r.repaidPaise, sub: `Due ${formatINR(r.outstandingPaise)}` }))} formatVal={formatINR} barColor="bg-teal-600" />
            <CreditBarChart title="8. Top Wholesalers by Usage" rows={(dashData?.charts?.topWholesalersByUsage || []).map((r: any) => ({ label: r.wholesalerName, value: r.usedPaise }))} formatVal={formatINR} barColor="bg-violet-600" />
            <CreditBarChart title="9. Account Status Distribution" rows={(dashData?.charts?.accountStatusDistribution || []).map((r: any) => ({ label: r.status, value: r.count }))} formatVal={(v) => `${v}`} barColor="bg-slate-700" />
          </div>
        </div>
      )}

      {/* 2. DISCOVER CREDIT WHOLESALERS */}
      {activeSection === 'wc_discover' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap gap-3 items-center">
            <div className="flex-1 min-w-[220px] relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input value={wsSearch} onChange={(e) => setWsSearch(e.target.value)} placeholder="Search wholesaler, warehouse, product, city, pincode..." className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-xs" />
            </div>
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={onlyServiceable} onChange={(e) => setOnlyServiceable(e.target.checked)} />
              Serviceable ({discoverData?.storePincode || 'Store'})
            </label>
            <select value={filterState} onChange={(e) => setFilterState(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="all">All Credit Wholesalers</option>
              <option value="approved_account">Approved Credit Account</option>
              <option value="pending_request">Pending Credit Request</option>
              <option value="existing_account">Existing Relationship</option>
            </select>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {wholesalers.map((w: any) => (
              <Card key={w._id} className="p-5 flex flex-col justify-between gap-4 border border-slate-200">
                <div className="space-y-2">
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <h3 className="text-sm font-black text-slate-900">{w.companyName}</h3>
                      <div className="text-xs text-slate-500">{w.city}, {w.state} • {w.pincode}</div>
                    </div>
                    <Badge tone={w.hasApprovedAccount ? 'green' : w.hasPendingRequest ? 'amber' : 'blue'}>
                      {w.hasApprovedAccount ? 'Active Credit' : w.hasPendingRequest ? 'Pending' : 'Eligible'}
                    </Badge>
                  </div>
                  <div className="text-xs text-slate-600 grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100">
                    <div>Tenure: <strong>{w.defaultTenureDays} days</strong></div>
                    <div>Min Request: <strong>{formatINR(w.minCreditRequestPaise)}</strong></div>
                    <div>Max Limit: <strong>{formatINR(w.maxCreditLimitPaise)}</strong></div>
                    <div>Min Order: <strong>{formatINR(w.minOrderPaise)}</strong></div>
                  </div>
                  <div className="text-[11px] text-slate-500">{w.terms}</div>
                </div>
                <Button
                  size="sm"
                  disabled={w.hasPendingRequest}
                  onClick={() => {
                    setReqWsId(w._id);
                    onNavigateSection('wc_requests');
                  }}
                >
                  {w.hasPendingRequest ? 'Request Pending' : w.hasApprovedAccount ? 'Request Limit Increase' : 'Apply for Credit'}
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 3, 4, 6. CREDIT REQUESTS, PENDING APPROVALS, REJECTED REQUESTS */}
      {(activeSection === 'wc_requests' || activeSection === 'wc_pending_approvals' || activeSection === 'wc_rejected_requests') && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {activeSection === 'wc_requests' && (
            <Card className="p-5 space-y-3 h-fit">
              <h3 className="text-sm font-black text-slate-900">Submit Wholesaler Credit Application</h3>
              <form onSubmit={handleSubmitRequest} className="space-y-3 text-xs">
                <select value={reqWsId || wholesalers[0]?._id || ''} onChange={(e) => setReqWsId(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  {wholesalers.map((w: any) => (
                    <option key={w._id} value={w._id}>{w.companyName} (Tenure {w.defaultTenureDays}d)</option>
                  ))}
                </select>
                <select value={reqType} onChange={(e) => setReqType(e.target.value as any)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  <option value="new_facility">New Credit Facility</option>
                  <option value="limit_increase">Credit Limit Increase</option>
                  <option value="tenure_change">Tenure Change</option>
                </select>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-600">Requested Limit (₹)</label>
                    <input type="number" min={1000} value={reqLimitRupees} onChange={(e) => setReqLimitRupees(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Tenure (Days)</label>
                    <input type="number" min={1} max={365} value={reqTenureDays} onChange={(e) => setReqTenureDays(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
                  </div>
                </div>
                <div>
                  <label className="font-bold text-slate-600">Expected Monthly Purchases (₹)</label>
                  <input type="number" min={0} value={reqMonthlyRupees} onChange={(e) => setReqMonthlyRupees(e.target.value)} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
                </div>
                <textarea value={reqReason} onChange={(e) => setReqReason(e.target.value)} rows={3} placeholder="Business justification / purchase plan..." className="w-full p-2.5 rounded-xl border border-slate-300" />
                <label className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={reqAgreement} onChange={(e) => setReqAgreement(e.target.checked)} />
                  I accept the wholesaler B2B credit & settlement terms
                </label>
                <Button type="submit" loading={busy} className="w-full">Submit Credit Application</Button>
              </form>
            </Card>
          )}

          <Card className={`${activeSection === 'wc_requests' ? 'lg:col-span-2' : 'lg:col-span-3'} p-5 space-y-3`}>
            <h3 className="text-sm font-black text-slate-900">
              {activeSection === 'wc_pending_approvals' ? 'Pending Wholesaler Approvals' : activeSection === 'wc_rejected_requests' ? 'Rejected Credit Requests' : 'Credit Application History'} ({requests.length})
            </h3>
            <div className="space-y-2.5">
              {requests.map((r: any) => (
                <div key={r._id} className="p-3.5 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <span className="font-black text-slate-900">{r.requestNumber}</span> • {r.wholesalerId?.companyName || r.counterpartyName}
                      <div className="text-slate-500">
                        Requested: <strong>{formatINR(r.requestedLimitPaise)}</strong>
                        {r.approvedLimitPaise > 0 ? <> • Approved: <strong className="text-emerald-700">{formatINR(r.approvedLimitPaise)}</strong></> : null} • {r.requestedTenureDays}d
                      </div>
                    </div>
                    <StatusPill status={r.status} />
                  </div>
                  {(r.requestedDocsNote || r.decisionReason) && (
                    <div className="p-2 rounded-lg bg-slate-50 text-slate-700">
                      {r.requestedDocsNote ? <div>Wholesaler Note: <strong>{r.requestedDocsNote}</strong></div> : null}
                      {r.decisionReason ? <div>Decision Note: <strong>{r.decisionReason}</strong></div> : null}
                    </div>
                  )}
                  <div className="flex flex-wrap gap-2">
                    {r.status === 'additional_info_required' && (
                      <div className="flex gap-2 w-full">
                        <input
                          value={infoReplyId === r._id ? infoReplyMsg : ''}
                          onChange={(e) => { setInfoReplyId(r._id); setInfoReplyMsg(e.target.value); }}
                          placeholder="Submit requested details or document ref..."
                          className="flex-1 h-8 px-2.5 rounded-lg border border-slate-300"
                        />
                        <Button size="sm" loading={busy} onClick={() => void handleReplyAdditionalInfo(r._id)}>Send Info</Button>
                      </div>
                    )}
                    {['draft', 'submitted', 'pending_review', 'under_review', 'additional_info_required'].includes(r.status) && (
                      <Button size="sm" variant="outline" loading={busy} onClick={() => void handleWithdraw(r._id)}>Withdraw</Button>
                    )}
                  </div>
                </div>
              ))}
              {requests.length === 0 && <p className="text-xs text-slate-400 py-6 text-center">No credit requests found in this status.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 5, 7, 8. APPROVED ACCOUNTS, LIMIT MANAGEMENT & UTILIZATION */}
      {['wc_approved_accounts', 'wc_limit_mgmt', 'wc_utilization'].includes(activeSection) && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {accounts.map((a: any) => (
              <Card key={a._id} className={`p-4 space-y-2.5 border ${effectiveAcctId === a._id ? 'border-blue-500 ring-2 ring-blue-100' : 'border-slate-200'}`}>
                <div className="flex justify-between items-start">
                  <div>
                    <div className="text-sm font-black text-slate-900">{a.wholesalerId?.companyName || 'Wholesaler'}</div>
                    <div className="text-[11px] text-slate-500">{a.accountNumber} • Tenure {a.creditPeriodDays || a.durationDays}d</div>
                  </div>
                  <StatusPill status={a.status} />
                </div>
                <div className="text-xs grid grid-cols-2 gap-1.5">
                  <div>Limit: <strong>{formatINR(a.creditLimitPaise)}</strong></div>
                  <div>Available: <strong className="text-emerald-700">{formatINR(a.availableCreditPaise)}</strong></div>
                  <div>Outstanding: <strong className="text-rose-700">{formatINR(a.outstandingPaise)}</strong></div>
                  <div>Reserved: <strong className="text-amber-700">{formatINR(a.reservedPaise)}</strong></div>
                </div>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>Utilization ({a.utilizationPct}%)</span>
                    <span className={a.alertLevel === 'limit_reached' ? 'text-rose-600' : a.alertLevel === 'high_utilization' ? 'text-amber-600' : 'text-emerald-700'}>
                      {a.alertLevel.replace(/_/g, ' ').toUpperCase()}
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className={`h-full rounded-full ${a.utilizationPct >= 85 ? 'bg-rose-600' : a.utilizationPct >= 70 ? 'bg-amber-500' : 'bg-blue-600'}`} style={{ width: `${Math.min(100, a.utilizationPct)}%` }} />
                  </div>
                </div>
                <Button size="sm" variant="outline" className="w-full" onClick={() => setSelectedAcctId(a._id)}>Inspect Limit History & Terms</Button>
              </Card>
            ))}
          </div>

          {accountDetail?.account && (
            <Card className="p-5 space-y-3 text-xs">
              <div className="font-black text-sm text-slate-900">
                Account Details: {accountDetail.account.wholesalerId?.companyName} ({accountDetail.account.accountNumber})
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700">Credit Limit History ({accountDetail.limitHistory?.length || 0})</div>
                  {(accountDetail.limitHistory || []).map((lh: any, idx: number) => (
                    <div key={idx} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                      <span>{formatINR(lh.previousLimitPaise)} → <strong>{formatINR(lh.newLimitPaise)}</strong> ({lh.reason})</span>
                      <span className="text-slate-500">{formatDateIST(lh.createdAt)}</span>
                    </div>
                  ))}
                </div>
                <div className="space-y-1.5">
                  <div className="font-bold text-slate-700">Active & Historical Reservations ({accountDetail.reservations?.length || 0})</div>
                  {(accountDetail.reservations || []).map((rv: any) => (
                    <div key={rv._id} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                      <span>PO {rv.orderNumber}: Reserved {formatINR(rv.reservedAmountPaise)} • Posted {formatINR(rv.utilizedAmountPaise)}</span>
                      <StatusPill status={rv.status} />
                    </div>
                  ))}
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 9. CREDIT PURCHASE ORDERS */}
      {activeSection === 'wc_purchase_orders' && (
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">B2B Credit Purchase Orders ({creditOrders.length})</h3>
          <div className="space-y-2.5 text-xs">
            {creditOrders.map((o: any) => (
              <div key={o._id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap justify-between gap-2">
                <div>
                  <div className="font-black text-slate-900">{o.orderNumber} • {o.sellerId?.companyName}</div>
                  <div className="text-slate-500">Order Total: <strong>{formatINR(o.totalPaise)}</strong> • Invoice: {o.invoiceNumber || 'Pending'}</div>
                  {o.reservation && (
                    <div className="text-[11px] text-indigo-700 font-semibold mt-0.5">
                      Reservation {o.reservation.reservationRef}: Reserved {formatINR(o.reservation.reservedAmountPaise)} • Posted on Dispatch: {formatINR(o.reservation.utilizedAmountPaise)} • Released: {formatINR(o.reservation.releasedAmountPaise)} ({o.reservation.status})
                    </div>
                  )}
                </div>
                <StatusPill status={o.status} />
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 10. OUTSTANDING BALANCES */}
      {activeSection === 'wc_outstanding' && (
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">Wholesaler Outstanding Balances ({outstandingRows.length})</h3>
          {outstandingRows.map((a: any) => (
            <div key={a._id} className="p-3.5 rounded-xl border border-slate-200 text-xs flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="font-black text-slate-900">{a.wholesalerId?.companyName} ({a.accountNumber})</div>
                <div className="text-slate-500">Limit: {formatINR(a.creditLimitPaise)} • Reserved: {formatINR(a.reservedPaise || 0)} • Next Due: {a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}</div>
              </div>
              <div className="flex items-center gap-3">
                <div className="text-right">
                  <div className="text-rose-700 font-black text-sm">{formatINR(a.outstandingPaise)}</div>
                </div>
                <Button size="sm" onClick={() => { setRepayAcctId(a._id); onNavigateSection('wc_record_repayment'); }}>Pay Now</Button>
                <Button size="sm" variant="outline" onClick={() => { setSelectedAcctId(a._id); onNavigateSection('wc_statements'); }}>Statement</Button>
              </div>
            </div>
          ))}
          {!outstandingRows.length && <p className="text-xs text-slate-400 py-6 text-center">Zero outstanding supplier credit balances.</p>}
        </Card>
      )}

      {/* 11. UPCOMING DUE */}
      {activeSection === 'wc_upcoming_due' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap gap-2">
            {[
              { id: 'due_today', l: 'Due Today' },
              { id: 'due_tomorrow', l: 'Due Tomorrow' },
              { id: 'within_7_days', l: 'Within 7 Days' },
              { id: 'within_15_days', l: 'Within 15 Days' },
              { id: 'within_30_days', l: 'Within 30 Days' },
            ].map((w) => (
              <button key={w.id} type="button" onClick={() => setDueWindow(w.id)} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${dueWindow === w.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {w.l}
              </button>
            ))}
          </Card>
          <Card className="p-5 space-y-2.5 text-xs">
            {upcomingRows.map((s: any) => (
              <div key={s._id} className="p-3 rounded-xl border border-slate-200 flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{s.wholesalerId?.companyName} • PO {s.orderNumber}</div>
                  <div className="text-slate-500">Due: {formatDateIST(s.dueDate)} • {s.daysRemaining} day(s) left</div>
                </div>
                <div className="flex items-center gap-3">
                  <strong className="text-amber-700">{formatINR(s.remainingAmountPaise)}</strong>
                  <Button size="sm" onClick={() => { setRepayAcctId(s.accountId); onNavigateSection('wc_record_repayment'); }}>Repay</Button>
                </div>
              </div>
            ))}
            {!upcomingRows.length && <p className="text-xs text-slate-400 py-6 text-center">No upcoming dues in selected window.</p>}
          </Card>
        </div>
      )}

      {/* 12. OVERDUE ACCOUNTS */}
      {activeSection === 'wc_overdue' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap gap-2">
            {['all', '1-7', '8-15', '16-30', '31-60', '60+'].map((b) => (
              <button key={b} type="button" onClick={() => setOverdueBucket(b)} className={`px-3 py-1.5 rounded-xl text-xs font-bold ${overdueBucket === b ? 'bg-rose-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                {b === 'all' ? 'All Overdue' : `${b} Days`}
              </button>
            ))}
          </Card>
          <Card className="p-5 space-y-2.5 text-xs">
            {overdueRows.map((s: any) => (
              <div key={s._id} className="p-3 rounded-xl border border-rose-200 bg-rose-50/40 flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{s.wholesalerId?.companyName} • PO {s.orderNumber}</div>
                  <div className="text-rose-700 font-semibold">{s.daysOverdue} day(s) overdue • Due {formatDateIST(s.dueDate)}</div>
                </div>
                <div className="flex items-center gap-3">
                  <strong className="text-rose-700">{formatINR(s.remainingAmountPaise)}</strong>
                  <Button size="sm" onClick={() => { setRepayAcctId(s.accountId); onNavigateSection('wc_record_repayment'); }}>Repay Now</Button>
                </div>
              </div>
            ))}
            {!overdueRows.length && <p className="text-xs text-slate-400 py-6 text-center">No overdue wholesaler obligations.</p>}
          </Card>
        </div>
      )}

      {/* 13 & 14. RECORD REPAYMENT & PAYMENT HISTORY */}
      {(activeSection === 'wc_record_repayment' || activeSection === 'wc_payment_history') && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          {activeSection === 'wc_record_repayment' && (
            <Card className="p-5 space-y-3 h-fit">
              <h3 className="text-sm font-black text-slate-900">Submit Repayment to Wholesaler</h3>
              <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 p-2 rounded-lg font-semibold">
                External payments stay pending verification until authorized wholesaler confirmation updates your outstanding balance.
              </p>
              <form onSubmit={handleRecordRepayment} className="space-y-3 text-xs">
                <select value={repayAcctId || accounts[0]?._id || ''} onChange={(e) => setRepayAcctId(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  {accounts.map((a: any) => (
                    <option key={a._id} value={a._id}>{a.wholesalerId?.companyName} — Due {formatINR(a.outstandingPaise)}</option>
                  ))}
                </select>
                <input type="number" min={1} value={repayRupees} onChange={(e) => setRepayRupees(e.target.value)} placeholder="Repayment Amount (₹)" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                <select value={repayMethod} onChange={(e) => setRepayMethod(e.target.value as any)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer / NEFT / RTGS</option>
                  <option value="online">Online Payment Gateway</option>
                  <option value="cheque">Cheque</option>
                </select>
                <input value={repayRef} onChange={(e) => setRepayRef(e.target.value)} placeholder="UTR / Transaction Reference #" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                <input value={repayNotes} onChange={(e) => setRepayNotes(e.target.value)} placeholder="Remarks (optional)" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                <Button type="submit" loading={busy} className="w-full">Submit Repayment</Button>
              </form>
            </Card>
          )}

          <Card className={`${activeSection === 'wc_record_repayment' ? 'lg:col-span-2' : 'lg:col-span-3'} p-5 space-y-2.5 text-xs`}>
            <h3 className="text-sm font-black text-slate-900">Wholesaler Repayment History ({repayments.length})</h3>
            {repayments.map((r: any) => (
              <div key={r._id} className="p-3 rounded-xl border border-slate-200 flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{r.repaymentNumber} • {r.wholesalerId?.companyName}</div>
                  <div className="text-slate-500">{r.paymentMethod.toUpperCase()} Ref: {r.paymentReference} • {formatDateIST(r.createdAt)}</div>
                </div>
                <div className="text-right">
                  <div className="font-black text-slate-900">{formatINR(r.amountPaidPaise)}</div>
                  <StatusPill status={r.verificationStatus} />
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 15. IMMUTABLE LEDGER */}
      {activeSection === 'wc_ledger' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap gap-3 items-center text-xs">
            <select value={ledgerWsFilter} onChange={(e) => setLedgerWsFilter(e.target.value)} className="h-9 px-3 rounded-xl border border-slate-300 bg-white">
              <option value="">All Wholesalers</option>
              {accounts.map((a: any) => (
                <option key={a._id} value={a.wholesalerId?._id || a.wholesalerId}>{a.wholesalerId?.companyName}</option>
              ))}
            </select>
            <select value={ledgerTypeFilter} onChange={(e) => setLedgerTypeFilter(e.target.value)} className="h-9 px-3 rounded-xl border border-slate-300 bg-white">
              <option value="all">All Transaction Types</option>
              <option value="credit_sale">Credit Sale</option>
              <option value="credit_reservation">Credit Reservation</option>
              <option value="credit_reservation_release">Reservation Release</option>
              <option value="partial_repayment">Partial Repayment</option>
              <option value="full_repayment">Full Repayment</option>
              <option value="repayment_reversal">Repayment Reversal</option>
              <option value="credit_adjustment">Credit Adjustment</option>
            </select>
            <div className="ml-auto font-bold text-slate-700">
              Debits: {formatINR(ledgerData?.summary?.totalDebitsPaise || 0)} • Credits: {formatINR(ledgerData?.summary?.totalCreditsPaise || 0)} • Net: {formatINR(ledgerData?.summary?.reconciledNetPaise || 0)}
            </div>
          </Card>
          <Card className="p-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="p-3">Txn Ref</th>
                  <th className="p-3">Wholesaler</th>
                  <th className="p-3">Type</th>
                  <th className="p-3">Amount</th>
                  <th className="p-3">Before → After</th>
                  <th className="p-3">Reference</th>
                  <th className="p-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ledgerData?.transactions || []).map((t: any) => (
                  <tr key={t._id}>
                    <td className="p-3 font-bold text-slate-900">{t.transactionRef}</td>
                    <td className="p-3">{t.wholesalerId?.companyName || 'Wholesaler'}</td>
                    <td className="p-3"><Badge tone="blue">{t.type}</Badge></td>
                    <td className="p-3 font-black">{formatINR(t.amountPaise)}</td>
                    <td className="p-3">{formatINR(t.balanceBeforePaise)} → <strong>{formatINR(t.balanceAfterPaise)}</strong></td>
                    <td className="p-3">{t.orderId?.orderNumber || t.paymentReference || t.invoiceNumber || '—'}</td>
                    <td className="p-3">{formatDateIST(t.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* 16. STATEMENTS */}
      {activeSection === 'wc_statements' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
            <select value={effectiveAcctId} onChange={(e) => setSelectedAcctId(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 bg-white">
              {accounts.map((a: any) => (
                <option key={a._id} value={a._id}>{a.wholesalerId?.companyName} ({a.accountNumber})</option>
              ))}
            </select>
            {effectiveAcctId && (
              <a
                href={`/api/retailer/wholesaler-credit/accounts/${effectiveAcctId}/statement?export=pdf`}
                className="inline-flex items-center px-3.5 py-2 rounded-xl bg-slate-900 text-white font-bold"
              >
                <Download className="w-3.5 h-3.5 mr-1.5" /> Download Statement PDF
              </a>
            )}
          </Card>
          {statementData && (
            <Card className="p-5 space-y-3 text-xs">
              <div className="flex justify-between font-black text-sm text-slate-900">
                <span>Statement {statementData.statement?.statementRef} • {statementData.wholesaler?.companyName}</span>
                <span>Closing: {formatINR(statementData.closingBalancePaise)}</span>
              </div>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3 bg-slate-50 p-3 rounded-xl">
                <div>Opening: <strong>{formatINR(statementData.openingBalancePaise)}</strong></div>
                <div>Credit Purchases: <strong>{formatINR(statementData.creditSalesPaise)}</strong></div>
                <div>Repayments: <strong>{formatINR(statementData.repaymentsPaise)}</strong></div>
                <div>Closing Balance: <strong>{formatINR(statementData.closingBalancePaise)}</strong></div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 17. REPORTS */}
      {activeSection === 'wc_reports' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button key={p.id} type="button" onClick={() => setPreset(p.id)} className={`px-3 py-1.5 rounded-xl font-bold ${preset === p.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                  {isHindi ? p.hi : p.en}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <a href={`/api/retailer/wholesaler-credit/reports?preset=${preset}&export=csv`} className="px-3 py-2 rounded-xl bg-slate-900 text-white font-bold">CSV</a>
              <a href={`/api/retailer/wholesaler-credit/reports?preset=${preset}&export=xlsx`} className="px-3 py-2 rounded-xl bg-emerald-700 text-white font-bold">Excel</a>
              <a href={`/api/retailer/wholesaler-credit/reports?preset=${preset}&export=pdf`} className="px-3 py-2 rounded-xl bg-rose-700 text-white font-bold">PDF</a>
            </div>
          </Card>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Credit Recovery Rate</div><div className="text-xl font-black text-emerald-700 mt-1">{reportsData?.summary?.recoveryRatePct ?? 100}%</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Total Credit Purchases</div><div className="text-xl font-black text-slate-900 mt-1">{formatINR(reportsData?.summary?.totalCreditPurchasesPaise ?? 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Total Verified Repayments</div><div className="text-xl font-black text-blue-700 mt-1">{formatINR(reportsData?.summary?.totalRepaidPaise ?? 0)}</div></Card>
          </div>
        </div>
      )}

      {/* 18. NOTIFICATIONS */}
      {activeSection === 'wc_notifications' && (
        <Card className="p-5 space-y-2.5 text-xs">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><Bell className="w-4 h-4 text-blue-600" /> Wholesaler Credit Alerts</h3>
          {notifList.map((n: any) => (
            <div key={n._id} className="p-3 rounded-xl border border-slate-200">
              <div className="font-bold text-slate-900">{n.title}</div>
              <div className="text-slate-600 mt-0.5">{n.message}</div>
              <div className="text-[10px] text-slate-400 mt-1">{formatDateIST(n.createdAt)}</div>
            </div>
          ))}
          {!notifList.length && <p className="text-xs text-slate-400 py-6 text-center">No wholesaler credit alerts yet.</p>}
        </Card>
      )}

      {/* 19. SETTINGS */}
      {activeSection === 'wc_settings' && settingsDraft && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2"><Settings className="w-4 h-4 text-blue-600" /> Credit Alert & Repayment Preferences</h3>
          <form onSubmit={handleSaveSettings} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="font-bold text-slate-700">Warning Utilization %</label>
                <input type="number" min={30} max={95} value={Number(settingsDraft.warningThresholdPct || 70)} onChange={(e) => setSettingsDraft((s) => ({ ...s, warningThresholdPct: Number(e.target.value) }))} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
              </div>
              <div>
                <label className="font-bold text-slate-700">High Utilization %</label>
                <input type="number" min={50} max={99} value={Number(settingsDraft.highUtilizationThresholdPct || 85)} onChange={(e) => setSettingsDraft((s) => ({ ...s, highUtilizationThresholdPct: Number(e.target.value) }))} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
              </div>
              <div>
                <label className="font-bold text-slate-700">Upcoming Due Window (Days)</label>
                <input type="number" min={1} max={30} value={Number(settingsDraft.upcomingDueWindowDays || 7)} onChange={(e) => setSettingsDraft((s) => ({ ...s, upcomingDueWindowDays: Number(e.target.value) }))} className="w-full h-9 px-2.5 rounded-lg border border-slate-300 mt-1" />
              </div>
            </div>
            <Button type="submit" loading={busy}>Save Preferences</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
