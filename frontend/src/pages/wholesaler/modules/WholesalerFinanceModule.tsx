import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BadgeIndianRupee,
  Banknote,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileBarChart2,
  FileSpreadsheet,
  FileText,
  Landmark,
  Percent,
  ReceiptIndianRupee,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  ShieldCheck,
  Wallet,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { useLanguage } from '../../../hooks/useLanguage';

export type FinanceSubmenuMode =
  | 'finance_dashboard'
  | 'finance_revenue'
  | 'finance_commission'
  | 'finance_taxes'
  | 'finance_net_payable'
  | 'finance_pending_settlement'
  | 'finance_completed_settlement'
  | 'finance_refunds'
  | 'finance_transactions'
  | 'finance_bank_accounts'
  | 'finance_payouts'
  | 'finance_payout_history'
  | 'finance_ledger'
  | 'finance_reports'
  | 'finance_settings';

const SUBMENU_TABS: Array<{ id: FinanceSubmenuMode; en: string; hi: string }> = [
  { id: 'finance_dashboard', en: 'Finance Dashboard', hi: 'वित्त डैशबोर्ड' },
  { id: 'finance_revenue', en: 'Gross Revenue', hi: 'कुल राजस्व' },
  { id: 'finance_commission', en: 'Platform Commission', hi: 'प्लेटफ़ॉर्म कमीशन' },
  { id: 'finance_taxes', en: 'Tax Management', hi: 'कर प्रबंधन' },
  { id: 'finance_net_payable', en: 'Net Payable', hi: 'शुद्ध देय राशि' },
  { id: 'finance_pending_settlement', en: 'Pending Settlement', hi: 'लंबित सेटलमेंट' },
  { id: 'finance_completed_settlement', en: 'Completed Settlement', hi: 'पूर्ण सेटलमेंट' },
  { id: 'finance_refunds', en: 'Refund Management', hi: 'रिफंड प्रबंधन' },
  { id: 'finance_transactions', en: 'Payment Transactions', hi: 'भुगतान लेनदेन' },
  { id: 'finance_bank_accounts', en: 'Bank Account Management', hi: 'बैंक खाता प्रबंधन' },
  { id: 'finance_payouts', en: 'Payout Management', hi: 'पेआउट प्रबंधन' },
  { id: 'finance_payout_history', en: 'Payout History', hi: 'पेआउट इतिहास' },
  { id: 'finance_ledger', en: 'Financial Ledger', hi: 'वित्तीय बहीखाता' },
  { id: 'finance_reports', en: 'Financial Reports', hi: 'वित्तीय रिपोर्ट' },
  { id: 'finance_settings', en: 'Finance Settings', hi: 'वित्त सेटिंग्स' },
];

const RANGE_OPTIONS = [
  { id: 'all', en: 'All Time', hi: 'सभी समय' },
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'yesterday', en: 'Yesterday', hi: 'कल' },
  { id: '7d', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: '30d', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'Current Month', hi: 'वर्तमान माह' },
  { id: 'prev_month', en: 'Previous Month', hi: 'पिछला माह' },
  { id: 'fy', en: 'Financial Year', hi: 'वित्तीय वर्ष' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
];

