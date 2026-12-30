import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  BadgeIndianRupee,
  Building2,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Landmark,
  Lock,
  Percent,
  Plus,
  RefreshCw,
  ReceiptIndianRupee,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../../services/api';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import {
  BankFormValue,
  BankIfscSelector,
  IfscState,
  isBankFormStepValid,
} from '../../../components/ui/BankIfscSelector';

export type FinanceSubTab =
  | 'fin_dashboard'
  | 'fin_gross_sales'
  | 'fin_commission'
  | 'fin_tax_gst'
  | 'fin_net_earnings'
  | 'fin_pending_payout'
  | 'fin_completed_payout'
  | 'fin_payout_management'
  | 'fin_payment_history'
  | 'fin_refunds'
  | 'fin_bank_details'
  | 'fin_statements'
  | 'fin_reports'
  | 'fin_settings';

interface Props {
  activeSection: FinanceSubTab;
  onNavigateSection: (tab: FinanceSubTab) => void;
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
  { id: 'last_month', en: 'Last Month', hi: 'पिछला माह' },
  { id: 'this_year', en: 'This Year', hi: 'इस वर्ष' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const CHART_COLORS = ['#0284c7', '#10b981', '#6366f1', '#f59e0b', '#ef4444', '#8b5cf6'];

function StatusPillBadge({ status }: { status: string }) {
  const toneMap: Record<string, string> = {
    paid: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    verified: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    settled: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    processed: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    successful: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    reconciled: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    matched: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    processing: 'bg-sky-50 text-sky-700 border-sky-200',
    approved: 'bg-sky-50 text-sky-700 border-sky-200',
    pending: 'bg-amber-50 text-amber-800 border-amber-200',
    pending_verification: 'bg-amber-50 text-amber-800 border-amber-200',
    requested: 'bg-amber-50 text-amber-800 border-amber-200',
    under_review: 'bg-amber-50 text-amber-800 border-amber-200',
    on_hold: 'bg-orange-50 text-orange-800 border-orange-200',
    attention_required: 'bg-orange-50 text-orange-800 border-orange-200',
    failed: 'bg-rose-50 text-rose-700 border-rose-200',
    rejected: 'bg-rose-50 text-rose-700 border-rose-200',
  };
  return (
    <span
      className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold border capitalize ${
        toneMap[status] || 'bg-slate-100 text-slate-700 border-slate-200'
      }`}
    >
      {status.replace(/_/g, ' ')}
    </span>
  );
}

export function RetailerFinanceSettlementModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const [preset, setPreset] = useState<string>('this_month');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [paymentMethodFilter, setPaymentMethodFilter] = useState<string>('all');
  const [paymentCategoryFilter, setPaymentCategoryFilter] = useState<string>('all');
  const [paymentSearch, setPaymentSearch] = useState<string>('');
  const [payoutNotes, setPayoutNotes] = useState<string>('');
  const [selectedPayoutMethod, setSelectedPayoutMethod] = useState<'bank_transfer' | 'imps' | 'neft' | 'rtgs' | 'upi'>('bank_transfer');
  const [selectedBankId, setSelectedBankId] = useState<string>('');
  const [requestingPayout, setRequestingPayout] = useState(false);

  const [refundFilter, setRefundFilter] = useState<string>('all');
  const [refundActionReason, setRefundActionReason] = useState<string>('');

  const [showAddBank, setShowAddBank] = useState(false);
  const [bankForm, setBankForm] = useState<BankFormValue>({
    bankName: '',
    bankCode: '',
    accountHolderName: '',
    accountNumber: '',
    confirmAccountNumber: '',
    ifscCode: '',
    upiId: '',
  });
  const [ifscState, setIfscState] = useState<IfscState>('idle');
  const [accountType, setAccountType] = useState<'current' | 'savings' | 'overdraft'>('current');
  const [savingBank, setSavingBank] = useState(false);

  const [statementType, setStatementType] = useState<
    'sales' | 'commission' | 'tax_gst' | 'payout' | 'refund' | 'reconciliation' | 'monthly_summary' | 'annual_financial' | 'full_ledger'
  >('monthly_summary');
  const [downloadingFormat, setDownloadingFormat] = useState<string>('');

  const [settingsForm, setSettingsForm] = useState<Record<string, unknown> | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('retailer-fin-') });
    };
    window.addEventListener('rh:retailer-finance-event', handler);
    return () => window.removeEventListener('rh:retailer-finance-event', handler);
  }, [qc]);

  const queryParams = {
    preset,
    startDate: preset === 'custom' && startDate ? startDate : undefined,
    endDate: preset === 'custom' && endDate ? endDate : undefined,
    paymentMethod: paymentMethodFilter !== 'all' ? paymentMethodFilter : undefined,
  };

  const { data: dashboardData, isLoading: loadingDash, refetch: refetchDash } = useQuery({
    queryKey: ['retailer-fin-dashboard', queryParams],
    queryFn: async () => (await api.get('/retailer/finance/dashboard', { params: queryParams })).data.data,
  });

  const { data: paymentsData, refetch: refetchPayments } = useQuery({
    queryKey: ['retailer-fin-payments', { ...queryParams, category: paymentCategoryFilter, search: paymentSearch }],
    queryFn: async () =>
      (
        await api.get('/retailer/finance/payments', {
          params: {
            ...queryParams,
            category: paymentCategoryFilter,
            search: paymentSearch || undefined,
          },
        })
      ).data.data,
    enabled: activeSection === 'fin_payment_history' || activeSection === 'fin_dashboard',
  });

  const { data: reconciliationData, refetch: refetchRecon } = useQuery({
    queryKey: ['retailer-fin-recon', preset, startDate, endDate],
    queryFn: async () =>
      (await api.get('/retailer/finance/reconciliation', { params: { preset, startDate, endDate } })).data.data,
    enabled:
      activeSection === 'fin_dashboard' ||
      activeSection === 'fin_reports' ||
      activeSection === 'fin_payout_management',
  });

  const { data: statementsHistory = [], refetch: refetchStatements } = useQuery({
    queryKey: ['retailer-fin-statements'],
    queryFn: async () => (await api.get('/retailer/finance/statements')).data.data,
    enabled: activeSection === 'fin_statements' || activeSection === 'fin_reports',
  });

  const { data: salesDetailData } = useQuery({
    queryKey: ['retailer-fin-sales', queryParams],
    queryFn: async () => (await api.get('/retailer/finance/sales', { params: queryParams })).data.data,
    enabled: activeSection === 'fin_gross_sales',
  });

  useEffect(() => {
    if (dashboardData?.settings && !settingsForm) {
      setSettingsForm(dashboardData.settings);
    }
  }, [dashboardData?.settings, settingsForm]);

  const kpis = dashboardData?.kpis || {};
  const charts = dashboardData?.charts || {};
  const records = dashboardData?.records || {};
  const bankAccounts = (records.bankAccounts || []) as Array<Record<string, unknown>>;
  const payouts = (records.payouts || []) as Array<Record<string, unknown>>;
  const refunds = (records.refunds || []) as Array<Record<string, unknown>>;
  const orderCommRows = (records.orderCommissionRows || []) as Array<Record<string, unknown>>;
  const taxRecords = (records.taxRecords || []) as Array<Record<string, unknown>>;

  const handleDownloadStatement = async (fmt: 'pdf' | 'xlsx' | 'csv', overrideType?: typeof statementType) => {
    const targetType = overrideType || statementType;
    setDownloadingFormat(fmt);
    try {
      const resp = await api.get('/retailer/finance/statements/download', {
        params: { statementType: targetType, format: fmt, ...queryParams },
        responseType: 'blob',
      });
      const blob = new Blob([resp.data]);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `retailer_${targetType}_${preset}.${fmt}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      await refetchStatements();
      onNotifySuccess(
        isHindi ? `${targetType} (${fmt.toUpperCase()}) स्टेटमेंट डाउनलोड हो गया` : `Downloaded ${targetType} statement (${fmt.toUpperCase()})`
      );
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setDownloadingFormat('');
    }
  };

  const handleRequestPayout = async () => {
    setRequestingPayout(true);
    try {
      await api.post('/retailer/finance/payouts/request', {
        bankAccountId: selectedBankId || undefined,
        payoutMethod: selectedPayoutMethod,
        idempotencyKey: `ui_${Date.now()}`,
        notes: payoutNotes || undefined,
      });
      setPayoutNotes('');
      onNotifySuccess(
        isHindi
          ? 'पेआउट अनुरोध सफलतापूर्वक सबमिट किया गया (सत्यापन लंबित)।'
          : 'Payout request submitted cleanly and queued for settlement verification.'
      );
      await refetchDash();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setRequestingPayout(false);
    }
  };

  const handleSaveBankAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isBankFormStepValid(bankForm, ifscState)) {
      onNotifyError(isHindi ? 'कृपया वैध बैंक और IFSC विवरण दर्ज करें' : 'Please complete valid bank and verified IFSC details.');
      return;
    }
    setSavingBank(true);
    try {
      await api.put('/retailer/finance/bank-details', {
        accountHolderName: bankForm.accountHolderName,
        accountNumber: bankForm.accountNumber,
        confirmAccountNumber: bankForm.confirmAccountNumber,
        ifscCode: bankForm.ifscCode,
        bankName: bankForm.bankName,
        bankCode: bankForm.bankCode,
        upiId: bankForm.upiId || undefined,
        accountType,
        setPrimary: true,
      });
      setShowAddBank(false);
      setBankForm({
        bankName: '',
        bankCode: '',
        accountHolderName: '',
        accountNumber: '',
        confirmAccountNumber: '',
        ifscCode: '',
        upiId: '',
      });
      onNotifySuccess(
        isHindi
          ? 'बैंक विवरण सुरक्षित रूप से सहेजे गए और सत्यापन के लिए भेजे गए।'
          : 'Bank details encrypted, masked, and queued for Admin verification.'
      );
      await refetchDash();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setSavingBank(false);
    }
  };

  const handleRefundAction = async (refundId: string, action: 'under_review' | 'approved' | 'process' | 'rejected') => {
    try {
      await api.post(`/retailer/finance/refunds/${refundId}/action`, {
        action,
        reason: refundActionReason || undefined,
      });
      setRefundActionReason('');
      onNotifySuccess(isHindi ? `रिफंड स्थिति अपडेट: ${action}` : `Refund updated (${action})`);
      await refetchDash();
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsForm) return;
    setSavingSettings(true);
    try {
      await api.put('/retailer/finance/settings', {
        payoutFrequency: settingsForm.payoutFrequency,
        preferredPayoutMethod: settingsForm.preferredPayoutMethod,
        autoSettlementEnabled: Boolean(settingsForm.autoSettlementEnabled),
        minimumPayoutThresholdPaise: Number(settingsForm.minimumPayoutThresholdPaise || 10000),
        autoHoldOnBankChange: Boolean(settingsForm.autoHoldOnBankChange),
        requireBankVerificationBeforePayout: Boolean(settingsForm.requireBankVerificationBeforePayout),
        includePosInGrossSales: Boolean(settingsForm.includePosInGrossSales),
        gstFilingFrequency: settingsForm.gstFilingFrequency,
        gstin: settingsForm.gstin || '',
        pan: settingsForm.pan || '',
        invoiceTaxDisplayMode: settingsForm.invoiceTaxDisplayMode,
        statementEmailNotifications: Boolean(settingsForm.statementEmailNotifications),
      });
      onNotifySuccess(isHindi ? 'सेटलमेंट सेटिंग्स सहेजी गईं' : 'Finance & Settlement settings saved');
      await refetchDash();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setSavingSettings(false);
    }
  };

  const kpiCards = [
    { label: isHindi ? 'सकल बिक्री (Gross Sales)' : 'Gross Sales (B2C)', value: formatINR(kpis.grossSalesPaise || 0), sub: `${kpis.onlineOrdersCount || 0} Online • ${kpis.posBillsCount || 0} POS`, tab: 'fin_gross_sales' as FinanceSubTab, color: 'text-slate-900', icon: IndianRupee },
    { label: isHindi ? 'कुल ऑर्डर' : 'Total Orders', value: String(kpis.totalOrders || 0), sub: `${kpis.deliveredPaidOrdersCount || 0} Delivered & Paid`, tab: 'fin_gross_sales' as FinanceSubTab, color: 'text-sky-700', icon: TrendingUp },
    { label: isHindi ? 'प्लेटफ़ॉर्म कमीशन' : 'Platform Commission', value: formatINR(kpis.platformCommissionPaise || 0), sub: isHindi ? `रिवर्स: ${formatINR(kpis.reversedCommissionPaise || 0)}` : `Reversed: ${formatINR(kpis.reversedCommissionPaise || 0)}`, tab: 'fin_commission' as FinanceSubTab, color: 'text-indigo-700', icon: Percent },
    { label: isHindi ? 'कमीशन टैक्स (GST)' : 'Commission Tax', value: formatINR(kpis.commissionTaxPaise || 0), sub: 'Tax on platform fee', tab: 'fin_tax_gst' as FinanceSubTab, color: 'text-violet-700', icon: ReceiptIndianRupee },
    { label: isHindi ? 'लागू GST / कर' : 'Applicable GST / Tax', value: formatINR(kpis.applicableGstTaxPaise || 0), sub: `CGST ${formatINR(kpis.cgstPaise || 0)} • SGST ${formatINR(kpis.sgstPaise || 0)}`, tab: 'fin_tax_gst' as FinanceSubTab, color: 'text-cyan-700', icon: Scale },
    { label: isHindi ? 'कुल रिफंड' : 'Total Refunds', value: formatINR(kpis.totalRefundsPaise || 0), sub: `${kpis.completedRefundCount || 0} Completed refunds`, tab: 'fin_refunds' as FinanceSubTab, color: 'text-rose-700', icon: ArrowDownRight },
    { label: isHindi ? 'शुद्ध आय (Net Earnings)' : 'Net Earnings', value: formatINR(kpis.netEarningsPaise || 0), sub: 'Sales - Comm - Tax - Refunds', tab: 'fin_net_earnings' as FinanceSubTab, color: 'text-emerald-700', icon: BadgeIndianRupee },
    { label: isHindi ? 'लंबित पेआउट' : 'Pending Payout', value: formatINR(kpis.pendingPayoutPaise || 0), sub: 'Awaiting transfer initiation', tab: 'fin_pending_payout' as FinanceSubTab, color: 'text-amber-700', icon: Clock },
    { label: isHindi ? 'प्रोसेसिंग पेआउट' : 'Processing Payout', value: formatINR(kpis.processingPayoutPaise || 0), sub: 'In bank clearing', tab: 'fin_payout_management' as FinanceSubTab, color: 'text-sky-700', icon: RefreshCw },
    { label: isHindi ? 'पूर्ण पेआउट' : 'Completed Payout', value: formatINR(kpis.completedPayoutPaise || 0), sub: 'UTR verified bank payouts', tab: 'fin_completed_payout' as FinanceSubTab, color: 'text-emerald-700', icon: CheckCircle2 },
    { label: isHindi ? 'विफल पेआउट' : 'Failed Payout', value: formatINR(kpis.failedPayoutPaise || 0), sub: 'Retry or check bank IFSC', tab: 'fin_payout_management' as FinanceSubTab, color: 'text-rose-700', icon: AlertTriangle },
    { label: isHindi ? 'होल्ड पेआउट' : 'On-Hold Payout', value: formatINR(kpis.onHoldPayoutPaise || 0), sub: 'Bank change / review hold', tab: 'fin_payout_management' as FinanceSubTab, color: 'text-orange-700', icon: ShieldAlert },
    { label: isHindi ? 'सेटलमेंट हेतु उपलब्ध' : 'Available for Settlement', value: formatINR(kpis.availableForSettlementPaise || 0), sub: `${kpis.unsettledEligibleOrdersCount || 0} unsettled paid orders`, tab: 'fin_payout_management' as FinanceSubTab, color: 'text-teal-700', icon: Wallet },
    { label: isHindi ? 'ग्राहक उधार बकाया' : 'Outstanding Receivables', value: formatINR(kpis.totalOutstandingReceivablesPaise || 0), sub: 'Customer Khata receivable', tab: 'fin_payment_history' as FinanceSubTab, color: 'text-blue-700', icon: Landmark },
  ];

  return (
    <div className="space-y-6">
      {/* Top Global Hero + Attached Light Filter Dock for Module 12 */}
      <div className="space-y-0">
        <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2A6B] via-[#1D4ED8] to-[#0284C7] p-5 sm:p-6 text-white shadow-xl">
          <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-300/15 blur-2xl" />

          <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-xs">
                <BadgeIndianRupee className="w-3.5 h-3.5" />
                {isHindi ? 'मॉड्यूल 12 • वित्त और सेटलमेंट' : 'Module 12 • Finance & Settlement Control'}
              </div>
              <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-2">
                {isHindi ? 'रिटेलर वित्तीय बहीखाता, GST व बैंक पेआउट' : 'Retailer Ledger, Tax Reconciliation & Bank Payouts'}
              </h2>
              <p className="text-xs sm:text-sm text-sky-100/85 mt-1">
                {isHindi
                  ? 'B2C स्टोर बिक्री और B2B खरीद भुगतान पूर्णतः पृथक • रियल-टाइम सिंक'
                  : 'B2C earnings isolated cleanly from B2B wholesale purchases • Real-time MongoDB ledger sync'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  refetchDash();
                  refetchPayments();
                  refetchRecon();
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                {isHindi ? 'रिफ्रेश' : 'Refresh'}
              </button>
              <button
                type="button"
                onClick={() => handleDownloadStatement('pdf', 'monthly_summary')}
                disabled={downloadingFormat === 'pdf'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-blue-900 shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {isHindi ? 'PDF स्टेटमेंट' : 'Export PDF'}
              </button>
              <button
                type="button"
                onClick={() => handleDownloadStatement('xlsx', 'monthly_summary')}
                disabled={downloadingFormat === 'xlsx'}
                className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 px-3.5 py-2 text-xs font-bold text-white shadow-sm transition-all cursor-pointer disabled:opacity-50"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Excel
              </button>
            </div>
          </div>
        </div>

        {/* Date Presets + Custom Filter Dock */}
        <Card className="-mt-3 mx-1 sm:mx-2 p-3 sm:p-4 bg-white/95 backdrop-blur-md border-sky-100/90 shadow-lg relative z-10">
          <div className="flex flex-wrap items-center gap-1.5">
            <Calendar className="w-4 h-4 text-blue-600 mr-1" />
            {DATE_PRESETS.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => setPreset(p.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  preset === p.id
                    ? 'bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-sm'
                    : 'bg-slate-100/90 text-slate-600 hover:bg-sky-50 hover:text-blue-700'
                }`}
              >
                {isHindi ? p.hi : p.en}
              </button>
            ))}
            {preset === 'custom' && (
              <div className="flex flex-wrap items-center gap-2 ml-2">
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 bg-white"
                />
                <span className="text-xs text-slate-400">to</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 text-xs text-slate-900 bg-white"
                />
              </div>
            )}
            <select
              value={paymentMethodFilter}
              onChange={(e) => setPaymentMethodFilter(e.target.value)}
              className="ml-auto px-3 py-1.5 rounded-xl text-xs font-bold bg-white text-slate-700 border border-slate-200 shadow-xs"
            >
              <option value="all">{isHindi ? 'सभी भुगतान माध्यम' : 'All Payment Modes'}</option>
              <option value="upi">UPI</option>
              <option value="card">Card</option>
              <option value="netbanking">Netbanking</option>
              <option value="cash">Cash / COD</option>
              <option value="shopkeeper_credit">Customer Credit</option>
            </select>
          </div>
        </Card>
      </div>

      {/* Quick Sub-navigation Ribbon */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
        {(
          [
            ['fin_dashboard', isHindi ? 'वित्त डैशबोर्ड' : 'Dashboard'],
            ['fin_gross_sales', isHindi ? 'सकल बिक्री' : 'Gross Sales'],
            ['fin_commission', isHindi ? 'कमीशन' : 'Commission'],
            ['fin_tax_gst', isHindi ? 'कर और GST' : 'Tax & GST'],
            ['fin_net_earnings', isHindi ? 'शुद्ध आय' : 'Net Earnings'],
            ['fin_pending_payout', isHindi ? 'लंबित पेआउट' : 'Pending Payouts'],
            ['fin_completed_payout', isHindi ? 'पूर्ण पेआउट' : 'Completed Payouts'],
            ['fin_payout_management', isHindi ? 'पेआउट प्रबंधन' : 'Payout Control'],
            ['fin_payment_history', isHindi ? 'भुगतान इतिहास' : 'Payment History'],
            ['fin_refunds', isHindi ? 'रिफंड प्रबंधन' : 'Refunds'],
            ['fin_bank_details', isHindi ? 'बैंक विवरण' : 'Bank Details'],
            ['fin_statements', isHindi ? 'स्टेटमेंट' : 'Statements'],
            ['fin_reports', isHindi ? 'वित्तीय रिपोर्ट' : 'Reports & Recon'],
            ['fin_settings', isHindi ? 'सेटिंग्स' : 'Settings'],
          ] as Array<[FinanceSubTab, string]>
        ).map(([tabId, label]) => (
          <button
            key={tabId}
            type="button"
            onClick={() => onNavigateSection(tabId)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold whitespace-nowrap border transition ${
              activeSection === tabId
                ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loadingDash && (
        <Card className="p-8 text-center text-xs font-bold text-slate-500">
          {isHindi ? 'वित्तीय डेटा लोड हो रहा है...' : 'Loading live financial ledger and charts...'}
        </Card>
      )}

      {/* 1. FINANCE DASHBOARD (14 KPIs + 9 CHARTS) */}
      {activeSection === 'fin_dashboard' && !loadingDash && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7 gap-3">
            {kpiCards.map((c) => {
              const Icon = c.icon;
              return (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => onNavigateSection(c.tab)}
                  className="text-left p-4 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 hover:shadow-md transition flex flex-col justify-between gap-2"
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-bold text-slate-500 leading-tight">{c.label}</span>
                    <Icon className={`w-4 h-4 shrink-0 ${c.color}`} />
                  </div>
                  <div className={`text-lg font-black ${c.color}`}>{c.value}</div>
                  <div className="text-[10px] text-slate-400 truncate">{c.sub}</div>
                </button>
              );
            })}
          </div>

          {/* 9 Charts Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-2 xl:grid-cols-3 gap-4">
            {/* 1. Daily Sales */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '1. दैनिक बिक्री (Daily Sales)' : '1. Daily Sales Trend'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.dailySales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Area type="monotone" dataKey="grossPaise" name="Gross" stroke="#0284c7" fill="#bae6fd" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 2. Weekly Sales */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '2. साप्ताहिक बिक्री (Weekly Sales)' : '2. Weekly Sales Trend'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.weeklySales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="weekStart" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="grossPaise" name="Gross" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 3. Monthly Sales */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '3. मासिक बिक्री (Monthly Sales)' : '3. Monthly Sales Trend'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.monthlySales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="month" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="grossPaise" name="Gross" fill="#0ea5e9" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 4. Yearly Sales */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '4. वार्षिक बिक्री (Yearly Sales)' : '4. Yearly Sales Summary'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.yearlySales || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="year" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="grossPaise" name="Gross" fill="#10b981" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 5. Gross vs Net Earnings */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '5. सकल बनाम शुद्ध आय' : '5. Gross vs Net Earnings'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.grossVsNetEarnings || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="grossPaise" name="Gross" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="netPaise" name="Net Earnings" fill="#10b981" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 6. Commission Breakdown */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '6. कमीशन विभाजन' : '6. Commission Breakdown'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.commissionBreakdown || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="ruleCode" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="netPaise" name="Net Commission" fill="#6366f1" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 7. Payout History */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '7. पेआउट इतिहास' : '7. Payout History'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={charts.payoutHistoryChart || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Bar dataKey="paidPaise" name="Paid" fill="#10b981" stackId="a" />
                    <Bar dataKey="pendingPaise" name="Pending" fill="#f59e0b" stackId="a" />
                    <Bar dataKey="onHoldPaise" name="On Hold" fill="#f97316" stackId="a" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 8. Refund Trends */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '8. रिफंड ट्रेंड्स' : '8. Refund Trends'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={charts.refundTrends || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="period" tick={{ fontSize: 10 }} />
                    <YAxis tickFormatter={(v) => `₹${Math.round(v / 100)}`} tick={{ fontSize: 10 }} />
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                    <Area type="monotone" dataKey="amountPaise" name="Refunds" stroke="#ef4444" fill="#fecaca" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            {/* 9. Payment Method Breakdown */}
            <Card className="p-4">
              <h4 className="text-xs font-black text-slate-800 mb-3">
                {isHindi ? '9. भुगतान माध्यम विभाजन' : '9. Payment Method Breakdown'}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={charts.paymentMethodBreakdown || []}
                      dataKey="amountPaise"
                      nameKey="method"
                      cx="50%"
                      cy="50%"
                      outerRadius={70}
                      label={(entry) => String(entry.method || '').toUpperCase()}
                    >
                      {(charts.paymentMethodBreakdown || []).map((_: unknown, i: number) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip formatter={(v: number) => formatINR(v)} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* Reconciliation Health Snapshot */}
          {reconciliationData && (
            <Card className="p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-slate-200">
              <div className="flex items-start gap-3">
                <ShieldCheck className="w-6 h-6 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <div className="flex items-center gap-2">
                    <h4 className="text-sm font-black text-slate-900">
                      {isHindi ? 'लेजर मिलान स्थिति (Reconciliation Engine)' : 'Financial Reconciliation Engine'}
                    </h4>
                    <StatusPillBadge status={reconciliationData.reconciliationStatus} />
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    Expected Online Net: <strong>{formatINR(reconciliationData.summary?.expectedOnlineNetPaise || 0)}</strong> • Settled + Pending: <strong>{formatINR(reconciliationData.summary?.accountedSettlementTotalPaise || 0)}</strong>
                  </p>
                </div>
              </div>
              <Button size="sm" variant="outline" onClick={() => onNavigateSection('fin_reports')}>
                {isHindi ? 'पूर्ण मिलान देखें' : 'Inspect Reconciliation'}
              </Button>
            </Card>
          )}
        </div>
      )}

      {/* 2. GROSS SALES */}
      {activeSection === 'fin_gross_sales' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Total Gross Sales</div><div className="text-xl font-black text-slate-900 mt-1">{formatINR(kpis.grossSalesPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Online Storefront Sales</div><div className="text-xl font-black text-sky-700 mt-1">{formatINR(kpis.onlineGrossSalesPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Counter POS Sales</div><div className="text-xl font-black text-emerald-700 mt-1">{formatINR(kpis.posGrossSalesPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Store Discounts Given</div><div className="text-xl font-black text-amber-700 mt-1">{formatINR(kpis.retailerDiscountsPaise || 0)}</div></Card>
          </div>
          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-black text-slate-900">B2C Orders & POS Sales Ledger</h3>
              <Button size="sm" variant="outline" onClick={() => handleDownloadStatement('csv', 'sales')}>
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Order / Bill Ref</th>
                    <th className="py-2 pr-3">Channel</th>
                    <th className="py-2 pr-3">Payment Mode</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3 text-right">Tax / GST</th>
                    <th className="py-2 pr-3 text-right">Commission</th>
                    <th className="py-2 text-right">Gross Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(salesDetailData?.onlineOrders || []).map((o: Record<string, unknown>) => (
                    <tr key={String(o._id)}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{String(o.orderNumber)}</td>
                      <td className="py-2.5 pr-3">Online B2C</td>
                      <td className="py-2.5 pr-3 uppercase">{String(o.paymentMode)}</td>
                      <td className="py-2.5 pr-3"><StatusPillBadge status={String(o.status)} /></td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(o.taxPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right text-indigo-700">{formatINR(Number(o.platformFeePaise || 0))}</td>
                      <td className="py-2.5 text-right font-bold">{formatINR(Number(o.totalPaise || 0))}</td>
                    </tr>
                  ))}
                  {(salesDetailData?.posBills || []).map((b: Record<string, unknown>) => (
                    <tr key={String(b._id)}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{String(b.billNumber)}</td>
                      <td className="py-2.5 pr-3">Counter POS</td>
                      <td className="py-2.5 pr-3 uppercase">{String(b.paymentMode)}</td>
                      <td className="py-2.5 pr-3"><StatusPillBadge status="paid" /></td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(b.taxPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right">₹0.00</td>
                      <td className="py-2.5 text-right font-bold">{formatINR(Number(b.totalPaise || 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!(salesDetailData?.onlineOrders?.length || salesDetailData?.posBills?.length) && (
                <p className="text-center text-xs text-slate-400 py-8">No B2C sales in this selected period.</p>
              )}
            </div>
          </Card>
        </div>
      )}

      {/* 3. PLATFORM COMMISSION */}
      {activeSection === 'fin_commission' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Gross Commission Charged</div><div className="text-xl font-black text-indigo-700 mt-1">{formatINR(kpis.calculatedCommissionPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Commission Reversed (Cancelled/Refund)</div><div className="text-xl font-black text-emerald-700 mt-1">{formatINR(kpis.reversedCommissionPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Net Platform Commission</div><div className="text-xl font-black text-slate-900 mt-1">{formatINR(kpis.platformCommissionPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Tax on Commission</div><div className="text-xl font-black text-violet-700 mt-1">{formatINR(kpis.commissionTaxPaise || 0)}</div></Card>
          </div>
          <Card className="p-5">
            <h3 className="text-sm font-black text-slate-900 mb-3">Order-Wise Platform Commission Ledger</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Order #</th>
                    <th className="py-2 pr-3">Rule Applied</th>
                    <th className="py-2 pr-3 text-right">Eligible Base</th>
                    <th className="py-2 pr-3 text-right">Calculated</th>
                    <th className="py-2 pr-3 text-right">Reversed</th>
                    <th className="py-2 pr-3 text-right">Net Commission</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orderCommRows.map((r) => (
                    <tr key={String(r.orderId)}>
                      <td className="py-2.5 pr-3 font-bold">{String(r.orderNumber)}</td>
                      <td className="py-2.5 pr-3">{String(r.ruleCode)}</td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(r.eligibleBasePaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(r.calculatedCommissionPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right text-emerald-700">{formatINR(Number(r.reversedCommissionPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right font-bold text-indigo-700">{formatINR(Number(r.netCommissionPaise || 0))}</td>
                      <td className="py-2.5"><StatusPillBadge status={String(r.commissionStatus || 'pending')} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!orderCommRows.length && <p className="text-center text-xs text-slate-400 py-8">No commission transactions recorded in window.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 4. TAX AND GST */}
      {activeSection === 'fin_tax_gst' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Total Order GST</div><div className="text-xl font-black text-slate-900 mt-1">{formatINR(kpis.applicableGstTaxPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">CGST</div><div className="text-xl font-black text-sky-700 mt-1">{formatINR(kpis.cgstPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">SGST</div><div className="text-xl font-black text-sky-700 mt-1">{formatINR(kpis.sgstPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">IGST</div><div className="text-xl font-black text-indigo-700 mt-1">{formatINR(kpis.igstPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Commission GST & Refund Tax Adj</div><div className="text-xl font-black text-violet-700 mt-1">{formatINR((kpis.commissionTaxPaise || 0) - (kpis.refundAdjustedTaxPaise || 0))}</div></Card>
          </div>
          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">GST & Tax Ledger</h3>
                <p className="text-xs text-slate-500">GSTIN: {dashboardData?.settings?.gstin || 'Not configured'} • Filing: {dashboardData?.settings?.gstFilingFrequency || 'monthly'}</p>
              </div>
              <Button size="sm" variant="outline" onClick={() => handleDownloadStatement('xlsx', 'tax_gst')}>
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Export Tax Report
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Tax Ref</th>
                    <th className="py-2 pr-3">Source</th>
                    <th className="py-2 pr-3">Order #</th>
                    <th className="py-2 pr-3 text-right">Taxable</th>
                    <th className="py-2 pr-3 text-right">CGST</th>
                    <th className="py-2 pr-3 text-right">SGST</th>
                    <th className="py-2 pr-3 text-right">Total Tax</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {taxRecords.map((tr) => (
                    <tr key={String(tr._id)}>
                      <td className="py-2.5 pr-3 font-bold">{String(tr.taxRef)}</td>
                      <td className="py-2.5 pr-3 capitalize">{String(tr.sourceType)}</td>
                      <td className="py-2.5 pr-3">{String(tr.orderNumber || '-')}</td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(tr.taxableValuePaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(tr.cgstPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(tr.sgstPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right font-bold">{formatINR(Number(tr.totalTaxPaise || 0))}</td>
                      <td className="py-2.5"><StatusPillBadge status={String(tr.reconciliationStatus || 'pending')} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!taxRecords.length && <p className="text-center text-xs text-slate-400 py-8">No TaxRecord postings yet for this period (order GST sums shown above).</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 5. NET EARNINGS */}
      {activeSection === 'fin_net_earnings' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">Net Earnings Authoritative Formula Breakdown</h3>
            <div className="grid grid-cols-1 md:grid-cols-6 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border"><div className="text-slate-500">Gross Eligible Sales</div><div className="text-base font-black text-slate-900 mt-1">{formatINR(kpis.grossSalesPaise || 0)}</div></div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><div className="text-rose-700">(-) Platform Commission</div><div className="text-base font-black text-rose-700 mt-1">{formatINR(kpis.platformCommissionPaise || 0)}</div></div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><div className="text-rose-700">(-) Comm & Tax Deductions</div><div className="text-base font-black text-rose-700 mt-1">{formatINR((kpis.commissionTaxPaise || 0) + (kpis.taxDeductionsPaise || 0))}</div></div>
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-100"><div className="text-rose-700">(-) Completed Refunds</div><div className="text-base font-black text-rose-700 mt-1">{formatINR(kpis.totalRefundsPaise || 0)}</div></div>
              <div className="p-3 rounded-xl bg-sky-50 border border-sky-100"><div className="text-sky-700">(+/-) Adjustments</div><div className="text-base font-black text-sky-700 mt-1">{formatINR(kpis.priorAdjustmentsPaise || 0)}</div></div>
              <div className="p-3 rounded-xl bg-emerald-600 text-white"><div className="text-emerald-100">(=) Net Store Earnings</div><div className="text-base font-black mt-1">{formatINR(kpis.netEarningsPaise || 0)}</div></div>
            </div>
          </Card>
          <Card className="p-5">
            <h4 className="text-sm font-black text-slate-900 mb-3">Order-by-Order Net Receivable Contribution</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Order #</th>
                    <th className="py-2 pr-3">Order Status</th>
                    <th className="py-2 pr-3 text-right">Order Total</th>
                    <th className="py-2 pr-3 text-right">Net Commission</th>
                    <th className="py-2 pr-3 text-right">Comm Tax</th>
                    <th className="py-2 text-right">Net Contribution</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {orderCommRows.map((r) => (
                    <tr key={String(r.orderId)}>
                      <td className="py-2.5 pr-3 font-bold">{String(r.orderNumber)}</td>
                      <td className="py-2.5 pr-3"><StatusPillBadge status={String(r.orderStatus)} /></td>
                      <td className="py-2.5 pr-3 text-right">{formatINR(Number(r.orderTotalPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right text-rose-600">-{formatINR(Number(r.netCommissionPaise || 0))}</td>
                      <td className="py-2.5 pr-3 text-right text-rose-600">-{formatINR(Number(r.commissionTaxPaise || 0))}</td>
                      <td className="py-2.5 text-right font-black text-emerald-700">{formatINR(Number(r.netReceivableBeforeOrderTaxRefundPaise || 0))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 6, 7, 8. PENDING, COMPLETED & PAYOUT MANAGEMENT */}
      {(activeSection === 'fin_pending_payout' ||
        activeSection === 'fin_completed_payout' ||
        activeSection === 'fin_payout_management') && (
        <div className="space-y-4">
          {activeSection === 'fin_payout_management' && (
            <Card className="p-5 space-y-4 border-sky-200 bg-sky-50/40">
              <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div>
                  <h3 className="text-sm font-black text-slate-900">
                    {isHindi ? 'नया बैंक पेआउट अनुरोध करें' : 'Request Settlement Payout'}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    Available for Settlement: <strong className="text-emerald-700">{formatINR(kpis.availableForSettlementPaise || 0)}</strong> ({kpis.unsettledEligibleOrdersCount || 0} unsettled paid delivered orders). Only Platform Admin / Finance settles verified UTR transfers.
                  </p>
                </div>
                <div className="flex items-center gap-2 text-[11px] font-bold text-slate-500 bg-white px-3 py-1.5 rounded-xl border">
                  <Lock className="w-3.5 h-3.5 text-amber-600" />
                  {isHindi ? 'रिटेलर स्वयं पेआउट Paid चिह्नित नहीं कर सकता' : 'Self-completion disabled (Admin UTR verified)'}
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                <select
                  value={selectedBankId}
                  onChange={(e) => setSelectedBankId(e.target.value)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="">Primary Verified Bank Account</option>
                  {bankAccounts.map((b) => (
                    <option key={String(b._id)} value={String(b._id)}>
                      {String(b.bankName)} ({String(b.accountNumberMasked)}) — {String(b.verificationStatus)}
                    </option>
                  ))}
                </select>
                <select
                  value={selectedPayoutMethod}
                  onChange={(e) => setSelectedPayoutMethod(e.target.value as typeof selectedPayoutMethod)}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="imps">IMPS</option>
                  <option value="neft">NEFT</option>
                  <option value="rtgs">RTGS</option>
                  <option value="upi">UPI Settlement</option>
                </select>
                <input
                  value={payoutNotes}
                  onChange={(e) => setPayoutNotes(e.target.value)}
                  placeholder={isHindi ? 'वैकल्पिक टिप्पणी...' : 'Optional payout note...'}
                  className="px-3 py-2 rounded-xl border border-slate-300 bg-white"
                />
                <Button onClick={handleRequestPayout} disabled={requestingPayout || (kpis.availableForSettlementPaise || 0) <= 0}>
                  {requestingPayout ? 'Submitting...' : isHindi ? 'पेआउट अनुरोध भेजें' : 'Submit Payout Request'}
                </Button>
              </div>
            </Card>
          )}

          <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
            <Card className="p-4"><div className="text-xs font-bold text-slate-500">Pending</div><div className="text-lg font-black text-amber-700 mt-1">{formatINR(kpis.pendingPayoutPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs font-bold text-slate-500">Processing</div><div className="text-lg font-black text-sky-700 mt-1">{formatINR(kpis.processingPayoutPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs font-bold text-slate-500">Paid / Completed</div><div className="text-lg font-black text-emerald-700 mt-1">{formatINR(kpis.completedPayoutPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs font-bold text-slate-500">On Hold</div><div className="text-lg font-black text-orange-700 mt-1">{formatINR(kpis.onHoldPayoutPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs font-bold text-slate-500">Failed</div><div className="text-lg font-black text-rose-700 mt-1">{formatINR(kpis.failedPayoutPaise || 0)}</div></Card>
          </div>

          <Card className="p-5">
            <h3 className="text-sm font-black text-slate-900 mb-3">
              {activeSection === 'fin_pending_payout'
                ? 'Pending & Processing Payouts'
                : activeSection === 'fin_completed_payout'
                ? 'Completed Payouts (UTR Verified)'
                : 'All Payout Requests & Settlement Batches'}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Payout ID</th>
                    <th className="py-2 pr-3">Settlement Ref</th>
                    <th className="py-2 pr-3">Bank / Account</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 pr-3">UTR / Notes</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {payouts
                    .filter((p) => {
                      if (activeSection === 'fin_pending_payout') return ['pending', 'processing', 'on_hold'].includes(String(p.status));
                      if (activeSection === 'fin_completed_payout') return p.status === 'paid';
                      return true;
                    })
                    .map((p) => (
                      <tr key={String(p._id)}>
                        <td className="py-2.5 pr-3 font-bold text-slate-900">{String(p.payoutId)}</td>
                        <td className="py-2.5 pr-3">{String(p.settlementRef)}</td>
                        <td className="py-2.5 pr-3">{String(p.bankName)} ({String(p.bankAccountMasked)})</td>
                        <td className="py-2.5 pr-3 uppercase">{String(p.payoutMethod)}</td>
                        <td className="py-2.5 pr-3 text-right font-black">{formatINR(Number(p.amountPaise || 0))}</td>
                        <td className="py-2.5 pr-3"><StatusPillBadge status={String(p.status)} /></td>
                        <td className="py-2.5 pr-3 text-slate-600">{String(p.utrNumber || p.holdReason || p.failureReason || p.notes || '-')}</td>
                        <td className="py-2.5 text-slate-500">{p.createdAt ? formatDateIST(String(p.createdAt)) : '-'}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!payouts.length && <p className="text-center text-xs text-slate-400 py-8">No payout requests recorded yet.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 9. CATEGORIZED PAYMENT HISTORY */}
      {activeSection === 'fin_payment_history' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                ['all', 'All Categories'],
                ['b2c_customer_payment', 'B2C Customer Payments'],
                ['b2b_wholesaler_payment', 'B2B Wholesaler Payments'],
                ['wholesaler_credit_repayment', 'Wholesaler Credit Repayments'],
                ['retailer_payout', 'Retailer Payouts'],
                ['customer_refund', 'Customer Refunds'],
                ['adjustment', 'Adjustments'],
              ] as const
            ).map(([cat, lbl]) => (
              <button
                key={cat}
                type="button"
                onClick={() => setPaymentCategoryFilter(cat)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  paymentCategoryFilter === cat
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {lbl}
              </button>
            ))}
            <input
              value={paymentSearch}
              onChange={(e) => setPaymentSearch(e.target.value)}
              placeholder="Search ref, order, UTR..."
              className="ml-auto px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white"
            />
          </div>
          <Card className="p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Reference</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Direction</th>
                    <th className="py-2 pr-3">Linked Order / Entity</th>
                    <th className="py-2 pr-3">Method</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(paymentsData?.transactions || []).map((t: Record<string, unknown>) => (
                    <tr key={String(t.id)}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{String(t.ref)}</td>
                      <td className="py-2.5 pr-3 capitalize">{String(t.category).replace(/_/g, ' ')}</td>
                      <td className="py-2.5 pr-3">
                        <span className={`font-bold uppercase text-[10px] ${t.direction === 'inflow' ? 'text-emerald-700' : t.direction === 'outflow' ? 'text-rose-700' : 'text-sky-700'}`}>
                          {String(t.direction)}
                        </span>
                      </td>
                      <td className="py-2.5 pr-3">{String(t.orderOrEntityRef)}</td>
                      <td className="py-2.5 pr-3 uppercase">{String(t.paymentMethod)}</td>
                      <td className="py-2.5 pr-3 text-right font-black">{formatINR(Number(t.amountPaise || 0))}</td>
                      <td className="py-2.5 pr-3"><StatusPillBadge status={String(t.status)} /></td>
                      <td className="py-2.5 text-slate-500">{t.timestamp ? formatDateIST(String(t.timestamp)) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!(paymentsData?.transactions?.length) && <p className="text-center text-xs text-slate-400 py-8">No payment transactions match this filter.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 10. REFUND MANAGEMENT */}
      {activeSection === 'fin_refunds' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            {['all', 'requested', 'under_review', 'approved', 'processed', 'rejected'].map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setRefundFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize border ${
                  refundFilter === st ? 'bg-slate-900 text-white border-slate-900' : 'bg-white text-slate-600 border-slate-200'
                }`}
              >
                {st.replace('_', ' ')}
              </button>
            ))}
            <input
              value={refundActionReason}
              onChange={(e) => setRefundActionReason(e.target.value)}
              placeholder={isHindi ? 'स्वीकृति/अस्वीकृति कारण...' : 'Action / rejection note...'}
              className="ml-auto px-3 py-1.5 rounded-xl border border-slate-300 text-xs bg-white w-64"
            />
          </div>
          <Card className="p-5">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Refund Ref</th>
                    <th className="py-2 pr-3">Order #</th>
                    <th className="py-2 pr-3">Category</th>
                    <th className="py-2 pr-3">Reason</th>
                    <th className="py-2 pr-3 text-right">Amount</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {refunds
                    .filter((r) => (refundFilter === 'all' ? true : r.status === refundFilter))
                    .map((r) => (
                      <tr key={String(r._id)}>
                        <td className="py-2.5 pr-3 font-bold">{String(r.refundRef)}</td>
                        <td className="py-2.5 pr-3">{String(r.orderNumber)}</td>
                        <td className="py-2.5 pr-3 capitalize">{String(r.refundCategory || 'full_refund').replace(/_/g, ' ')}</td>
                        <td className="py-2.5 pr-3 max-w-xs truncate">{String(r.reason)}</td>
                        <td className="py-2.5 pr-3 text-right font-black text-rose-700">{formatINR(Number(r.amountPaise || 0))}</td>
                        <td className="py-2.5 pr-3"><StatusPillBadge status={String(r.status)} /></td>
                        <td className="py-2.5 text-right space-x-1.5 whitespace-nowrap">
                          {['requested', 'under_review'].includes(String(r.status)) && (
                            <>
                              <Button size="sm" variant="outline" onClick={() => handleRefundAction(String(r._id), 'approved')}>Approve</Button>
                              <Button size="sm" variant="outline" onClick={() => handleRefundAction(String(r._id), 'rejected')}>Reject</Button>
                            </>
                          )}
                          {['approved', 'processing'].includes(String(r.status)) && (
                            <Button size="sm" onClick={() => handleRefundAction(String(r._id), 'process')}>Process & Reverse Comm</Button>
                          )}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
              {!refunds.length && <p className="text-center text-xs text-slate-400 py-8">No refunds recorded for this store.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 11. BANK DETAILS */}
      {activeSection === 'fin_bank_details' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="text-base font-black text-slate-900">Settlement Bank Accounts (Encrypted & Masked)</h3>
              <p className="text-xs text-slate-500">Raw account numbers are encrypted at rest and never exposed. New or changed accounts require Admin verification.</p>
            </div>
            <Button size="sm" onClick={() => setShowAddBank((v) => !v)}>
              <Plus className="w-4 h-4 mr-1" /> {showAddBank ? 'Close Form' : 'Add / Update Bank'}
            </Button>
          </div>

          {showAddBank && (
            <Card className="p-5">
              <form onSubmit={handleSaveBankAccount} className="space-y-4">
                <BankIfscSelector value={bankForm} onChange={setBankForm} onIfscStateChange={setIfscState} />
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs items-end">
                  <div>
                    <label className="block font-bold text-slate-700 mb-1">Account Type</label>
                    <select
                      value={accountType}
                      onChange={(e) => setAccountType(e.target.value as typeof accountType)}
                      className="w-full px-3 py-2 border rounded-xl bg-white"
                    >
                      <option value="current">Current Account</option>
                      <option value="savings">Savings Account</option>
                      <option value="overdraft">Overdraft / OD</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 flex justify-end">
                    <Button type="submit" disabled={savingBank}>
                      {savingBank ? 'Saving...' : 'Save & Queue for Verification'}
                    </Button>
                  </div>
                </div>
              </form>
            </Card>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {bankAccounts.map((b) => (
              <Card key={String(b._id)} className={`p-5 space-y-2 ${b.isPrimary ? 'border-blue-400 bg-blue-50/30' : ''}`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Landmark className="w-4 h-4 text-blue-600" />
                    <span className="font-black text-sm text-slate-900">{String(b.bankName)}</span>
                    {Boolean(b.isPrimary) && <Badge tone="blue">Primary</Badge>}
                  </div>
                  <StatusPillBadge status={String(b.verificationStatus || 'pending_verification')} />
                </div>
                <div className="text-xs text-slate-700 space-y-1">
                  <div>Holder: <strong>{String(b.accountHolderName)}</strong></div>
                  <div>Account #: <strong className="font-mono">{String(b.accountNumberMasked)}</strong></div>
                  <div>IFSC: <strong className="font-mono">{String(b.ifscCode)}</strong> {Boolean(b.branchName) ? `• ${String(b.branchName)}` : ''}</div>
                  {Boolean(b.upiId) && <div>UPI: <strong>{String(b.upiId)}</strong></div>}
                </div>
                {!b.isPrimary && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.post(`/retailer/finance/bank-details/${String(b._id)}/primary`);
                      onNotifySuccess('Primary settlement bank account updated');
                      await refetchDash();
                    }}
                  >
                    Set as Primary Account
                  </Button>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 12 & 13. STATEMENTS & FINANCIAL REPORTS / RECONCILIATION */}
      {(activeSection === 'fin_statements' || activeSection === 'fin_reports') && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-black text-slate-900">Download Auditable Financial Statements</h3>
                <p className="text-xs text-slate-500">Generated strictly from persisted B2C orders, commissions, tax records, refunds & bank payouts.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={statementType}
                  onChange={(e) => setStatementType(e.target.value as typeof statementType)}
                  className="px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white"
                >
                  <option value="monthly_summary">Monthly Financial Summary</option>
                  <option value="annual_financial">Annual Financial Statement</option>
                  <option value="sales">Sales Statement</option>
                  <option value="commission">Platform Commission Statement</option>
                  <option value="tax_gst">GST & Tax Report</option>
                  <option value="payout">Payout Statement</option>
                  <option value="refund">Refunds Statement</option>
                  <option value="reconciliation">Reconciliation Report</option>
                  <option value="full_ledger">Full Categorized Ledger</option>
                </select>
                <Button size="sm" onClick={() => handleDownloadStatement('pdf')} disabled={Boolean(downloadingFormat)}>PDF</Button>
                <Button size="sm" variant="outline" onClick={() => handleDownloadStatement('xlsx')} disabled={Boolean(downloadingFormat)}>Excel</Button>
                <Button size="sm" variant="outline" onClick={() => handleDownloadStatement('csv')} disabled={Boolean(downloadingFormat)}>CSV</Button>
              </div>
            </div>
          </Card>

          {reconciliationData && (
            <Card className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <h4 className="text-sm font-black text-slate-900">Financial Reconciliation Checks</h4>
                  <StatusPillBadge status={reconciliationData.reconciliationStatus} />
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.post('/retailer/finance/reconciliation/refresh');
                    await refetchRecon();
                    onNotifySuccess('Reconciliation audit refreshed');
                  }}
                >
                  Re-run Reconciliation
                </Button>
              </div>
              <div className="space-y-2">
                {(reconciliationData.checks || []).map((c: Record<string, unknown>) => (
                  <div key={String(c.checkCode)} className="p-3 rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                    <div>
                      <div className="font-bold text-slate-900">{String(c.label)}</div>
                      <div className="text-slate-500">{String(c.details)}</div>
                    </div>
                    <div className="flex items-center gap-4">
                      <span>Expected: <strong>{formatINR(Number(c.expectedPaise || 0))}</strong></span>
                      <span>Actual: <strong>{formatINR(Number(c.actualPaise || 0))}</strong></span>
                      <span>Variance: <strong className={Number(c.variancePaise || 0) === 0 ? 'text-emerald-700' : 'text-orange-700'}>{formatINR(Number(c.variancePaise || 0))}</strong></span>
                      <StatusPillBadge status={String(c.status)} />
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-5">
            <h4 className="text-sm font-black text-slate-900 mb-3">Generated Statement Archive ({statementsHistory.length})</h4>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Statement Ref</th>
                    <th className="py-2 pr-3">Type</th>
                    <th className="py-2 pr-3">Format</th>
                    <th className="py-2 pr-3">Rows</th>
                    <th className="py-2 pr-3 text-right">Net Earnings</th>
                    <th className="py-2">Generated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {statementsHistory.map((st: Record<string, unknown>) => (
                    <tr key={String(st._id)}>
                      <td className="py-2.5 pr-3 font-bold">{String(st.statementRef)}</td>
                      <td className="py-2.5 pr-3 capitalize">{String(st.statementType).replace(/_/g, ' ')}</td>
                      <td className="py-2.5 pr-3 uppercase">{String(st.format)}</td>
                      <td className="py-2.5 pr-3">{Number(st.rowCount || 0)}</td>
                      <td className="py-2.5 pr-3 text-right font-bold">{formatINR(Number(st.totalNetEarningsPaise || 0))}</td>
                      <td className="py-2.5">{st.createdAt ? formatDateIST(String(st.createdAt)) : '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!statementsHistory.length && <p className="text-center text-xs text-slate-400 py-6">Download any statement above to build your audit archive.</p>}
            </div>
          </Card>
        </div>
      )}

      {/* 14. SETTLEMENT SETTINGS */}
      {activeSection === 'fin_settings' && settingsForm && (
        <Card className="p-5">
          <h3 className="text-sm font-black text-slate-900 mb-4 flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600" /> Settlement, Payout & Tax Preferences
          </h3>
          <form onSubmit={handleSaveSettings} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            <div>
              <label className="block font-bold text-slate-700 mb-1">Payout Frequency</label>
              <select
                value={String(settingsForm.payoutFrequency || 'weekly')}
                onChange={(e) => setSettingsForm({ ...settingsForm, payoutFrequency: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="biweekly">Biweekly</option>
                <option value="monthly">Monthly</option>
                <option value="manual">Manual Request</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Preferred Payout Method</label>
              <select
                value={String(settingsForm.preferredPayoutMethod || 'bank_transfer')}
                onChange={(e) => setSettingsForm({ ...settingsForm, preferredPayoutMethod: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="bank_transfer">Bank Transfer</option>
                <option value="imps">IMPS</option>
                <option value="neft">NEFT</option>
                <option value="rtgs">RTGS</option>
                <option value="upi">UPI</option>
              </select>
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">Min Payout Threshold (₹)</label>
              <input
                type="number"
                min={1}
                value={Math.round(Number(settingsForm.minimumPayoutThresholdPaise || 10000) / 100)}
                onChange={(e) =>
                  setSettingsForm({
                    ...settingsForm,
                    minimumPayoutThresholdPaise: toPaiseInput(Number(e.target.value || 100)),
                  })
                }
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">GSTIN</label>
              <input
                value={String(settingsForm.gstin || '')}
                onChange={(e) => setSettingsForm({ ...settingsForm, gstin: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 border rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">PAN</label>
              <input
                value={String(settingsForm.pan || '')}
                onChange={(e) => setSettingsForm({ ...settingsForm, pan: e.target.value.toUpperCase() })}
                className="w-full px-3 py-2 border rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">GST Filing Frequency</label>
              <select
                value={String(settingsForm.gstFilingFrequency || 'monthly')}
                onChange={(e) => setSettingsForm({ ...settingsForm, gstFilingFrequency: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="monthly">Monthly</option>
                <option value="quarterly">Quarterly (QRMP)</option>
              </select>
            </div>
            <label className="flex items-center gap-2 font-bold text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoSettlementEnabled)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoSettlementEnabled: e.target.checked })}
              />
              Enable Auto-Settlement Batching
            </label>
            <label className="flex items-center gap-2 font-bold text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.autoHoldOnBankChange)}
                onChange={(e) => setSettingsForm({ ...settingsForm, autoHoldOnBankChange: e.target.checked })}
              />
              Hold Payouts on Bank Account Change
            </label>
            <label className="flex items-center gap-2 font-bold text-slate-700">
              <input
                type="checkbox"
                checked={Boolean(settingsForm.includePosInGrossSales)}
                onChange={(e) => setSettingsForm({ ...settingsForm, includePosInGrossSales: e.target.checked })}
              />
              Include Counter POS in Gross Sales
            </label>
            <div className="sm:col-span-2 lg:col-span-3 flex justify-end">
              <Button type="submit" disabled={savingSettings}>
                {savingSettings ? 'Saving...' : isHindi ? 'सेटिंग्स सहेजें' : 'Save Settlement Settings'}
              </Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