const REPORT_TYPES = [
  { id: 'gross_revenue', en: '1. Gross Revenue Report', hi: '1. सकल राजस्व रिपोर्ट' },
  { id: 'commission', en: '2. Platform Commission Report', hi: '2. प्लेटफ़ॉर्म कमीशन रिपोर्ट' },
  { id: 'tax_deduction', en: '3. Tax & Deduction Report', hi: '3. कर व कटौती रिपोर्ट' },
  { id: 'net_payable', en: '4. Net Payable Report', hi: '4. शुद्ध देय रिपोर्ट' },
  { id: 'settlement', en: '5. Settlement Report', hi: '5. सेटलमेंट रिपोर्ट' },
  { id: 'refund', en: '6. Refund Report', hi: '6. रिफंड रिपोर्ट' },
  { id: 'payment_transaction', en: '7. Payment Transaction Report', hi: '7. भुगतान लेनदेन रिपोर्ट' },
  { id: 'payout', en: '8. Payout Report', hi: '8. पेआउट रिपोर्ट' },
  { id: 'outstanding_receivables', en: '9. Outstanding Receivables Report', hi: '9. बकाया प्राप्य रिपोर्ट' },
  { id: 'financial_ledger', en: '10. Financial Ledger Report', hi: '10. वित्तीय बहीखाता रिपोर्ट' },
];

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDate(d?: string | Date | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

function StatusBadge({ status }: { status?: string }) {
  const s = (status || 'pending').toLowerCase();
  const cls =
    ['verified', 'successful', 'settled', 'reconciled', 'completed', 'approved', 'processed', 'posted'].includes(s)
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : ['failed', 'rejected', 'cancelled', 'reversed'].includes(s)
        ? 'bg-rose-50 text-rose-700 border-rose-200'
        : ['on_hold', 'reverification_required'].includes(s)
          ? 'bg-amber-50 text-amber-800 border-amber-200'
          : 'bg-blue-50 text-blue-700 border-blue-200';
  return (
    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border uppercase ${cls}`}>
      {s.replace(/_/g, ' ')}
    </span>
  );
}

export function WholesalerFinanceModule({
  mode,
  onNavigateTab,
  notify,
}: {
  mode: FinanceSubmenuMode;
  onNavigateTab: (next: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [range, setRange] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [page, setPage] = useState(1);

  const [settlementDetailId, setSettlementDetailId] = useState<string | null>(null);
  const [payoutModalSettlement, setPayoutModalSettlement] = useState<Record<string, unknown> | null>(null);
  const [payoutMethodChoice, setPayoutMethodChoice] = useState('manual_bank_transfer');
  const [bankForm, setBankForm] = useState({
    holderName: '',
    bankName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    branchName: '',
    accountType: 'current',
    isPrimary: true,
  });
  const [refundForm, setRefundForm] = useState({
    orderId: '',
    amountRupees: '',
    refundCategory: 'partial_refund',
    reason: '',
  });
  const [taxAdjForm, setTaxAdjForm] = useState({
    taxCategory: 'tds_withheld',
    direction: 'deduction',
    amountRupees: '',
    reason: '',
    flaggedForReview: false,
  });
  const [reportType, setReportType] = useState('gross_revenue');

  const queryParams = useMemo(() => {
    const p: Record<string, string | number> = { range, page, limit: 20 };
    if (range === 'custom' && fromDate) p.from = fromDate;
    if (range === 'custom' && toDate) p.to = toDate;
    if (search.trim()) p.search = search.trim();
    if (statusFilter !== 'all') p.status = statusFilter;
    if (methodFilter !== 'all') p.paymentMethod = methodFilter;
    return p;
  }, [range, fromDate, toDate, search, statusFilter, methodFilter, page]);

  const invalidateAllFinance = async () => {
    await qc.invalidateQueries({ queryKey: ['ws-finance'] });
    await qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
  };

  const downloadFile = async (path: string, filename: string) => {
    try {
      const sep = path.includes('?') ? '&' : '?';
      const qs = new URLSearchParams({
        range,
        ...(range === 'custom' && fromDate ? { from: fromDate } : {}),
        ...(range === 'custom' && toDate ? { to: toDate } : {}),
        ...(search.trim() ? { search: search.trim() } : {}),
      }).toString();
      const res = await fetch(`${api.defaults.baseURL}${path}${sep}${qs}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  // Primary queries
  const { data: dashData, isLoading: loadingDash, isError: dashError, refetch: refetchDash } = useQuery({
    queryKey: ['ws-finance', 'dashboard', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/dashboard', { params: queryParams })).data.data,
  });

  const { data: revData } = useQuery({
    queryKey: ['ws-finance', 'revenue', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/revenue', { params: queryParams })).data.data,
    enabled: mode === 'finance_revenue' || mode === 'finance_refunds',
  });

  const { data: commData } = useQuery({
    queryKey: ['ws-finance', 'commission', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/commission', { params: queryParams })).data.data,
    enabled: mode === 'finance_commission',
  });

  const { data: taxData } = useQuery({
    queryKey: ['ws-finance', 'taxes', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/taxes', { params: queryParams })).data.data,
    enabled: mode === 'finance_taxes',
  });

  const { data: netPayData } = useQuery({
    queryKey: ['ws-finance', 'net-payable', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/net-payable', { params: queryParams })).data.data,
    enabled: mode === 'finance_net_payable',
  });

  const settlementScope =
    mode === 'finance_pending_settlement'
      ? 'pending'
      : mode === 'finance_completed_settlement'
        ? 'completed'
        : 'all';

  const { data: settlements = [] } = useQuery({
    queryKey: ['ws-finance', 'settlements', settlementScope, queryParams],
    queryFn: async () =>
      (await api.get('/wholesaler/finance/settlements', { params: { ...queryParams, scope: settlementScope } })).data.data,
    enabled:
      mode === 'finance_pending_settlement' ||
      mode === 'finance_completed_settlement' ||
      mode === 'finance_payouts',
  });

  const { data: settlementDetail } = useQuery({
    queryKey: ['ws-finance', 'settlement-detail', settlementDetailId],
    queryFn: async () => (await api.get(`/wholesaler/finance/settlements/${settlementDetailId}`)).data.data,
    enabled: Boolean(settlementDetailId),
  });

  const { data: refunds = [] } = useQuery({
    queryKey: ['ws-finance', 'refunds', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/refunds', { params: queryParams })).data.data,
    enabled: mode === 'finance_refunds',
  });

  const { data: transactions = [] } = useQuery({
    queryKey: ['ws-finance', 'transactions', queryParams],
    queryFn: async () =>
      (
        await api.get('/wholesaler/finance/transactions', {
          params: { ...queryParams, method: methodFilter },
        })
      ).data.data,
    enabled: mode === 'finance_transactions',
  });

  const { data: bankAccounts = [] } = useQuery({
    queryKey: ['ws-finance', 'bank-accounts'],
    queryFn: async () => (await api.get('/wholesaler/finance/bank-accounts')).data.data,
    enabled: mode === 'finance_bank_accounts' || mode === 'finance_payouts' || mode === 'finance_pending_settlement',
  });

  const payoutScope = mode === 'finance_payout_history' ? 'history' : 'all';
  const { data: payoutData } = useQuery({
    queryKey: ['ws-finance', 'payouts', payoutScope, queryParams],
    queryFn: async () =>
      (await api.get('/wholesaler/finance/payouts', { params: { ...queryParams, scope: payoutScope } })).data.data,
    enabled: mode === 'finance_payouts' || mode === 'finance_payout_history',
  });

  const { data: ledgerData } = useQuery({
    queryKey: ['ws-finance', 'ledger', queryParams],
    queryFn: async () => (await api.get('/wholesaler/finance/ledger', { params: queryParams })).data.data,
    enabled: mode === 'finance_ledger',
  });

  const { data: reportPreview } = useQuery({
    queryKey: ['ws-finance', 'reports', reportType, range, fromDate, toDate],
    queryFn: async () =>
      (
        await api.get('/wholesaler/finance/reports', {
          params: { reportType, format: 'json', range, from: fromDate, to: toDate },
        })
      ).data.data,
    enabled: mode === 'finance_reports',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['ws-finance', 'settings'],
    queryFn: async () => (await api.get('/wholesaler/finance/settings')).data.data,
    enabled: mode === 'finance_settings',
  });

  const k = dashData?.kpis || {};
  const np = netPayData?.breakdown || dashData?.netPayableBreakdown || {};

  return (
    <div className="space-y-5">
      {/* Submenu Navigation Pills */}
      <div className="bg-white/90 backdrop-blur border border-slate-200/80 rounded-2xl p-2 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setPage(1);
                setStatusFilter('all');
                onNavigateTab(t.id);
              }}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                mode === t.id
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {isHindi ? t.hi : t.en}
            </button>
          ))}
        </div>
      </div>

      {/* Common Filter & Date Range Bar */}
      <div className="bg-white border border-slate-200 rounded-2xl p-3.5 shadow-xs flex flex-wrap items-center gap-2.5">
        <div className="flex flex-wrap gap-1">
          {RANGE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => {
                setRange(opt.id);
                setPage(1);
              }}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors ${
                range === opt.id ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {isHindi ? opt.hi : opt.en}
            </button>
          ))}
        </div>
        {range === 'custom' && (
          <div className="flex items-center gap-1.5 text-xs">
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-8 px-2 border rounded-lg" />
            <span>–</span>
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-8 px-2 border rounded-lg" />
          </div>
        )}
        <div className="flex-1 min-w-[200px] relative">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={isHindi ? 'ऑर्डर, चालान, UTR, संदर्भ खोजें...' : 'Search Order #, Invoice, UTR, Ref...'}
            className="w-full h-8 pl-8 pr-3 text-xs border border-slate-200 rounded-xl bg-slate-50/70"
          />
        </div>
        <button
          type="button"
          onClick={() => refetchDash()}
          className="h-8 px-3 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          {isHindi ? 'रीफ़्रेश' : 'Refresh'}
        </button>
      </div>

      {dashError && (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 font-bold flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          {isHindi ? 'वित्तीय डेटा लोड करने में त्रुटि हुई।' : 'Unable to load financial data from backend.'}
        </div>
      )}

      {/* 1. FINANCE DASHBOARD */}
      {mode === 'finance_dashboard' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {[
              { labelEn: 'Gross Revenue (Ex-Tax)', labelHi: 'सकल राजस्व (कर-रहित)', val: fmtInr(k.grossRevenuePaise), sub: isHindi ? 'लेखांकन नीति अनुसार मान्यता प्राप्त बिक्री' : `Policy: ${dashData?.settings?.accountingBasis || 'delivered_orders'}`, tone: 'from-blue-600 to-indigo-600 text-white' },
              { labelEn: 'Total Orders Value (GMV)', labelHi: 'कुल ऑर्डर मूल्य', val: fmtInr(k.totalOrdersValuePaise), sub: isHindi ? 'कर व डिलीवरी सहित गैर-रद्द ऑर्डर' : 'Non-cancelled total order value', tone: 'bg-white text-slate-900 border-slate-200' },
              { labelEn: 'Platform Commission', labelHi: 'प्लेटफ़ॉर्म कमीशन', val: fmtInr(k.platformCommissionPaise), sub: isHindi ? 'सक्रिय नियम/अनुबंध अनुसार' : 'By configured B2B commission rules', tone: 'bg-white text-amber-800 border-amber-200' },
              { labelEn: 'Applicable Taxes', labelHi: 'लागू कर व कटौती', val: fmtInr(k.applicableTaxesPaise), sub: `GST on Inv: ${fmtInr(k.invoiceOutputGstPaise)} (Statutory)`, tone: 'bg-white text-slate-900 border-slate-200' },
              { labelEn: 'Other Deductions', labelHi: 'अन्य अधिकृत कटौती', val: fmtInr(k.otherAuthorizedDeductionsPaise), sub: isHindi ? 'अनुमोदित कर/शुल्क समायोजन' : 'Approved tax & charge adjustments', tone: 'bg-white text-slate-900 border-slate-200' },
              { labelEn: 'Net Payable', labelHi: 'शुद्ध देय राशि', val: fmtInr(k.netPayablePaise), sub: isHindi ? 'कमीशन, कर व रिफंड के बाद' : 'After commission, tax & refunds', tone: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
              { labelEn: 'Pending Settlement', labelHi: 'लंबित सेटलमेंट', val: fmtInr(k.pendingSettlementPaise), sub: `${dashData?.counts?.pendingSettlementCount || 0} batch(es)`, tone: 'bg-amber-50 text-amber-900 border-amber-200' },
              { labelEn: 'Completed Settlement', labelHi: 'पूर्ण सेटलमेंट', val: fmtInr(k.completedSettlementPaise), sub: isHindi ? 'सत्यापित UTR निपटान' : 'Settled & reconciled batches', tone: 'bg-white text-emerald-800 border-slate-200' },
              { labelEn: 'Refund Amount', labelHi: 'रिफंड राशि', val: fmtInr(k.refundAmountPaise), sub: `Pending review: ${fmtInr(k.pendingRefundAmountPaise)}`, tone: 'bg-white text-rose-700 border-rose-200' },
              { labelEn: 'Total Payments Received', labelHi: 'कुल प्राप्त भुगतान', val: fmtInr(k.totalPaymentsReceivedPaise), sub: `Credit excl: ${fmtInr(k.creditSalesExcludedPaise)}`, tone: 'bg-white text-blue-900 border-blue-200' },
              { labelEn: 'Failed Transactions', labelHi: 'विफल लेनदेन', val: `${k.failedTransactionsCount || 0} (${fmtInr(k.failedTransactionsPaise)})`, sub: isHindi ? 'असफल गेटवे प्रयास' : 'Declined/failed gateway attempts', tone: 'bg-white text-rose-700 border-slate-200' },
              { labelEn: 'Processing Transactions', labelHi: 'प्रक्रियाधीन लेनदेन', val: `${k.processingTransactionsCount || 0} (${fmtInr(k.processingTransactionsPaise)})`, sub: isHindi ? 'गेटवे पुष्टि प्रतीक्षित' : 'Awaiting gateway confirmation', tone: 'bg-white text-amber-700 border-slate-200' },
              { labelEn: 'Available Settlement Balance', labelHi: 'उपलब्ध सेटलमेंट शेष', val: fmtInr(k.availableSettlementBalancePaise), sub: isHindi ? 'पेआउट या नए बैच हेतु पात्र' : 'Eligible for batch or payout', tone: 'bg-indigo-50 text-indigo-900 border-indigo-200' },
              { labelEn: 'Total Payouts', labelHi: 'कुल पेआउट', val: fmtInr(k.totalPayoutsPaise), sub: isHindi ? 'बैंक खाते में पूर्ण भुगतान' : 'Completed bank transfers', tone: 'bg-white text-slate-900 border-slate-200' },
              { labelEn: 'Last Payout Amount', labelHi: 'अंतिम पेआउट राशि', val: fmtInr(k.lastPayoutAmountPaise), sub: fmtDate(k.lastPayoutDate), tone: 'bg-white text-slate-900 border-slate-200' },
              { labelEn: 'Next Scheduled Settlement', labelHi: 'अगला निर्धारित सेटलमेंट', val: k.nextScheduledSettlementDate ? fmtDate(k.nextScheduledSettlementDate) : isHindi ? 'स्वचालित बंद / मैनुअल' : 'On Demand / Cycle', sub: `Cycle: ${dashData?.settings?.settlementCycleDays || 7}d`, tone: 'bg-white text-slate-900 border-slate-200' },
            ].map((c, idx) => (
              <div
                key={idx}
                className={`rounded-2xl p-4 border shadow-xs ${c.tone.startsWith('from-') ? `bg-gradient-to-br ${c.tone} border-transparent` : c.tone}`}
              >
                <div className="text-[11px] font-bold opacity-80">{isHindi ? c.labelHi : c.labelEn}</div>
                <div className="text-lg font-black mt-1 tracking-tight">{loadingDash ? '...' : c.val}</div>
                <div className="text-[10px] opacity-75 mt-1">{c.sub}</div>
              </div>
            ))}
          </div>

          <div className="grid lg:grid-cols-2 gap-4">
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <Landmark className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'प्राथमिक बैंक और सेटलमेंट तैयारी' : 'Primary Bank & Settlement Readiness'}
                </h3>
                <button type="button" onClick={() => onNavigateTab('finance_bank_accounts')} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'बैंक प्रबंधित करें' : 'Manage Banks →'}
                </button>
              </div>
              {dashData?.primaryBank ? (
                <div className="p-3 rounded-xl bg-slate-50 border flex items-center justify-between text-xs">
                  <div>
                    <div className="font-black text-slate-900">{dashData.primaryBank.bankName} · {dashData.primaryBank.accountNumberMasked}</div>
                    <div className="text-slate-600">IFSC {dashData.primaryBank.ifscCode} · {dashData.primaryBank.holderName}</div>
                  </div>
                  <StatusBadge status={dashData.primaryBank.verificationStatus} />
                </div>
              ) : (
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800 font-bold">
                  {isHindi ? 'कोई प्राथमिक बैंक खाता पंजीकृत नहीं है।' : 'No primary payout bank account configured yet.'}
                </div>
              )}

              <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs space-y-1">
                <div className="font-black text-blue-900">
                  {isHindi ? 'नया सेटलमेंट बैच गणना' : 'Calculate Settlement Batch'}
                </div>
                <p className="text-slate-700">
                  {isHindi ? 'नए बैच हेतु पात्र शुद्ध राशि:' : 'Unbatched eligible net payable:'}{' '}
                  <b>{fmtInr(np.availableForNewSettlementPaise)}</b> ({(np.eligibleOrderIds || []).length} orders)
                </p>
                <button
                  type="button"
                  disabled={!(np.eligibleOrderIds || []).length}
                  onClick={async () => {
                    try {
                      const res = await api.post('/wholesaler/finance/settlements/calculate', {});
                      await invalidateAllFinance();
                      notify(res.data.message);
                      onNavigateTab('finance_pending_settlement');
                    } catch (err) {
                      notify(getApiError(err));
                    }
                  }}
                  className="mt-2 px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold disabled:opacity-40"
                >
                  {isHindi ? 'सेटलमेंट बैच बनाएँ' : 'Calculate & Create Pending Settlement'}
                </button>
              </div>
            </div>

            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                  <ReceiptIndianRupee className="w-4 h-4 text-emerald-600" />
                  {isHindi ? 'हाल के ऑर्डर और नकद संग्रह' : 'Recent Orders vs. Cash Collection'}
                </h3>
                <button type="button" onClick={() => onNavigateTab('finance_revenue')} className="text-xs font-bold text-blue-600 hover:underline">
                  {isHindi ? 'सभी देखें' : 'View All →'}
                </button>
              </div>
              <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
                {(dashData?.recentOrders || []).length === 0 ? (
                  <p className="text-slate-500">{isHindi ? 'कोई रिकॉर्ड नहीं।' : 'No matching financial orders.'}</p>
                ) : (
                  (dashData?.recentOrders || []).map((r: Record<string, unknown>) => (
                    <div key={String(r.orderId)} className="p-2.5 rounded-xl border flex justify-between items-center">
                      <div>
                        <div className="font-black text-slate-900">{String(r.orderNumber)} · {String(r.retailerName)}</div>
                        <div className="text-[11px] text-slate-500">
                          {r.isSupplierCreditOrder ? 'Supplier Credit (Excl. cash)' : `Cash Verified: ${fmtInr(Number(r.verifiedPaidPaise))}`}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold">{fmtInr(Number(r.grossOrderValuePaise))}</div>
                        <StatusBadge status={String(r.paymentStatus)} />
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 2. GROSS REVENUE MANAGEMENT */}
      {mode === 'finance_revenue' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900">{isHindi ? 'सकल राजस्व और नकद संग्रह विभाजन' : 'Gross Revenue vs. Order Value & Cash Collection'}</h2>
              <p className="text-xs text-slate-500">
                {isHindi ? 'रद्द ऑर्डर और दोहरे डिस्पैच शामिल नहीं किए गए हैं।' : `Basis: ${revData?.summary?.accountingBasis || 'delivered_orders'} · Zero duplicate counting across split dispatches.`}
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/revenue?export=csv', 'gross-revenue.csv')} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><Download className="w-3.5 h-3.5" /> CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/revenue?export=xlsx', 'gross-revenue.xlsx')} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border"><b>Total Orders Value:</b><div className="text-sm font-black mt-0.5">{fmtInr(revData?.summary?.totalOrdersValuePaise)}</div></div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200"><b>Recognized Revenue (Ex-Tax):</b><div className="text-sm font-black mt-0.5 text-blue-900">{fmtInr(revData?.summary?.grossRevenuePaise)}</div></div>
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200"><b>Verified Cash Collected:</b><div className="text-sm font-black mt-0.5 text-emerald-900">{fmtInr(revData?.summary?.totalPaymentsReceivedPaise)}</div></div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200"><b>Supplier Credit Excluded:</b><div className="text-sm font-black mt-0.5 text-amber-900">{fmtInr(revData?.summary?.creditSalesExcludedPaise)}</div></div>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-left">
              <thead className="border-b text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="py-2 pr-3">Order / Invoice</th>
                  <th className="pr-3">Retailer</th>
                  <th className="pr-3">Order Date</th>
                  <th className="pr-3">Taxable (Ex-Tax)</th>
                  <th className="pr-3">GST</th>
                  <th className="pr-3">Delivery / Disc</th>
                  <th className="pr-3">Refunds</th>
                  <th className="pr-3">Gross Order Value</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(revData?.rows || []).map((r: Record<string, unknown>) => (
                  <tr key={String(r.orderId)}>
                    <td className="py-2.5 pr-3 font-black text-slate-900">
                      {String(r.orderNumber)}
                      <div className="text-[11px] font-normal text-blue-600">{String(r.invoiceNumber || 'No Invoice')}</div>
                    </td>
                    <td className="pr-3">{String(r.retailerName)}</td>
                    <td className="pr-3">{fmtDate(String(r.orderDate))}</td>
                    <td className="pr-3 font-bold">{fmtInr(Number(r.exTaxSalesPaise))}</td>
                    <td className="pr-3">{fmtInr(Number(r.gstAmountPaise))}</td>
                    <td className="pr-3">+{fmtInr(Number(r.deliveryChargesPaise))} / -{fmtInr(Number(r.discountPaise))}</td>
                    <td className="pr-3 text-rose-700">{fmtInr(Number(r.refundsPaise))}</td>
                    <td className="pr-3 font-black">{fmtInr(Number(r.grossOrderValuePaise))}</td>
                    <td><StatusBadge status={String(r.orderStatus)} /> <StatusBadge status={String(r.paymentStatus)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. PLATFORM COMMISSION */}
      {mode === 'finance_commission' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900">{isHindi ? 'प्लेटफ़ॉर्म कमीशन और नियम इतिहास' : 'Platform Commission Ledger & Active B2B Rules'}</h2>
              <p className="text-xs text-slate-500">{isHindi ? 'कमीशन नियम संस्करण, छूट और रिवर्सल सहित।' : 'Calculated from configured rules & contracts; historical snapshots preserved.'}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/commission?export=csv', 'commission-report.csv')} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><Download className="w-3.5 h-3.5" /> CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/commission?export=xlsx', 'commission-report.xlsx')} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
            </div>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200"><b>Total Commission:</b><div className="text-sm font-black mt-0.5">{fmtInr(commData?.summary?.totalCommissionPaise)}</div></div>
            <div className="p-3 rounded-xl bg-slate-50 border"><b>Earned / Eligible:</b><div className="text-sm font-black mt-0.5 text-emerald-700">{fmtInr(commData?.summary?.earnedCommissionPaise)}</div></div>
            <div className="p-3 rounded-xl bg-slate-50 border"><b>Pending Recognition:</b><div className="text-sm font-black mt-0.5 text-blue-700">{fmtInr(commData?.summary?.pendingCommissionPaise)}</div></div>
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200"><b>Reversed Commission:</b><div className="text-sm font-black mt-0.5 text-rose-700">{fmtInr(commData?.summary?.reversedCommissionPaise)}</div></div>
          </div>

          <div className="overflow-x-auto text-xs">
            <table className="w-full text-left">
              <thead className="border-b text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="py-2 pr-3">Ref / Order #</th>
                  <th className="pr-3">Retailer</th>
                  <th className="pr-3">Gross Value</th>
                  <th className="pr-3">Rule & Rate</th>
                  <th className="pr-3">Net Commission</th>
                  <th className="pr-3">Tax on Comm</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(commData?.rows || []).map((c: Record<string, unknown>) => (
                  <tr key={String(c._id)}>
                    <td className="py-2 pr-3 font-black">{String(c.commissionRef)}<div className="text-[11px] font-normal text-slate-500">{String(c.orderNumber)}</div></td>
                    <td className="pr-3">{String(c.retailerName)}</td>
                    <td className="pr-3">{fmtInr(Number(c.grossOrderValuePaise))}</td>
                    <td className="pr-3">{String(c.ruleCode)} v{String(c.ruleVersion)} ({Number(c.rateBps) ? `${(Number(c.rateBps) / 100).toFixed(2)}%` : fmtInr(Number(c.fixedPaise))})</td>
                    <td className="pr-3 font-black text-amber-700">{fmtInr(Number(c.netCommissionPaise))}</td>
                    <td className="pr-3">{fmtInr(Number(c.commissionTaxPaise))}</td>
                    <td><StatusBadge status={String(c.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 4. TAX MANAGEMENT */}
      {mode === 'finance_taxes' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'लागू कर और कटौती विवरण' : 'Applicable Taxes, Commission GST & Statutory Deductions'}</h2>
            <p className="text-xs text-blue-800 bg-blue-50 border border-blue-200 rounded-xl p-2.5 font-semibold">
              {taxData?.note || 'Invoice Output GST is separated strictly as statutory liability and never counted as platform revenue.'}
            </p>
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
              <div className="p-3 rounded-xl border bg-slate-50"><b>Invoice Output GST:</b><div className="text-sm font-black mt-0.5">{fmtInr(taxData?.invoiceOutputGstPaise)}</div><div className="text-[10px] text-slate-500">CGST {fmtInr(taxData?.cgstPaise)} · SGST {fmtInr(taxData?.sgstPaise)} · IGST {fmtInr(taxData?.igstPaise)}</div></div>
              <div className="p-3 rounded-xl border bg-slate-50"><b>GST on Commission:</b><div className="text-sm font-black mt-0.5">{fmtInr(taxData?.commissionTaxPaise)}</div><div className="text-[10px] text-slate-500">Rate: {((taxData?.taxConfig?.commissionGstBps || 0) / 100).toFixed(2)}%</div></div>
              <div className="p-3 rounded-xl border bg-slate-50"><b>TDS Withheld:</b><div className="text-sm font-black mt-0.5">{fmtInr(taxData?.tdsWithheldPaise)}</div><div className="text-[10px] text-slate-500">Rate: {((taxData?.taxConfig?.tdsRateBps || 0) / 100).toFixed(2)}%</div></div>
              <div className="p-3 rounded-xl border bg-slate-50"><b>TCS Collected:</b><div className="text-sm font-black mt-0.5">{fmtInr(taxData?.tcsCollectedPaise)}</div><div className="text-[10px] text-slate-500">Rate: {((taxData?.taxConfig?.tcsRateBps || 0) / 100).toFixed(2)}%</div></div>
              <div className="p-3 rounded-xl border bg-amber-50 border-amber-200"><b>Credit/Debit Tax Net:</b><div className="text-sm font-black mt-0.5">-{fmtInr(taxData?.creditNoteTaxReversedPaise)} / +{fmtInr(taxData?.debitNoteTaxAddedPaise)}</div></div>
            </div>

            {(taxData?.rows || []).length > 0 && (
              <div className="space-y-2 text-xs">
                <h3 className="font-black text-amber-800">{isHindi ? 'समीक्षा हेतु चिन्हित कर प्रविष्टियाँ' : 'Flagged Tax Review Items'}</h3>
                {(taxData.rows || []).map((f: Record<string, unknown>) => (
                  <div key={String(f.flagId)} className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 flex justify-between items-center">
                    <span><b>{String(f.flagId)}</b>: {String(f.message)}</span>
                    <StatusBadge status="review_required" />
                  </div>
                ))}
              </div>
            )}

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/wholesaler/finance/taxes/adjustments', {
                    taxCategory: taxAdjForm.taxCategory,
                    direction: taxAdjForm.direction,
                    amountPaise: Math.round(Number(taxAdjForm.amountRupees || 0) * 100),
                    reason: taxAdjForm.reason,
                    flaggedForReview: taxAdjForm.flaggedForReview,
                  });
                  setTaxAdjForm({ taxCategory: 'tds_withheld', direction: 'deduction', amountRupees: '', reason: '', flaggedForReview: false });
                  await invalidateAllFinance();
                  notify('Tax adjustment submitted for authorized approval');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-5 gap-2.5 pt-2 border-t text-xs items-end"
            >
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'कर श्रेणी' : 'Tax Category'}</label>
                <select value={taxAdjForm.taxCategory} onChange={(e) => setTaxAdjForm({ ...taxAdjForm, taxCategory: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                  <option value="tds_withheld">TDS Withheld</option>
                  <option value="tcs_collected">TCS Collected</option>
                  <option value="commission_gst">Commission GST</option>
                  <option value="tax_reversal">Tax Reversal</option>
                  <option value="other_deduction">Other Statutory Deduction</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'प्रभाव' : 'Effect'}</label>
                <select value={taxAdjForm.direction} onChange={(e) => setTaxAdjForm({ ...taxAdjForm, direction: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                  <option value="deduction">Deduction</option>
                  <option value="credit_reversal">Credit / Reversal</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'राशि (₹)' : 'Amount (₹)'}</label>
                <input type="number" min="0" step="0.01" required value={taxAdjForm.amountRupees} onChange={(e) => setTaxAdjForm({ ...taxAdjForm, amountRupees: e.target.value })} className="w-full h-9 px-2.5 border rounded-xl" />
              </div>
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'कारण' : 'Adjustment Reason'}</label>
                <input required value={taxAdjForm.reason} onChange={(e) => setTaxAdjForm({ ...taxAdjForm, reason: e.target.value })} className="w-full h-9 px-2.5 border rounded-xl" />
              </div>
              <button type="submit" className="h-9 px-3 rounded-xl bg-blue-600 text-white font-bold">
                {isHindi ? 'समायोजन अनुरोध' : 'Request Tax Adjustment'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* 5. NET PAYABLE CALCULATION */}
      {mode === 'finance_net_payable' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900">{isHindi ? 'शुद्ध देय गणना इंजन' : 'Transparent Net Payable Calculation Engine'}</h2>
              <p className="text-xs text-slate-500">
                {isHindi ? 'क्रेडिट बकाया व असत्यापित भुगतान नकद सेटलमेंट में शामिल नहीं हैं।' : 'Excludes unverified payments and unpaid Udhaar/credit orders; never double-subtracts refunds or GST.'}
              </p>
            </div>
            <button
              type="button"
              disabled={!(np.eligibleOrderIds || []).length}
              onClick={async () => {
                try {
                  const res = await api.post('/wholesaler/finance/settlements/calculate', {});
                  await invalidateAllFinance();
                  notify(res.data.message);
                  onNavigateTab('finance_pending_settlement');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold disabled:opacity-40"
            >
              {isHindi ? 'नया सेटलमेंट बैच बनाएँ' : 'Lock Immutable Settlement Snapshot'}
            </button>
          </div>

          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div className="p-4 rounded-2xl border bg-slate-50/70 space-y-2">
              <div className="flex justify-between"><span>Eligible Gross Amount (Cash/Gateway Delivered):</span><b>{fmtInr(np.eligibleGrossAmountPaise)}</b></div>
              <div className="flex justify-between text-slate-500 pl-3"><span>• Ex-Tax Goods + Delivery:</span><span>{fmtInr((np.eligibleExTaxSalesPaise || 0) + (np.eligibleDeliveryPaise || 0))}</span></div>
              <div className="flex justify-between text-slate-500 pl-3"><span>• Invoice GST Collected:</span><span>{fmtInr(np.eligibleInvoiceGstPaise)}</span></div>
              <div className="flex justify-between text-rose-700"><span>Less: Platform Commission:</span><b>-{fmtInr(np.platformCommissionPaise)}</b></div>
              <div className="flex justify-between text-rose-700"><span>Less: Applicable Commission Taxes:</span><b>-{fmtInr(np.commissionTaxPaise)}</b></div>
              <div className="flex justify-between text-rose-700"><span>Less: TDS & TCS Withheld:</span><b>-{fmtInr((np.tdsDeductionsPaise || 0) + (np.tcsDeductionsPaise || 0))}</b></div>
              <div className="flex justify-between text-rose-700"><span>Less: Other Authorized Deductions:</span><b>-{fmtInr(np.otherAuthorizedDeductionsPaise)}</b></div>
              <div className="flex justify-between text-rose-700"><span>Less: Refund Adjustments (No Double Deduction):</span><b>-{fmtInr(np.refundAdjustmentsPaise)}</b></div>
              <div className="flex justify-between text-emerald-700"><span>Plus: Previous Settlement Adjustments:</span><b>+{fmtInr(np.previousSettlementAdjustmentsPaise)}</b></div>
              <div className="border-t pt-2 flex justify-between text-sm font-black text-emerald-800"><span>Net Payable Amount:</span><span>{fmtInr(np.netPayablePaise)}</span></div>
            </div>
            <div className="p-4 rounded-2xl border bg-indigo-50/70 space-y-2">
              <div className="font-black text-indigo-900 text-sm">{isHindi ? 'बहिष्करण और सुरक्षा जांच' : 'Settlement Guards & Exclusions'}</div>
              <div className="flex justify-between"><span>Supplier Credit Outstanding Excluded:</span><b>{fmtInr(netPayData?.excludedSummary?.creditSalesExcludedPaise)}</b></div>
              <div className="flex justify-between"><span>Unverified Gateway Payments Excluded:</span><b>{fmtInr(netPayData?.excludedSummary?.unverifiedPaymentsExcludedPaise)}</b></div>
              <div className="flex justify-between"><span>Already Batched / Settled Net:</span><b>{fmtInr(np.alreadySettledNetPaise)}</b></div>
              <div className="border-t pt-2 flex justify-between text-sm font-black text-indigo-900"><span>Available for New Settlement Batch:</span><span>{fmtInr(np.availableForNewSettlementPaise)}</span></div>
            </div>
          </div>
        </div>
      )}

      {/* 6 & 7. PENDING SETTLEMENT & COMPLETED SETTLEMENT */}
      {(mode === 'finance_pending_settlement' || mode === 'finance_completed_settlement') && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-base font-black text-slate-900">
              {mode === 'finance_pending_settlement'
                ? isHindi ? 'लंबित सेटलमेंट बैच' : 'Pending Settlements & Approvals'
                : isHindi ? 'पूर्ण सेटलमेंट स्टेटमेंट' : 'Completed & Reconciled Settlements'}
            </h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile(`/wholesaler/finance/settlements?scope=${settlementScope}&export=csv`, `settlements-${settlementScope}.csv`)} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><Download className="w-3.5 h-3.5" /> CSV</button>
              <button type="button" onClick={() => downloadFile(`/wholesaler/finance/settlements?scope=${settlementScope}&export=xlsx`, `settlements-${settlementScope}.xlsx`)} className="px-3 py-1.5 rounded-xl border text-xs font-bold flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
            </div>
          </div>

          {(settlements as Array<Record<string, unknown>>).length === 0 ? (
            <p className="text-xs text-slate-500 py-6 text-center">{isHindi ? 'कोई सेटलमेंट रिकॉर्ड नहीं मिला।' : 'No matching settlements found.'}</p>
          ) : (
            <div className="space-y-3 text-xs">
              {(settlements as Array<Record<string, unknown>>).map((s) => (
                <div key={String(s._id)} className="p-4 rounded-2xl border border-slate-200 flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-sm text-blue-700 font-mono">{String(s.settlementRef)}</span>
                      <StatusBadge status={String(s.status)} />
                      {Boolean(s.approvalStatus) && <StatusBadge status={String(s.approvalStatus)} />}
                    </div>
                    <div className="text-slate-600 mt-1">
                      Gross {fmtInr(Number(s.grossPaise))} · Commission -{fmtInr(Number(s.platformFeePaise))} · Taxes/Ded -{fmtInr(Number(s.commissionTaxPaise || 0) + Number(s.taxDeductionPaise || 0))} · Refunds -{fmtInr(Number(s.refundDeductionPaise))} · <b>Net Payable {fmtInr(Number(s.netPayablePaise))}</b>
                    </div>
                    <div className="text-[11px] text-slate-500 mt-0.5">
                      Bank: {String(s.bankAccountMasked || 'Unassigned')} {s.utrNumber ? `· UTR: ${String(s.utrNumber)}` : ''} · Orders: {String(s.ordersCount || 0)}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" onClick={() => setSettlementDetailId(String(s._id))} className="px-2.5 py-1.5 rounded-xl border font-bold flex items-center gap-1"><Eye className="w-3.5 h-3.5" /> Details</button>
                    <button type="button" onClick={() => downloadFile(`/wholesaler/finance/settlements/${s._id}/pdf`, `settlement-${s.settlementRef}.pdf`)} className="px-2.5 py-1.5 rounded-xl border font-bold flex items-center gap-1"><Download className="w-3.5 h-3.5" /> PDF</button>
                    {mode === 'finance_pending_settlement' && s.approvalStatus !== 'approved' && s.status === 'pending' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.post(`/wholesaler/finance/settlements/${s._id}/approve`, {});
                            await invalidateAllFinance();
                            notify('Settlement approved');
                          } catch (err) {
                            notify(getApiError(err));
                          }
                        }}
                        className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold"
                      >
                        Approve
                      </button>
                    )}
                    {mode === 'finance_pending_settlement' && s.approvalStatus === 'approved' && ['pending', 'failed'].includes(String(s.status)) && (
                      <button
                        type="button"
                        onClick={() => setPayoutModalSettlement(s)}
                        className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold"
                      >
                        Initiate Payout
                      </button>
                    )}
                    {mode === 'finance_pending_settlement' && s.status === 'pending' && (
                      <button
                        type="button"
                        onClick={async () => {
                          const reason = window.prompt('Enter compliance hold reason:');
                          if (!reason) return;
                          try {
                            await api.post(`/wholesaler/finance/settlements/${s._id}/hold`, { reason });
                            await invalidateAllFinance();
                            notify('Settlement placed on hold');
                          } catch (err) {
                            notify(getApiError(err));
                          }
                        }}
                        className="px-2.5 py-1.5 rounded-xl border border-amber-300 text-amber-800 font-bold"
                      >
                        Hold
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 8. REFUND MANAGEMENT */}
      {mode === 'finance_refunds' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'नया रिफंड अनुरोध दर्ज करें' : 'Initiate Refund Against Verified Paid Order'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/wholesaler/finance/refunds', {
                    orderId: refundForm.orderId,
                    amountPaise: Math.round(Number(refundForm.amountRupees || 0) * 100),
                    refundCategory: refundForm.refundCategory,
                    reason: refundForm.reason,
                  });
                  setRefundForm({ orderId: '', amountRupees: '', refundCategory: 'partial_refund', reason: '' });
                  await invalidateAllFinance();
                  notify('Refund request submitted for verification');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-5 gap-2.5 items-end"
            >
              <div>
                <label className="block font-bold mb-1">Order</label>
                <select required value={refundForm.orderId} onChange={(e) => setRefundForm({ ...refundForm, orderId: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                  <option value="">Select Verified Paid Order...</option>
                  {(revData?.rows || [])
                    .filter((r: Record<string, unknown>) => Number(r.verifiedPaidPaise) > 0)
                    .map((r: Record<string, unknown>) => (
                      <option key={String(r.orderId)} value={String(r.orderId)}>
                        {String(r.orderNumber)} (Paid {fmtInr(Number(r.verifiedPaidPaise))})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Type</label>
                <select value={refundForm.refundCategory} onChange={(e) => setRefundForm({ ...refundForm, refundCategory: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                  <option value="partial_refund">Partial Refund</option>
                  <option value="full_refund">Full Refund</option>
                  <option value="approved_return_refund">Approved Return Refund</option>
                  <option value="cancelled_order_refund">Cancelled Order Refund</option>
                  <option value="duplicate_payment_refund">Duplicate Payment</option>
                  <option value="manual_adjustment">Manual Adjustment</option>
                </select>
              </div>
              <div>
                <label className="block font-bold mb-1">Amount (₹)</label>
                <input required type="number" min="1" step="0.01" value={refundForm.amountRupees} onChange={(e) => setRefundForm({ ...refundForm, amountRupees: e.target.value })} className="w-full h-9 px-2.5 border rounded-xl" />
              </div>
              <div>
                <label className="block font-bold mb-1">Reason</label>
                <input required minLength={5} value={refundForm.reason} onChange={(e) => setRefundForm({ ...refundForm, reason: e.target.value })} className="w-full h-9 px-2.5 border rounded-xl" />
              </div>
              <button type="submit" className="h-9 px-3 rounded-xl bg-rose-600 text-white font-bold">Request Refund</button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-black text-slate-900">{isHindi ? 'रिफंड कार्यप्रवाह और क्रेडिट नोट समन्वय' : 'Refund Workflow & Gateway Reconciliation'}</h3>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/refunds?export=csv', 'refunds.csv')} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
            </div>
            {(refunds as Array<Record<string, unknown>>).map((r) => (
              <div key={String(r._id)} className="p-3.5 rounded-2xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-black font-mono text-rose-700">{String(r.refundRef)}</span>
                    <StatusBadge status={String(r.status)} />
                    {Boolean(r.creditNoteNumber) && <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold">CN: {String(r.creditNoteNumber)}</span>}
                  </div>
                  <div className="text-slate-600 mt-1">
                    Order {String(r.orderNumber)} · {String(r.retailerName)} · Payment {String(r.originalPaymentRef)} · <b>{fmtInr(Number(r.amountPaise))}</b>
                    {r.gatewayRefundId ? ` · GW Ref: ${String(r.gatewayRefundId)}` : ''}
                  </div>
                </div>
                <div className="flex gap-1.5">
                  {r.status === 'requested' && (
                    <button type="button" onClick={async () => { await api.post(`/wholesaler/finance/refunds/${r._id}/transition`, { status: 'approved' }); await invalidateAllFinance(); }} className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold">Approve</button>
                  )}
                  {r.status === 'approved' && (
                    <button type="button" onClick={async () => { await api.post(`/wholesaler/finance/refunds/${r._id}/transition`, { status: 'processed' }); await invalidateAllFinance(); notify('Refund reconciled via gateway'); }} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold">Process Gateway Refund</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 9. PAYMENT TRANSACTIONS */}
      {mode === 'finance_transactions' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'भुगतान लेनदेन विवरण' : 'Payment Transactions & Gateway Verification'}</h2>
            <div className="flex gap-2 items-center">
              <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className="h-8 px-2 border rounded-lg bg-white">
                <option value="all">All Methods</option>
                <option value="upi">UPI</option>
                <option value="netbanking">Bank Transfer / Netbanking</option>
                <option value="cash">Cash</option>
                <option value="card">Card</option>
                <option value="gateway">Online Gateway</option>
              </select>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/transactions?export=csv', 'transactions.csv')} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="py-2 pr-3">Transaction ID</th>
                  <th className="pr-3">Order / Invoice</th>
                  <th className="pr-3">Retailer</th>
                  <th className="pr-3">Method & UTR</th>
                  <th className="pr-3">Amount</th>
                  <th className="pr-3">Verification</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(transactions as Array<Record<string, unknown>>).map((t) => (
                  <tr key={String(t._id)}>
                    <td className="py-2 pr-3 font-mono font-bold text-blue-700">{String(t.transactionId)}</td>
                    <td className="pr-3">{String(t.orderNumber)}<div className="text-[11px] text-slate-500">{String(t.invoiceNumber)}</div></td>
                    <td className="pr-3">{String(t.retailerName)}</td>
                    <td className="pr-3 uppercase">{String(t.paymentMethod)}<div className="text-[11px] text-slate-500">{String(t.utrNumber)}</div></td>
                    <td className="pr-3 font-black">{fmtInr(Number(t.amountPaise))}</td>
                    <td className="pr-3"><StatusBadge status={String(t.verificationStatus)} /></td>
                    <td><StatusBadge status={String(t.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 10. BANK ACCOUNT MANAGEMENT */}
      {mode === 'finance_bank_accounts' && (
        <div className="space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
              {isHindi ? 'एन्क्रिप्टेड पेआउट बैंक खाता जोड़ें' : 'Add AES-256 Encrypted Payout Bank Account'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await api.post('/wholesaler/finance/bank-accounts', bankForm);
                  setBankForm({ holderName: '', bankName: '', accountNumber: '', confirmAccountNumber: '', ifscCode: '', branchName: '', accountType: 'current', isPrimary: true });
                  await invalidateAllFinance();
                  notify(res.data.message);
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-4 gap-2.5 items-end"
            >
              <input required placeholder="Account Holder Name" value={bankForm.holderName} onChange={(e) => setBankForm({ ...bankForm, holderName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required placeholder="Bank Name" value={bankForm.bankName} onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required type="password" placeholder="Account Number" value={bankForm.accountNumber} onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required type="text" placeholder="Confirm Account Number" value={bankForm.confirmAccountNumber} onChange={(e) => setBankForm({ ...bankForm, confirmAccountNumber: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required placeholder="IFSC Code (e.g. SBIN0001234)" value={bankForm.ifscCode} onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase() })} className="h-9 px-3 border rounded-xl uppercase" />
              <input placeholder="Branch Name" value={bankForm.branchName} onChange={(e) => setBankForm({ ...bankForm, branchName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <select value={bankForm.accountType} onChange={(e) => setBankForm({ ...bankForm, accountType: e.target.value })} className="h-9 px-2 border rounded-xl bg-white">
                <option value="current">Current Account</option>
                <option value="savings">Savings Account</option>
                <option value="od_cc">OD / CC Account</option>
              </select>
              <button type="submit" className="h-9 px-3 rounded-xl bg-blue-600 text-white font-bold">
                {isHindi ? 'खाता सुरक्षित जोड़ें' : 'Encrypt & Add Account'}
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'पंजीकृत बैंक खाते और सत्यापन स्थिति' : 'Registered Bank Accounts & Audit Status'}</h3>
            {(bankAccounts as Array<Record<string, unknown>>).map((b) => (
              <div key={String(b._id)} className="p-3.5 rounded-2xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-sm text-slate-900">{String(b.bankName)} · {String(b.accountNumberMasked)}</span>
                    {Boolean(b.isPrimary) && <span className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-bold text-[10px]">PRIMARY</span>}
                    <StatusBadge status={String(b.verificationStatus)} />
                  </div>
                  <div className="text-slate-600 mt-0.5">{String(b.holderName)} · IFSC {String(b.ifscCode)} · {String(b.accountType).toUpperCase()}</div>
                </div>
                <div className="flex gap-1.5">
                  {!b.isPrimary && (
                    <button type="button" onClick={async () => { await api.post(`/wholesaler/finance/bank-accounts/${b._id}/set-primary`); await invalidateAllFinance(); }} className="px-2.5 py-1 rounded-lg border font-bold">Set Primary</button>
                  )}
                  {b.verificationStatus !== 'verified' && (
                    <button type="button" onClick={async () => { await api.post(`/wholesaler/finance/bank-accounts/${b._id}/request-verification`, {}); await invalidateAllFinance(); notify('Submitted for bank verification review'); }} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold">Request Verification</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 11 & 12. PAYOUT MANAGEMENT & PAYOUT HISTORY */}
      {(mode === 'finance_payouts' || mode === 'finance_payout_history') && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900">
                {mode === 'finance_payouts'
                  ? isHindi ? 'पेआउट प्रबंधन' : 'Payout Execution & Provider Workflow'
                  : isHindi ? 'पेआउट इतिहास' : 'Historical Payouts & Receipts'}
              </h2>
              <p className="text-slate-600">{payoutData?.settlementWorkflowNote}</p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/payouts?export=csv', 'payout-history.csv')} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/payouts?export=xlsx', 'payout-history.xlsx')} className="px-3 py-1.5 rounded-xl border font-bold">Excel</button>
            </div>
          </div>

          <div className="space-y-2.5">
            {(payoutData?.payouts || []).map((p: Record<string, unknown>) => (
              <div key={String(p._id)} className="p-3.5 rounded-2xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-black text-blue-700">{String(p.payoutId)}</span>
                    <StatusBadge status={String(p.status)} />
                    <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-bold text-[10px]">{String(p.providerMode).replace(/_/g, ' ')}</span>
                  </div>
                  <div className="text-slate-600 mt-1">
                    Settlement {String(p.settlementRef)} · {String(p.bankName)} {String(p.bankAccountMasked)} · <b>{fmtInr(Number(p.amountPaise))}</b>
                    {p.utrNumber ? ` · UTR ${String(p.utrNumber)}` : ''}
                  </div>
                  {Boolean(p.failureReason) && <div className="text-rose-700 mt-0.5">Reason: {String(p.failureReason)}</div>}
                </div>
                <div className="flex gap-1.5">
                  <button type="button" onClick={() => downloadFile(`/wholesaler/finance/payouts/${p._id}/receipt`, `payout-${p.payoutId}.pdf`)} className="px-2.5 py-1 rounded-lg border font-bold">Receipt PDF</button>
                  {['failed', 'on_hold'].includes(String(p.status)) && (
                    <button type="button" onClick={async () => { await api.post(`/wholesaler/finance/payouts/${p._id}/action`, { action: 'retry' }); await invalidateAllFinance(); notify('Payout retried'); }} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold">Retry</button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 13. CONSOLIDATED FINANCIAL LEDGER */}
      {mode === 'finance_ledger' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div>
              <h2 className="text-base font-black text-slate-900">{isHindi ? 'समेकित अपरिवर्तनीय वित्तीय बहीखाता' : 'Consolidated Immutable Financial Ledger'}</h2>
              <p className="text-slate-500">
                Credits: <b>{fmtInr(ledgerData?.reconciliation?.totalCreditsPaise)}</b> · Debits: <b>{fmtInr(ledgerData?.reconciliation?.totalDebitsPaise)}</b> · Net Closing Balance: <b>{fmtInr(ledgerData?.reconciliation?.closingBalancePaise)}</b>
              </p>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/ledger?export=csv', 'financial-ledger.csv')} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/finance/ledger?export=xlsx', 'financial-ledger.xlsx')} className="px-3 py-1.5 rounded-xl border font-bold">Excel</button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="py-2 pr-3">Entry ID / Ref</th>
                  <th className="pr-3">Type / Source</th>
                  <th className="pr-3">Debit (₹)</th>
                  <th className="pr-3">Credit (₹)</th>
                  <th className="pr-3">Running Balance</th>
                  <th>Date & Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(ledgerData?.entries || []).map((e: Record<string, unknown>) => (
                  <tr key={String(e.entryId)}>
                    <td className="py-2 pr-3 font-mono font-bold">{String(e.entryId)}<div className="text-[11px] font-normal text-slate-500">{String(e.reference)}</div></td>
                    <td className="pr-3">{String(e.transactionType).replace(/_/g, ' ')}<div className="text-[11px] text-slate-500">{String(e.sourceModule)}</div></td>
                    <td className="pr-3 text-rose-700 font-bold">{Number(e.debitPaise) > 0 ? fmtInr(Number(e.debitPaise)) : '—'}</td>
                    <td className="pr-3 text-emerald-700 font-bold">{Number(e.creditPaise) > 0 ? fmtInr(Number(e.creditPaise)) : '—'}</td>
                    <td className="pr-3 font-black">{fmtInr(Number(e.runningBalancePaise))}</td>
                    <td>{fmtDate(String(e.date))}<div className="text-[11px] text-slate-500">{String(e.remarks)}</div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 14. FINANCIAL REPORTS */}
      {mode === 'finance_reports' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'वित्तीय रिपोर्ट केंद्र (10 रिपोर्ट्स)' : 'Financial Reports Suite (10 Database-Backed Reports)'}</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile(`/wholesaler/finance/reports?reportType=${reportType}&format=csv`, `${reportType}.csv`)} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
              <button type="button" onClick={() => downloadFile(`/wholesaler/finance/reports?reportType=${reportType}&format=xlsx`, `${reportType}.xlsx`)} className="px-3 py-1.5 rounded-xl border font-bold">Excel</button>
              <button type="button" onClick={() => downloadFile(`/wholesaler/finance/reports?reportType=${reportType}&format=pdf`, `${reportType}.pdf`)} className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold">PDF</button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {REPORT_TYPES.map((rt) => (
              <button
                key={rt.id}
                type="button"
                onClick={() => setReportType(rt.id)}
                className={`px-3 py-1.5 rounded-xl font-bold ${reportType === rt.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
              >
                {isHindi ? rt.hi : rt.en}
              </button>
            ))}
          </div>

          {reportPreview && (
            <div className="overflow-x-auto border rounded-xl">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b text-slate-600 uppercase text-[11px]">
                  <tr>
                    {(reportPreview.headers || []).map((h: string) => (
                      <th key={h} className="p-2.5">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(reportPreview.rows || []).map((row: Array<string | number>, i: number) => (
                    <tr key={i}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="p-2.5">{String(cell)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 15. FINANCE SETTINGS */}
      {mode === 'finance_settings' && settingsData && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-black text-slate-900">{isHindi ? 'लेखांकन, कर और पेआउट नीति सेटिंग्स' : 'Accounting Policy, Tax & Payout Configuration'}</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              try {
                await api.patch('/wholesaler/finance/settings', {
                  accountingBasis: String(fd.get('accountingBasis')),
                  settlementCycleDays: Number(fd.get('settlementCycleDays')),
                  minPayoutThresholdPaise: Math.round(Number(fd.get('minPayoutRupees') || 0) * 100),
                  gstOnCommissionEnabled: fd.get('gstOnCommissionEnabled') === 'on',
                  commissionGstBps: Math.round(Number(fd.get('commissionGstPct') || 0) * 100),
                  taxDeductionEnabled: fd.get('taxDeductionEnabled') === 'on',
                  tdsRateBps: Math.round(Number(fd.get('tdsPct') || 0) * 100),
                  tcsRateBps: Math.round(Number(fd.get('tcsPct') || 0) * 100),
                  autoCreditNoteOnCompletedRefund: fd.get('autoCreditNoteOnCompletedRefund') === 'on',
                });
                await invalidateAllFinance();
                notify('Finance policy settings saved');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-3 gap-3"
          >
            <div>
              <label className="block font-bold mb-1">Revenue Recognition Basis</label>
              <select name="accountingBasis" defaultValue={settingsData.accountingBasis} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="delivered_orders">Delivered Orders Only</option>
                <option value="accepted_orders">Accepted Orders</option>
                <option value="invoiced_orders">Tax Invoiced Orders</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Settlement Cycle (Days)</label>
              <input name="settlementCycleDays" type="number" min="1" max="60" defaultValue={settingsData.settlementCycleDays} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Min Payout Threshold (₹)</label>
              <input name="minPayoutRupees" type="number" min="0" defaultValue={(settingsData.minPayoutThresholdPaise || 0) / 100} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Commission GST (%)</label>
              <input name="commissionGstPct" type="number" step="0.01" defaultValue={(settingsData.commissionGstBps || 0) / 100} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">TDS Rate (%)</label>
              <input name="tdsPct" type="number" step="0.01" defaultValue={(settingsData.tdsRateBps || 0) / 100} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">TCS Rate (%)</label>
              <input name="tcsPct" type="number" step="0.01" defaultValue={(settingsData.tcsRateBps || 0) / 100} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="gstOnCommissionEnabled" defaultChecked={settingsData.gstOnCommissionEnabled} /> Apply GST on Commission</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="taxDeductionEnabled" defaultChecked={settingsData.taxDeductionEnabled} /> Enable TDS / TCS Deduction</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="autoCreditNoteOnCompletedRefund" defaultChecked={settingsData.autoCreditNoteOnCompletedRefund} /> Auto Credit Note on Refund</label>
            <div className="sm:col-span-3">
              <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold">Save Finance Configuration</button>
            </div>
          </form>
        </div>
      )}

      {/* Settlement Detail Modal */}
      {settlementDetailId && settlementDetail && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-5 space-y-3 text-xs max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-sm font-black">Settlement {settlementDetail.settlement?.settlementRef}</h3>
              <button type="button" onClick={() => setSettlementDetailId(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>Eligible Gross: <b>{fmtInr(settlementDetail.settlement?.grossPaise)}</b></div>
              <div>Platform Commission: <b>-{fmtInr(settlementDetail.settlement?.platformFeePaise)}</b></div>
              <div>Taxes & Deductions: <b>-{fmtInr((settlementDetail.settlement?.commissionTaxPaise || 0) + (settlementDetail.settlement?.taxDeductionPaise || 0))}</b></div>
              <div>Refund Adjustments: <b>-{fmtInr(settlementDetail.settlement?.refundDeductionPaise)}</b></div>
              <div>Net Payable: <b className="text-emerald-700">{fmtInr(settlementDetail.settlement?.netPayablePaise)}</b></div>
              <div>UTR: <b>{settlementDetail.settlement?.utrNumber || 'Pending'}</b></div>
            </div>
            <h4 className="font-black pt-2">Included Orders ({(settlementDetail.orders || []).length})</h4>
            <div className="space-y-1">
              {(settlementDetail.orders || []).map((o: Record<string, unknown>) => (
                <div key={String(o._id)} className="p-2 border rounded-lg flex justify-between">
                  <span>{String(o.orderNumber)}</span>
                  <span>{fmtInr(Number(o.totalPaise))} (Fee {fmtInr(Number(o.platformFeePaise))})</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Payout Initiation Modal */}
      {payoutModalSettlement && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-sm font-black">Initiate Payout · {String(payoutModalSettlement.settlementRef)}</h3>
              <button type="button" onClick={() => setPayoutModalSettlement(null)}><X className="w-4 h-4" /></button>
            </div>
            <p>Payable Amount: <b>{fmtInr(Number(payoutModalSettlement.netPayablePaise))}</b> to Bank <b>{String(payoutModalSettlement.bankAccountMasked)}</b></p>
            <select value={payoutMethodChoice} onChange={(e) => setPayoutMethodChoice(e.target.value)} className="w-full h-9 px-2 border rounded-xl bg-white">
              <option value="manual_bank_transfer">Manual Bank Settlement (UTR Required)</option>
              <option value="neft">NEFT</option>
              <option value="imps">IMPS</option>
              <option value="rtgs">RTGS</option>
              <option value="upi_payout">UPI Payout</option>
            </select>
            <button
              type="button"
              onClick={async () => {
                try {
                  const res = await api.post('/wholesaler/finance/payouts', {
                    settlementId: payoutModalSettlement._id,
                    payoutMethod: payoutMethodChoice,
                  });
                  setPayoutModalSettlement(null);
                  await invalidateAllFinance();
                  notify(res.data.message);
                  onNavigateTab('finance_payouts');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="w-full h-9 rounded-xl bg-blue-600 text-white font-bold"
            >
              Confirm Payout Initiation
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
