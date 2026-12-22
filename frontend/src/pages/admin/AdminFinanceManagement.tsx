import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Banknote,
  BookOpen,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Download,
  FileSpreadsheet,
  Filter,
  Landmark,
  Layers,
  Lock,
  Percent,
  Plus,
  Printer,
  ReceiptIndianRupee,
  RefreshCcw,
  RotateCcw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Store,
  TrendingUp,
  Wallet,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const FINANCE_SIDEBAR_TABS = new Set([
  'fin-dashboard',
  'fin-pay-all',
  'fin-pay-b2c',
  'fin-pay-b2b',
  'fin-pay-upi',
  'fin-pay-card',
  'fin-pay-cod',
  'fin-pay-wallet',
  'fin-pay-refunds',
  'fin-pay-failed',
  'fin-payout-retailer',
  'fin-payout-wholesaler',
  'fin-payout-pending',
  'fin-payout-processing',
  'fin-payout-successful',
  'fin-payout-failed',
  'fin-payout-reconciliation',
  'fin-comm-records',
  'fin-tax-records',
  'fin-tax-reconciliation',
  'fin-receivables',
  'fin-payables',
  'fin-ledger',
  'fin-journal',
  'fin-reconciliation',
  'fin-settlement-reports',
  'fin-analytics',
  'fin-settings',
]);

function tone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (['verified', 'settled', 'reconciled', 'processed', 'successful', 'collected', 'paid', 'posted', 'approved', 'matched', 'resolved', 'earned'].includes(status || ''))
    return 'green';
  if (['processing', 'under_review', 'partial', 'adjusted', 'eligible'].includes(status || '')) return 'blue';
  if (['pending', 'initiated', 'pending_approval', 'draft', 'on_hold', 'requested', 'short_collected', 'open'].includes(status || ''))
    return 'amber';
  if (['failed', 'rejected', 'reversed', 'overdue', 'amount_mismatch', 'unmatched', 'duplicate', 'disputed'].includes(status || ''))
    return 'red';
  return 'slate';
}

function downloadFile(url: string, filename: string) {
  api
    .get(url, { responseType: 'blob' })
    .then((res) => {
      const blob = new Blob([res.data]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    })
    .catch(() => {});
}

export function AdminFinanceManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab?: (tabId: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const f = (k: string, dv?: string) => t(`admin:financeMgmt.${k}`, { defaultValue: dv || k });
  const st = (s?: string) => (s ? t(`admin:financeMgmt.statuses.${s}`, { defaultValue: s.replace(/_/g, ' ') }) : '—');

  const [range, setRange] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [channel, setChannel] = useState('all');
  const [methodFilter, setMethodFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);

  // Modals / Forms
  const [codVerifyTarget, setCodVerifyTarget] = useState<any>(null);
  const [codCollectedRupees, setCodCollectedRupees] = useState('');
  const [codRemitNow, setCodRemitNow] = useState(true);

  const [payoutModal, setPayoutModal] = useState<{ item: any; action: string } | null>(null);
  const [payoutUtr, setPayoutUtr] = useState('');
  const [payoutReason, setPayoutReason] = useState('');

  const [reconResolveTarget, setReconResolveTarget] = useState<any>(null);
  const [reconNote, setReconNote] = useState('');
  const [reconExtRef, setReconExtRef] = useState('');

  const [recvPayTarget, setRecvPayTarget] = useState<any>(null);
  const [recvPayRupees, setRecvPayRupees] = useState('');
  const [recvPayMethod, setRecvPayMethod] = useState('upi');
  const [recvPayRef, setRecvPayRef] = useState('');

  const [journalOpen, setJournalOpen] = useState(false);
  const [jrnDesc, setJrnDesc] = useState('');
  const [jrnRef, setJrnRef] = useState('');
  const [jrnChannel, setJrnChannel] = useState<'b2c' | 'b2b' | 'platform'>('platform');
  const [jrnStageApproval, setJrnStageApproval] = useState(false);
  const [jrnLines, setJrnLines] = useState([
    { accountCode: '1020', debitRupees: '', creditRupees: '', memo: '' },
    { accountCode: '4030', debitRupees: '', creditRupees: '', memo: '' },
  ]);

  const [reverseTarget, setReverseTarget] = useState<any>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [reportView, setReportView] = useState<'trial_balance' | 'profit_loss' | 'balance_sheet' | 'cash_flow'>('trial_balance');
  const [busy, setBusy] = useState(false);

  const invalidateFinance = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('admin-fin') });
    qc.invalidateQueries({ queryKey: ['admin-business-overview'] });
  };

  // Queries gated by active tab
  const dashboardQ = useQuery({
    queryKey: ['admin-fin-dashboard', range, fromDate, toDate, channel, methodFilter],
    enabled: tab === 'fin-dashboard' || tab === 'fin-analytics',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/dashboard', {
          params: { range, from: fromDate || undefined, to: toDate || undefined, channel, paymentMethod: methodFilter },
        })
      ).data.data,
  });

  const payScope = useMemo(() => {
    if (tab === 'fin-pay-b2c') return 'b2c';
    if (tab === 'fin-pay-b2b') return 'b2b';
    if (tab === 'fin-pay-upi') return 'upi';
    if (tab === 'fin-pay-card') return 'card';
    if (tab === 'fin-pay-failed') return 'failed';
    return 'all';
  }, [tab]);

  const isPayTxTab = ['fin-pay-all', 'fin-pay-b2c', 'fin-pay-b2b', 'fin-pay-upi', 'fin-pay-card', 'fin-pay-failed'].includes(tab);
  const transactionsQ = useQuery({
    queryKey: ['admin-fin-tx', payScope, search, statusFilter, page, range, fromDate, toDate],
    enabled: isPayTxTab,
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/transactions', {
          params: { scope: payScope, search: search || undefined, status: statusFilter, page, limit: 15, range, from: fromDate || undefined, to: toDate || undefined },
        })
      ).data,
  });

  const codQ = useQuery({
    queryKey: ['admin-fin-cod', search, statusFilter, page],
    enabled: tab === 'fin-pay-cod',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/cod-collections', {
          params: { search: search || undefined, status: statusFilter, page, limit: 15 },
        })
      ).data,
  });

  const walletQ = useQuery({
    queryKey: ['admin-fin-wallet', search, statusFilter, page],
    enabled: tab === 'fin-pay-wallet',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/wallet-ledger', {
          params: { search: search || undefined, type: statusFilter, page, limit: 15 },
        })
      ).data,
  });

  const refundsQ = useQuery({
    queryKey: ['admin-fin-refunds', search, statusFilter, page],
    enabled: tab === 'fin-pay-refunds',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/refunds', {
          params: { search: search || undefined, status: statusFilter, page, limit: 15 },
        })
      ).data,
  });

  const payoutScope = useMemo(() => {
    if (tab === 'fin-payout-retailer') return 'retailer';
    if (tab === 'fin-payout-wholesaler') return 'wholesaler';
    if (tab === 'fin-payout-pending') return 'pending';
    if (tab === 'fin-payout-processing') return 'processing';
    if (tab === 'fin-payout-successful') return 'successful';
    if (tab === 'fin-payout-failed') return 'failed';
    return 'all';
  }, [tab]);

  const isPayoutTab = ['fin-payout-retailer', 'fin-payout-wholesaler', 'fin-payout-pending', 'fin-payout-processing', 'fin-payout-successful', 'fin-payout-failed'].includes(tab);
  const payoutsQ = useQuery({
    queryKey: ['admin-fin-payouts', payoutScope, search, page, range],
    enabled: isPayoutTab,
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/payouts', {
          params: { scope: payoutScope, search: search || undefined, page, limit: 15, range },
        })
      ).data,
  });

  const reconQ = useQuery({
    queryKey: ['admin-fin-recon', tab, statusFilter, page],
    enabled: tab === 'fin-reconciliation' || tab === 'fin-payout-reconciliation',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/reconciliation', {
          params: {
            reconType: tab === 'fin-payout-reconciliation' ? 'payout' : 'all',
            matchStatus: statusFilter,
            page,
            limit: 15,
          },
        })
      ).data,
  });

  const commTaxView = tab === 'fin-comm-records' ? 'commission' : tab === 'fin-tax-reconciliation' ? 'reconciliation' : 'tax';
  const isCommTaxTab = ['fin-comm-records', 'fin-tax-records', 'fin-tax-reconciliation'].includes(tab);
  const commTaxQ = useQuery({
    queryKey: ['admin-fin-commtax', commTaxView, statusFilter, channel, page],
    enabled: isCommTaxTab,
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/commission-tax', {
          params: { view: commTaxView, status: statusFilter, channel, page, limit: 15 },
        })
      ).data,
  });

  const receivablesQ = useQuery({
    queryKey: ['admin-fin-receivables', search, statusFilter, page],
    enabled: tab === 'fin-receivables',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/receivables', {
          params: { search: search || undefined, status: statusFilter, page, limit: 15 },
        })
      ).data,
  });

  const payablesQ = useQuery({
    queryKey: ['admin-fin-payables', search, statusFilter, channel, page],
    enabled: tab === 'fin-payables',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/payables', {
          params: { search: search || undefined, status: statusFilter, payeeType: channel === 'b2b' ? 'wholesaler' : channel === 'b2c' ? 'shop' : 'all', page, limit: 15 },
        })
      ).data,
  });

  const ledgerQ = useQuery({
    queryKey: ['admin-fin-ledger', statusFilter],
    enabled: tab === 'fin-ledger' || journalOpen,
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/ledger', {
          params: { accountCode: statusFilter !== 'all' ? statusFilter : undefined },
        })
      ).data.data,
  });

  const journalsQ = useQuery({
    queryKey: ['admin-fin-journals', search, statusFilter, page],
    enabled: tab === 'fin-journal',
    queryFn: async () =>
      (
        await api.get('/admin/finance-management/journal-entries', {
          params: { search: search || undefined, status: statusFilter, page, limit: 15 },
        })
      ).data,
  });

  const settlementReportsQ = useQuery({
    queryKey: ['admin-fin-stl-reports'],
    enabled: tab === 'fin-settlement-reports',
    queryFn: async () => (await api.get('/admin/finance-management/settlement-reports')).data.data,
  });

  const statementsQ = useQuery({
    queryKey: ['admin-fin-statements'],
    enabled: tab === 'fin-settlement-reports' || tab === 'fin-analytics' || tab === 'fin-ledger',
    queryFn: async () => (await api.get('/admin/finance-management/reports')).data.data,
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-fin-analytics'],
    enabled: tab === 'fin-analytics',
    queryFn: async () => (await api.get('/admin/finance-management/analytics')).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-fin-settings'],
    enabled: tab === 'fin-settings',
    queryFn: async () => (await api.get('/admin/finance-management/settings')).data.data,
  });
  const [settingsDraft, setSettingsDraft] = useState<any>(null);
  const currentSettings = settingsDraft || settingsQ.data;

  // Actions
  const handleVerifyPayment = async (paymentId: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/transactions/${paymentId}/verify`, {});
      onNotify(f('paymentVerifiedToast', 'Payment verified and posted to double-entry ledger'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to verify payment'));
    } finally {
      setBusy(false);
    }
  };

  const handleCodVerify = async () => {
    if (!codVerifyTarget) return;
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/cod-collections/${codVerifyTarget.orderId}/verify`, {
        collectedAmountPaise: Math.round(Number(codCollectedRupees || 0) * 100),
        remitNow: codRemitNow,
      });
      setCodVerifyTarget(null);
      onNotify(f('codVerifiedToast', 'COD collection verified & reconciled'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'COD verification failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRefundTransition = async (id: string, nextStatus: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/refunds/${id}/transition`, { status: nextStatus });
      onNotify(`${f('refundUpdatedToast', 'Refund status updated')}: ${st(nextStatus)}`);
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Refund update failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleGeneratePayouts = async () => {
    setBusy(true);
    try {
      const res = await api.post('/admin/finance-management/payouts/generate', {
        sellerType: tab === 'fin-payout-retailer' ? 'shop' : tab === 'fin-payout-wholesaler' ? 'wholesaler' : undefined,
      });
      onNotify(res.data?.message || 'Payout batches evaluated');
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to generate payouts'));
    } finally {
      setBusy(false);
    }
  };

  const handlePayoutActionSubmit = async () => {
    if (!payoutModal) return;
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/payouts/${payoutModal.item._id}/action`, {
        action: payoutModal.action,
        utrNumber: payoutUtr || undefined,
        reason: payoutReason || undefined,
      });
      setPayoutModal(null);
      setPayoutUtr('');
      setPayoutReason('');
      onNotify(f('payoutUpdatedToast', 'Payout updated'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Payout action failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRunRecon = async () => {
    setBusy(true);
    try {
      const res = await api.post('/admin/finance-management/reconciliation/run', {
        scope: tab === 'fin-payout-reconciliation' ? 'payout' : 'all',
      });
      onNotify(res.data?.message || 'Reconciliation completed');
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Reconciliation failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleResolveRecon = async () => {
    if (!reconResolveTarget || !reconNote.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/reconciliation/${reconResolveTarget._id}/resolve`, {
        resolutionNote: reconNote.trim(),
        externalRef: reconExtRef.trim() || undefined,
      });
      setReconResolveTarget(null);
      setReconNote('');
      setReconExtRef('');
      onNotify(f('reconResolvedToast', 'Reconciliation resolved'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to resolve reconciliation'));
    } finally {
      setBusy(false);
    }
  };

  const handleReconcileTax = async (id: string, status: 'reconciled' | 'adjusted') => {
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/tax/${id}/reconcile`, { reconciliationStatus: status });
      onNotify(f('taxReconciledToast', 'Tax record updated'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to reconcile tax'));
    } finally {
      setBusy(false);
    }
  };

  const handleRecordReceivablePayment = async () => {
    if (!recvPayTarget) return;
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/receivables/${recvPayTarget._id}/payment`, {
        amountPaise: Math.round(Number(recvPayRupees || 0) * 100),
        method: recvPayMethod,
        reference: recvPayRef || undefined,
      });
      setRecvPayTarget(null);
      setRecvPayRupees('');
      setRecvPayRef('');
      onNotify(f('receivablePaidToast', 'Receivable repayment recorded'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to record receivable payment'));
    } finally {
      setBusy(false);
    }
  };

  const jrnTotals = useMemo(() => {
    const debitPaise = jrnLines.reduce((s, l) => s + Math.round(Number(l.debitRupees || 0) * 100), 0);
    const creditPaise = jrnLines.reduce((s, l) => s + Math.round(Number(l.creditRupees || 0) * 100), 0);
    return { debitPaise, creditPaise, balanced: debitPaise > 0 && debitPaise === creditPaise };
  }, [jrnLines]);

  const handleCreateJournal = async () => {
    setBusy(true);
    try {
      await api.post('/admin/finance-management/journal-entries', {
        sourceEvent: 'MANUAL_FINANCE_ENTRY',
        sourceType: 'manual',
        reference: jrnRef || undefined,
        channel: jrnChannel,
        description: jrnDesc,
        stageForApproval: jrnStageApproval,
        lines: jrnLines.map((l) => ({
          accountCode: l.accountCode,
          debitPaise: Math.round(Number(l.debitRupees || 0) * 100),
          creditPaise: Math.round(Number(l.creditRupees || 0) * 100),
          memo: l.memo || '',
        })),
      });
      setJournalOpen(false);
      setJrnDesc('');
      setJrnRef('');
      onNotify(f('journalPostedToast', 'Balanced double-entry journal recorded'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to create journal entry'));
    } finally {
      setBusy(false);
    }
  };

  const handleApproveJournal = async (id: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/journal-entries/${id}/approve`, {});
      onNotify(f('journalApprovedToast', 'Journal approved & posted to General Ledger'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Journal approval failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleReverseJournal = async () => {
    if (!reverseTarget || !reverseReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/finance-management/journal-entries/${reverseTarget._id}/reverse`, {
        reason: reverseReason.trim(),
      });
      setReverseTarget(null);
      setReverseReason('');
      onNotify(f('journalReversedToast', 'Reversal journal created (original preserved)'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Journal reversal failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!currentSettings) return;
    setBusy(true);
    try {
      await api.put('/admin/finance-management/settings', {
        fiscalYearStartMonth: Number(currentSettings.fiscalYearStartMonth || 4),
        defaultGstRatePercent: Number(currentSettings.defaultGstRatePercent || 5),
        platformOriginState: currentSettings.platformOriginState,
        requireMakerCheckerForPayouts: Boolean(currentSettings.requireMakerCheckerForPayouts),
        requireMakerCheckerForJournals: Boolean(currentSettings.requireMakerCheckerForJournals),
        autoPostJournalsOnVerifiedEvents: Boolean(currentSettings.autoPostJournalsOnVerifiedEvents),
        settlementCycleDays: Number(currentSettings.settlementCycleDays || 7),
        roundingPolicy: currentSettings.roundingPolicy || 'nearest_paise',
      });
      setSettingsDraft(null);
      onNotify(f('settingsSavedToast', 'Finance settings saved'));
      invalidateFinance();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save finance settings'));
    } finally {
      setBusy(false);
    }
  };

  const filterBar = (
    <Card className="p-3.5 bg-white/95 border border-slate-200/80 shadow-sm">
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder={f('searchPlaceholder', 'Search ref, order #, seller, UTR...')}
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <select
          value={range}
          onChange={(e) => {
            setRange(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
        >
          <option value="all">{f('ranges.all', 'All Time')}</option>
          <option value="today">{f('ranges.today', 'Today')}</option>
          <option value="yesterday">{f('ranges.yesterday', 'Yesterday')}</option>
          <option value="7d">{f('ranges.7d', 'Last 7 Days')}</option>
          <option value="30d">{f('ranges.30d', 'Last 30 Days')}</option>
          <option value="this_month">{f('ranges.this_month', 'This Month')}</option>
          <option value="prev_month">{f('ranges.prev_month', 'Previous Month')}</option>
          <option value="this_year">{f('ranges.this_year', 'This Year')}</option>
          <option value="custom">{f('ranges.custom', 'Custom')}</option>
        </select>
        {range === 'custom' && (
          <>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1.5 text-xs border border-slate-200 rounded-lg" />
          </>
        )}
        <select
          value={channel}
          onChange={(e) => {
            setChannel(e.target.value);
            setPage(1);
          }}
          className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white"
        >
          <option value="all">{f('allChannels', 'B2C & B2B')}</option>
          <option value="b2c">{f('b2cOnly', 'B2C Retail')}</option>
          <option value="b2b">{f('b2bOnly', 'B2B Wholesale')}</option>
        </select>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSearch('');
            setStatusFilter('all');
            setChannel('all');
            setRange('all');
            invalidateFinance();
          }}
        >
          <RefreshCcw className="w-3.5 h-3.5 mr-1" />
          {f('refresh', 'Refresh')}
        </Button>
      </div>
    </Card>
  );

  // =========================================================================
  // 1. FINANCE DASHBOARD (20 KPIs + BREAKDOWN + TAX + CHARTS)
  // =========================================================================
  if (tab === 'fin-dashboard') {
    const k = dashboardQ.data?.kpis || {};
    const meta = dashboardQ.data?.summaryMeta || {};
    const tax = dashboardQ.data?.taxBreakdown || {};
    const methods = dashboardQ.data?.methodTotals || {};
    const trend: any[] = dashboardQ.data?.dailyTrend || [];

    const kpiCards: Array<{
      key: string;
      label: string;
      value: string;
      sub: string;
      toneClass: string;
      targetTab: string;
      icon: React.ReactNode;
    }> = [
      { key: 'gmv', label: f('kpi.gmv'), value: formatINR(k.grossMerchandiseValuePaise || 0), sub: f('kpi.gmvSub'), toneClass: 'border-l-blue-600', targetTab: 'fin-pay-all', icon: <TrendingUp className="w-4 h-4 text-blue-600" /> },
      { key: 'grossRev', label: f('kpi.grossPlatformRevenue'), value: formatINR(k.grossPlatformRevenuePaise || 0), sub: f('kpi.grossRevSub'), toneClass: 'border-l-emerald-600', targetTab: 'fin-comm-records', icon: <Coins className="w-4 h-4 text-emerald-600" /> },
      { key: 'netRev', label: f('kpi.netPlatformRevenue'), value: formatINR(k.netPlatformRevenuePaise || 0), sub: f('kpi.netRevSub'), toneClass: 'border-l-teal-600', targetTab: 'fin-settlement-reports', icon: <Landmark className="w-4 h-4 text-teal-600" /> },
      { key: 'b2cPay', label: f('kpi.b2cPayments'), value: formatINR(k.b2cPaymentsPaise || 0), sub: f('kpi.b2cPaySub'), toneClass: 'border-l-sky-600', targetTab: 'fin-pay-b2c', icon: <CreditCard className="w-4 h-4 text-sky-600" /> },
      { key: 'b2bPay', label: f('kpi.b2bPayments'), value: formatINR(k.b2bPaymentsPaise || 0), sub: f('kpi.b2bPaySub'), toneClass: 'border-l-indigo-600', targetTab: 'fin-pay-b2b', icon: <Store className="w-4 h-4 text-indigo-600" /> },
      { key: 'comm', label: f('kpi.totalCommission'), value: formatINR(k.totalCommissionEarnedPaise || 0), sub: f('kpi.commSub'), toneClass: 'border-l-violet-600', targetTab: 'fin-comm-records', icon: <Percent className="w-4 h-4 text-violet-600" /> },
      { key: 'taxCol', label: f('kpi.taxCollected'), value: formatINR(k.totalTaxCollectedPaise || 0), sub: f('kpi.taxColSub'), toneClass: 'border-l-amber-500', targetTab: 'fin-tax-records', icon: <ReceiptIndianRupee className="w-4 h-4 text-amber-600" /> },
      { key: 'taxPay', label: f('kpi.taxPayable'), value: formatINR(k.totalTaxPayablePaise || 0), sub: f('kpi.taxPaySub'), toneClass: 'border-l-orange-500', targetTab: 'fin-tax-reconciliation', icon: <Scale className="w-4 h-4 text-orange-600" /> },
      { key: 'refunds', label: f('kpi.refundsProcessed'), value: formatINR(k.totalRefundsProcessedPaise || 0), sub: `${meta.processedRefundsCount || 0} ${f('kpi.items')}`, toneClass: 'border-l-rose-500', targetTab: 'fin-pay-refunds', icon: <RotateCcw className="w-4 h-4 text-rose-600" /> },
      { key: 'settled', label: f('kpi.payoutsCompleted'), value: formatINR(k.totalPayoutsCompletedPaise || 0), sub: `${meta.completedSettlementCount || 0} ${f('kpi.batches')}`, toneClass: 'border-l-emerald-500', targetTab: 'fin-payout-successful', icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" /> },
      { key: 'pendingPayout', label: f('kpi.pendingPayouts'), value: formatINR(k.pendingPayoutsPaise || 0), sub: `${k.pendingPayoutsCount || 0} ${f('kpi.queued')}`, toneClass: 'border-l-amber-600', targetTab: 'fin-payout-pending', icon: <Clock className="w-4 h-4 text-amber-600" /> },
      { key: 'receivables', label: f('kpi.outstandingReceivables'), value: formatINR(k.outstandingReceivablesPaise || 0), sub: f('kpi.receivablesSub'), toneClass: 'border-l-blue-500', targetTab: 'fin-receivables', icon: <ArrowDownRight className="w-4 h-4 text-blue-600" /> },
      { key: 'payables', label: f('kpi.outstandingPayables'), value: formatINR(k.outstandingPayablesPaise || 0), sub: f('kpi.payablesSub'), toneClass: 'border-l-purple-500', targetTab: 'fin-payables', icon: <ArrowUpRight className="w-4 h-4 text-purple-600" /> },
      { key: 'retPayables', label: f('kpi.retailerPayables'), value: formatINR(k.retailerPayablesPaise || 0), sub: f('kpi.retPayablesSub'), toneClass: 'border-l-cyan-600', targetTab: 'fin-payout-retailer', icon: <Store className="w-4 h-4 text-cyan-600" /> },
      { key: 'wsPayables', label: f('kpi.wholesalerPayables'), value: formatINR(k.wholesalerPayablesPaise || 0), sub: f('kpi.wsPayablesSub'), toneClass: 'border-l-indigo-500', targetTab: 'fin-payout-wholesaler', icon: <Layers className="w-4 h-4 text-indigo-600" /> },
      { key: 'succTx', label: f('kpi.successfulTx'), value: String(k.successfulTransactionsCount || 0), sub: f('kpi.succTxSub'), toneClass: 'border-l-green-600', targetTab: 'fin-pay-all', icon: <ShieldCheck className="w-4 h-4 text-green-600" /> },
      { key: 'failTx', label: f('kpi.failedTx'), value: String(k.failedTransactionsCount || 0), sub: f('kpi.failTxSub'), toneClass: 'border-l-red-600', targetTab: 'fin-pay-failed', icon: <AlertTriangle className="w-4 h-4 text-red-600" /> },
      { key: 'pendTx', label: f('kpi.pendingPayments'), value: `${k.pendingPaymentsCount || 0} (${formatINR(k.pendingPaymentsPaise || 0)})`, sub: f('kpi.pendTxSub'), toneClass: 'border-l-yellow-500', targetTab: 'fin-pay-all', icon: <Clock className="w-4 h-4 text-yellow-600" /> },
      { key: 'codCol', label: f('kpi.codCollections'), value: formatINR(k.codCollectedPaise || 0), sub: `${f('kpi.pendingShort')}: ${formatINR(k.codPendingPaise || 0)}`, toneClass: 'border-l-lime-600', targetTab: 'fin-pay-cod', icon: <Banknote className="w-4 h-4 text-lime-700" /> },
      { key: 'walletVol', label: f('kpi.walletVolume'), value: formatINR(k.walletVolumePaise || 0), sub: `${k.walletCount || 0} ${f('kpi.txns')}`, toneClass: 'border-l-fuchsia-600', targetTab: 'fin-pay-wallet', icon: <Wallet className="w-4 h-4 text-fuchsia-600" /> },
    ];

    const maxTrend = Math.max(1, ...trend.map((d) => d.gmvPaise || 0));

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{f('dashboardTitle', 'Centralized Finance Command Center')}</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {f('dashboardSubtitle', 'Double-entry ledger, B2C & B2B payment flows, GST tax reconciliation, payouts & receivables')}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('fin-journal')}>
              <BookOpen className="w-4 h-4 mr-1.5" />
              {f('journalEntriesBtn', 'Journal Entries')} ({meta.journalCount || 0})
            </Button>
            <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('fin-reconciliation')}>
              <ShieldCheck className="w-4 h-4 mr-1.5" />
              {f('reconciliationBtn', 'Reconciliation')} ({meta.reconMismatchCount || 0})
            </Button>
            <Button size="sm" onClick={() => downloadFile('/admin/finance-management/reports?export=csv', 'rasahanhub-trial-balance.csv')}>
              <Download className="w-4 h-4 mr-1.5" />
              {f('exportTrialBalance', 'Export Trial Balance')}
            </Button>
          </div>
        </div>

        {filterBar}

        {/* 20 Interactive Finance KPI Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5 gap-3.5">
          {kpiCards.map((c) => (
            <button
              key={c.key}
              type="button"
              onClick={() => onNavigateTab?.(c.targetTab)}
              className={`text-left bg-white/95 rounded-xl border border-slate-200/80 border-l-4 ${c.toneClass} p-4 shadow-sm hover:shadow-md hover:border-blue-300 transition-all`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 line-clamp-1">{c.label}</span>
                {c.icon}
              </div>
              <p className="text-lg font-extrabold text-slate-900 mt-1.5 tabular-nums">{c.value}</p>
              <p className="text-[11px] text-slate-500 mt-1 truncate">{c.sub}</p>
            </button>
          ))}
        </div>

        {/* Analytics Split: GMV vs Platform Revenue Trend + GST & Payment Mode Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="lg:col-span-2 p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">{f('dailyFlowTitle', 'GMV vs Platform Revenue & GST Trend')}</h2>
                <p className="text-xs text-slate-500">{f('dailyFlowSub', 'GMV is tracked separately from Platform Commission Revenue')}</p>
              </div>
              <Badge tone="blue">{trend.length} {f('daysLabel', 'days')}</Badge>
            </div>
            {trend.length === 0 ? (
              <EmptyState title={f('noTrendTitle', 'No verified transactions in window')} description={f('noTrendDesc', 'Adjust date range or channel filters to inspect activity.')} />
            ) : (
              <div className="space-y-2.5">
                {trend.map((d) => (
                  <div key={d.date} className="grid grid-cols-12 items-center gap-2 text-xs">
                    <span className="col-span-3 font-medium text-slate-600">{d.date}</span>
                    <div className="col-span-5 h-3 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-blue-600 to-sky-400 rounded-full"
                        style={{ width: `${Math.max(4, Math.round((d.gmvPaise / maxTrend) * 100))}%` }}
                      />
                    </div>
                    <span className="col-span-2 text-right font-semibold text-slate-800">{formatINR(d.gmvPaise)}</span>
                    <span className="col-span-2 text-right font-semibold text-emerald-700">+{formatINR(d.revenuePaise)}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-4">
            <div>
              <h2 className="text-sm font-bold text-slate-900">{f('gstBreakdownTitle', 'GST Tax Breakdown')}</h2>
              <div className="mt-3 space-y-2 text-xs">
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-600">CGST</span>
                  <span className="font-bold text-slate-900">{formatINR(tax.cgstPaise || 0)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-600">SGST</span>
                  <span className="font-bold text-slate-900">{formatINR(tax.sgstPaise || 0)}</span>
                </div>
                <div className="flex justify-between py-1 border-b border-slate-100">
                  <span className="text-slate-600">IGST</span>
                  <span className="font-bold text-slate-900">{formatINR(tax.igstPaise || 0)}</span>
                </div>
                <div className="flex justify-between py-1 text-rose-600">
                  <span>{f('refundTaxReversed', 'Refund Tax Reversed')}</span>
                  <span className="font-bold">-{formatINR(tax.refundAdjustedPaise || 0)}</span>
                </div>
              </div>
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wide text-slate-500">{f('methodMixTitle', 'Verified Payment Methods')}</h3>
              <div className="mt-2 space-y-1.5 text-xs">
                {Object.entries(methods).length === 0 ? (
                  <p className="text-slate-400">{f('noVerifiedPayments', 'No verified digital payments yet')}</p>
                ) : (
                  Object.entries(methods).map(([mode, info]: [string, any]) => (
                    <div key={mode} className="flex items-center justify-between bg-slate-50 px-2.5 py-1.5 rounded-lg">
                      <span className="font-semibold uppercase text-slate-700">{mode.replace(/_/g, ' ')} ({info.count})</span>
                      <span className="font-bold text-slate-900">{formatINR(info.amountPaise || 0)}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. PAYMENT TRANSACTIONS (ALL, B2C, B2B, UPI, CARD, FAILED)
  // =========================================================================
  if (isPayTxTab) {
    const items: any[] = transactionsQ.data?.data || [];
    const meta = transactionsQ.data?.meta || { total: 0, page: 1, totalPages: 1 };
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{f('paymentsSubtitle', 'Real-time payment verification, gateway refs, and B2C/B2B channel filtering')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/finance-management/transactions?scope=${payScope}&export=csv`, `transactions-${payScope}.csv`)}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/finance-management/transactions?scope=${payScope}&export=xls`, `transactions-${payScope}.xls`)}>
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel
            </Button>
          </div>
        </div>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 uppercase">
              <tr>
                <th className="p-3">{f('cols.paymentRef', 'Payment Ref')}</th>
                <th className="p-3">{f('cols.order', 'Order')}</th>
                <th className="p-3">{f('cols.channel', 'Channel')}</th>
                <th className="p-3">{f('cols.payer', 'Payer')}</th>
                <th className="p-3">{f('cols.seller', 'Seller')}</th>
                <th className="p-3">{f('cols.mode', 'Mode')}</th>
                <th className="p-3 text-right">{f('cols.amount', 'Amount')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3">{f('cols.date', 'Date')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr>
                  <td colSpan={10} className="p-8 text-center text-slate-500">{f('emptyTransactions', 'No payment transactions match these filters.')}</td>
                </tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id} className="hover:bg-blue-50/30">
                    <td className="p-3 font-semibold text-slate-900">{r.paymentRef}</td>
                    <td className="p-3 text-blue-700 font-medium">{r.orderNumber}</td>
                    <td className="p-3 uppercase"><Badge tone={r.channel === 'b2b' ? 'blue' : 'slate'}>{r.channel}</Badge></td>
                    <td className="p-3">{r.payerName}</td>
                    <td className="p-3">{r.sellerName}</td>
                    <td className="p-3 uppercase font-medium">{r.mode}</td>
                    <td className="p-3 text-right font-bold">{formatINR(r.amountPaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                    <td className="p-3 text-slate-500">{formatDateIST(r.createdAt)}</td>
                    <td className="p-3 text-right">
                      {r.status !== 'verified' && r.status !== 'refunded' && r.gatewayPaymentId && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleVerifyPayment(r._id)}>
                          {f('verifyBtn', 'Verify')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>{f('totalRecords', 'Total')}: {meta.total}</span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{f('prev', 'Prev')}</Button>
            <span className="px-2 py-1">{page} / {meta.totalPages || 1}</span>
            <Button size="sm" variant="outline" disabled={page >= (meta.totalPages || 1)} onClick={() => setPage((p) => p + 1)}>{f('next', 'Next')}</Button>
          </div>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. COD COLLECTIONS
  // =========================================================================
  if (tab === 'fin-pay-cod') {
    const items: any[] = codQ.data?.data || [];
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-pay-cod', 'COD Collections')}</h1>
          <p className="text-xs text-slate-500">{f('codSubtitle', 'Verify delivery partner cash collections & reconcile COD clearing ledger')}</p>
        </div>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">COD Ref</th>
                <th className="p-3">{f('cols.order', 'Order')}</th>
                <th className="p-3">{f('cols.customer', 'Customer')}</th>
                <th className="p-3">{f('cols.seller', 'Seller')}</th>
                <th className="p-3">{f('cols.partner', 'Delivery Partner')}</th>
                <th className="p-3 text-right">{f('cols.orderAmount', 'Order Amount')}</th>
                <th className="p-3 text-right">{f('cols.collected', 'Collected')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3">{f('cols.remittance', 'Remittance')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={10} className="p-8 text-center text-slate-500">{f('emptyCod', 'No Cash on Delivery orders found.')}</td></tr>
              ) : (
                items.map((c) => (
                  <tr key={c._id} className="hover:bg-blue-50/30">
                    <td className="p-3 font-semibold">{c.codRef}</td>
                    <td className="p-3 font-medium text-blue-700">{c.orderNumber}</td>
                    <td className="p-3">{c.customerName}</td>
                    <td className="p-3">{c.sellerName}</td>
                    <td className="p-3">{c.deliveryPartnerName || '—'}</td>
                    <td className="p-3 text-right font-semibold">{formatINR(c.orderAmountPaise)}</td>
                    <td className="p-3 text-right font-bold text-emerald-700">{formatINR(c.collectedAmountPaise)}</td>
                    <td className="p-3"><Badge tone={tone(c.collectionStatus)}>{st(c.collectionStatus)}</Badge></td>
                    <td className="p-3"><Badge tone={tone(c.remittanceStatus)}>{st(c.remittanceStatus)}</Badge></td>
                    <td className="p-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCodVerifyTarget(c);
                          setCodCollectedRupees(String(((c.collectedAmountPaise || c.orderAmountPaise) / 100).toFixed(2)));
                          setCodRemitNow(true);
                        }}
                      >
                        {f('verifyCodBtn', 'Verify Cash')}
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {codVerifyTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{f('verifyCodTitle', 'Verify COD Collection')} ({codVerifyTarget.orderNumber})</h3>
                <button onClick={() => setCodVerifyTarget(null)}><X className="w-4 h-4" /></button>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">{f('collectedAmountLabel', 'Collected Amount (₹)')}</label>
                <input type="number" value={codCollectedRupees} onChange={(e) => setCodCollectedRupees(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <label className="flex items-center gap-2 text-xs font-medium">
                <input type="checkbox" checked={codRemitNow} onChange={(e) => setCodRemitNow(e.target.checked)} />
                {f('remitNowLabel', 'Mark remitted & reconcile COD clearing immediately')}
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setCodVerifyTarget(null)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy} onClick={handleCodVerify}>{f('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 4. WALLET LEDGER & REFUNDS
  // =========================================================================
  if (tab === 'fin-pay-wallet') {
    const items: any[] = walletQ.data?.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-pay-wallet', 'Wallet Transactions')}</h1>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">{f('cols.reference', 'Reference')}</th>
                <th className="p-3">{f('cols.customer', 'User')}</th>
                <th className="p-3">{f('cols.type', 'Type')}</th>
                <th className="p-3 text-right">{f('cols.amount', 'Amount')}</th>
                <th className="p-3 text-right">{f('cols.balanceAfter', 'Balance After')}</th>
                <th className="p-3">{f('cols.description', 'Description')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3">{f('cols.date', 'Date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{f('emptyWallet', 'No wallet ledger entries found.')}</td></tr>
              ) : (
                items.map((w) => (
                  <tr key={w._id}>
                    <td className="p-3 font-semibold">{w.reference}</td>
                    <td className="p-3">{w.userId?.fullName || 'Customer'}</td>
                    <td className="p-3 uppercase"><Badge tone={w.type === 'debit' ? 'amber' : 'green'}>{w.type}</Badge></td>
                    <td className="p-3 text-right font-bold">{formatINR(w.amountPaise)}</td>
                    <td className="p-3 text-right">{formatINR(w.balanceAfterPaise)}</td>
                    <td className="p-3">{w.description}</td>
                    <td className="p-3"><Badge tone={tone(w.status)}>{st(w.status)}</Badge></td>
                    <td className="p-3 text-slate-500">{formatDateIST(w.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'fin-pay-refunds') {
    const items: any[] = refundsQ.data?.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-pay-refunds', 'Refunds Management')}</h1>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Refund Ref</th>
                <th className="p-3">{f('cols.order', 'Order')}</th>
                <th className="p-3">{f('cols.customer', 'Requester')}</th>
                <th className="p-3 text-right">{f('cols.amount', 'Amount')}</th>
                <th className="p-3">{f('cols.reason', 'Reason')}</th>
                <th className="p-3">Gateway Ref</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{f('emptyRefunds', 'No refunds found.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.refundRef}</td>
                    <td className="p-3 text-blue-700 font-medium">{r.orderId?.orderNumber || '—'}</td>
                    <td className="p-3">{r.requesterId?.fullName || '—'}</td>
                    <td className="p-3 text-right font-bold">{formatINR(r.amountPaise)}</td>
                    <td className="p-3 max-w-[200px] truncate">{r.reason}</td>
                    <td className="p-3 text-slate-500">{r.gatewayRefundId || '—'}</td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                    <td className="p-3 text-right space-x-1">
                      {['requested', 'under_review', 'approved', 'processing'].includes(r.status) && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleRefundTransition(r._id, 'processed')}>{f('processRefundBtn', 'Process')}</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleRefundTransition(r._id, 'rejected')}>{f('rejectBtn', 'Reject')}</Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // 5. PAYOUT MANAGEMENT (RETAILER, WHOLESALER, PENDING, PROCESSING, SUCCESS, FAILED)
  // =========================================================================
  if (isPayoutTab) {
    const items: any[] = payoutsQ.data?.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{f('payoutsSubtitle', 'Seller payout batching, maker-checker review, bank UTR settlement & retries')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" disabled={busy} onClick={handleGeneratePayouts}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {f('generatePayoutsBtn', 'Generate Eligible Payouts')}
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/finance-management/payouts?scope=${payoutScope}&export=csv`, `payouts-${payoutScope}.csv`)}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
          </div>
        </div>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Settlement Ref</th>
                <th className="p-3">{f('cols.seller', 'Seller')}</th>
                <th className="p-3">{f('cols.orders', 'Orders')}</th>
                <th className="p-3 text-right">{f('cols.gross', 'Gross')}</th>
                <th className="p-3 text-right">{f('cols.commission', 'Commission/Fee')}</th>
                <th className="p-3 text-right">{f('cols.netPayable', 'Net Payable')}</th>
                <th className="p-3">UTR</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-500">{f('emptyPayouts', 'No payouts in this queue.')}</td></tr>
              ) : (
                items.map((s) => (
                  <tr key={s._id} className="hover:bg-blue-50/30">
                    <td className="p-3 font-semibold">{s.settlementRef}</td>
                    <td className="p-3"><span className="font-medium">{s.sellerName}</span> <Badge tone="slate">{s.sellerType}</Badge></td>
                    <td className="p-3">{s.ordersCount || 0}</td>
                    <td className="p-3 text-right">{formatINR(s.grossPaise)}</td>
                    <td className="p-3 text-right text-amber-700">-{formatINR(s.platformFeePaise)}</td>
                    <td className="p-3 text-right font-bold text-slate-900">{formatINR(s.netPayablePaise)}</td>
                    <td className="p-3 text-slate-600">{s.utrNumber || '—'}</td>
                    <td className="p-3"><Badge tone={tone(s.status)}>{st(s.status)}</Badge></td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      {s.status === 'pending' && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => setPayoutModal({ item: s, action: 'approve' })}>{f('approveProcessBtn', 'Approve')}</Button>
                          <Button size="sm" variant="ghost" onClick={() => setPayoutModal({ item: s, action: 'hold' })}>{f('holdBtn', 'Hold')}</Button>
                        </>
                      )}
                      {s.status === 'processing' && (
                        <Button size="sm" onClick={() => setPayoutModal({ item: s, action: 'mark_settled' })}>{f('settleUtrBtn', 'Enter UTR')}</Button>
                      )}
                      {(s.status === 'failed' || s.status === 'on_hold') && (
                        <Button size="sm" variant="outline" onClick={() => setPayoutModal({ item: s, action: 'retry' })}>{f('retryBtn', 'Retry')}</Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {payoutModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{payoutModal.item.settlementRef} — {payoutModal.action.replace(/_/g, ' ').toUpperCase()}</h3>
                <button onClick={() => setPayoutModal(null)}><X className="w-4 h-4" /></button>
              </div>
              {payoutModal.action === 'mark_settled' && (
                <div>
                  <label className="text-xs font-semibold text-slate-600">{f('utrLabel', 'Verified Bank UTR / Transfer Reference *')}</label>
                  <input value={payoutUtr} onChange={(e) => setPayoutUtr(e.target.value)} placeholder="e.g. HDFC2612UTR88991" className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
                </div>
              )}
              <div>
                <label className="text-xs font-semibold text-slate-600">{f('noteReasonLabel', 'Audit Note / Reason')}</label>
                <input value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setPayoutModal(null)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy} onClick={handlePayoutActionSubmit}>{f('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 6. RECONCILIATION (PAYMENTS, PAYOUTS, COD)
  // =========================================================================
  if (tab === 'fin-reconciliation' || tab === 'fin-payout-reconciliation') {
    const items: any[] = reconQ.data?.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f(`tabs.${tab}`, 'Financial Reconciliation')}</h1>
            <p className="text-xs text-slate-500">{f('reconSubtitle', 'Cross-check gateway receipts, COD collections, and bank UTRs against internal ledgers')}</p>
          </div>
          <Button size="sm" disabled={busy} onClick={handleRunRecon}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1.5" /> {f('runReconBtn', 'Run Reconciliation Check')}
          </Button>
        </div>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Recon Ref</th>
                <th className="p-3">{f('cols.type', 'Type')}</th>
                <th className="p-3">Internal Ref</th>
                <th className="p-3">External / UTR Ref</th>
                <th className="p-3 text-right">Internal</th>
                <th className="p-3 text-right">External</th>
                <th className="p-3 text-right">{f('cols.variance', 'Variance')}</th>
                <th className="p-3">{f('cols.status', 'Match Status')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-500">{f('emptyRecon', 'Run a reconciliation check to populate records.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.reconRef}</td>
                    <td className="p-3 uppercase"><Badge tone="slate">{r.reconType}</Badge></td>
                    <td className="p-3 font-medium">{r.internalRef}</td>
                    <td className="p-3 text-slate-600">{r.externalRef || '—'}</td>
                    <td className="p-3 text-right">{formatINR(r.internalAmountPaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.externalAmountPaise)}</td>
                    <td className={`p-3 text-right font-bold ${r.variancePaise !== 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{formatINR(r.variancePaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.matchStatus)}>{st(r.matchStatus)}</Badge></td>
                    <td className="p-3 text-right">
                      {!['matched', 'resolved'].includes(r.matchStatus) && (
                        <Button size="sm" variant="outline" onClick={() => setReconResolveTarget(r)}>{f('resolveBtn', 'Resolve')}</Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {reconResolveTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{f('resolveReconTitle', 'Resolve Discrepancy')}: {reconResolveTarget.reconRef}</h3>
                <button onClick={() => setReconResolveTarget(null)}><X className="w-4 h-4" /></button>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">{f('externalRefLabel', 'External / Bank Reference')}</label>
                <input value={reconExtRef} onChange={(e) => setReconExtRef(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">{f('resolutionNoteLabel', 'Resolution Audit Note *')}</label>
                <textarea rows={3} value={reconNote} onChange={(e) => setReconNote(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setReconResolveTarget(null)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || reconNote.trim().length < 3} onClick={handleResolveRecon}>{f('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 7. COMMISSION & TAX RECORDS
  // =========================================================================
  if (isCommTaxTab) {
    const items: any[] = commTaxQ.data?.data?.items || [];
    const totals = commTaxQ.data?.data?.totals || {};
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{f('commTaxSubtitle', 'GST (CGST, SGST, IGST) output tax, refund tax reversals & Module 12 commission linkage')}</p>
          </div>
        </div>
        {commTaxView !== 'commission' && (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Card className="p-3"><p className="text-[11px] text-slate-500">Taxable Value</p><p className="text-sm font-bold">{formatINR(totals.taxableValuePaise || 0)}</p></Card>
            <Card className="p-3"><p className="text-[11px] text-slate-500">CGST</p><p className="text-sm font-bold">{formatINR(totals.cgstPaise || 0)}</p></Card>
            <Card className="p-3"><p className="text-[11px] text-slate-500">SGST</p><p className="text-sm font-bold">{formatINR(totals.sgstPaise || 0)}</p></Card>
            <Card className="p-3"><p className="text-[11px] text-slate-500">IGST</p><p className="text-sm font-bold">{formatINR(totals.igstPaise || 0)}</p></Card>
            <Card className="p-3"><p className="text-[11px] text-slate-500">{f('netTaxPayableLabel', 'Net Tax Payable')}</p><p className="text-sm font-bold text-blue-700">{formatINR(totals.netTaxPayablePaise || 0)}</p></Card>
          </div>
        )}
        <Card className="overflow-x-auto">
          {commTaxView === 'commission' ? (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                <tr>
                  <th className="p-3">Commission Ref</th>
                  <th className="p-3">{f('cols.order', 'Order')}</th>
                  <th className="p-3">{f('cols.channel', 'Channel')}</th>
                  <th className="p-3">Rule</th>
                  <th className="p-3 text-right">{f('cols.eligibleBase', 'Eligible Base')}</th>
                  <th className="p-3 text-right">{f('cols.netCommission', 'Net Commission')}</th>
                  <th className="p-3">{f('cols.status', 'Status')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-500">{f('emptyComm', 'No commission records found.')}</td></tr>
                ) : (
                  items.map((c) => (
                    <tr key={c._id}>
                      <td className="p-3 font-semibold">{c.commissionRef}</td>
                      <td className="p-3 text-blue-700 font-medium">{c.sourceOrderNumber}</td>
                      <td className="p-3 uppercase"><Badge tone="blue">{c.transactionType}</Badge></td>
                      <td className="p-3">{c.ruleCode}</td>
                      <td className="p-3 text-right">{formatINR(c.eligibleBasePaise)}</td>
                      <td className="p-3 text-right font-bold">{formatINR(c.netCommissionPaise)}</td>
                      <td className="p-3"><Badge tone={tone(c.status)}>{st(c.status)}</Badge></td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                <tr>
                  <th className="p-3">Tax Ref</th>
                  <th className="p-3">{f('cols.order', 'Order')}</th>
                  <th className="p-3">{f('cols.channel', 'Channel')}</th>
                  <th className="p-3">CGST</th>
                  <th className="p-3">SGST</th>
                  <th className="p-3">IGST</th>
                  <th className="p-3 text-right">{f('cols.refundAdj', 'Refund Adj.')}</th>
                  <th className="p-3 text-right">{f('cols.netTax', 'Net Payable')}</th>
                  <th className="p-3">{f('cols.status', 'Status')}</th>
                  <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.length === 0 ? (
                  <tr><td colSpan={10} className="p-8 text-center text-slate-500">{f('emptyTax', 'No tax records found.')}</td></tr>
                ) : (
                  items.map((tx) => (
                    <tr key={tx._id}>
                      <td className="p-3 font-semibold">{tx.taxRef}</td>
                      <td className="p-3 text-blue-700 font-medium">{tx.orderNumber}</td>
                      <td className="p-3 uppercase"><Badge tone="slate">{tx.transactionType}</Badge></td>
                      <td className="p-3">{formatINR(tx.cgstPaise)}</td>
                      <td className="p-3">{formatINR(tx.sgstPaise)}</td>
                      <td className="p-3">{formatINR(tx.igstPaise)}</td>
                      <td className="p-3 text-right text-rose-600">-{formatINR(tx.refundAdjustedTaxPaise)}</td>
                      <td className="p-3 text-right font-bold">{formatINR(tx.netTaxPayablePaise)}</td>
                      <td className="p-3"><Badge tone={tone(tx.reconciliationStatus)}>{st(tx.reconciliationStatus)}</Badge></td>
                      <td className="p-3 text-right">
                        {tx.reconciliationStatus !== 'reconciled' && (
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleReconcileTax(tx._id, 'reconciled')}>
                            {f('reconcileBtn', 'Reconcile')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    );
  }

  // =========================================================================
  // 8. RECEIVABLES & PAYABLES
  // =========================================================================
  if (tab === 'fin-receivables') {
    const items: any[] = receivablesQ.data?.data?.items || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-receivables', 'Receivables Management')}</h1>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Ref</th>
                <th className="p-3">{f('cols.source', 'Source')}</th>
                <th className="p-3">{f('cols.party', 'Party')}</th>
                <th className="p-3">{f('cols.order', 'Order')}</th>
                <th className="p-3 text-right">{f('cols.original', 'Original')}</th>
                <th className="p-3 text-right">{f('cols.received', 'Received')}</th>
                <th className="p-3 text-right">{f('cols.outstanding', 'Outstanding')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-500">{f('emptyReceivables', 'No credit receivables recorded.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.receivableRef}</td>
                    <td className="p-3 uppercase"><Badge tone="slate">{r.sourceType.replace(/_/g, ' ')}</Badge></td>
                    <td className="p-3 font-medium">{r.partyName}</td>
                    <td className="p-3 text-blue-700">{r.orderNumber || '—'}</td>
                    <td className="p-3 text-right">{formatINR(r.originalAmountPaise)}</td>
                    <td className="p-3 text-right text-emerald-700">{formatINR(r.amountReceivedPaise)}</td>
                    <td className="p-3 text-right font-bold text-amber-700">{formatINR(r.outstandingAmountPaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                    <td className="p-3 text-right">
                      {r.outstandingAmountPaise > 0 && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setRecvPayTarget(r);
                            setRecvPayRupees(String((r.outstandingAmountPaise / 100).toFixed(2)));
                          }}
                        >
                          {f('recordPaymentBtn', 'Record Receipt')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {recvPayTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{f('recordPaymentTitle', 'Record Receivable Repayment')} ({recvPayTarget.receivableRef})</h3>
                <button onClick={() => setRecvPayTarget(null)}><X className="w-4 h-4" /></button>
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-600">{f('amountRupeesLabel', 'Amount (₹)')}</label>
                <input type="number" value={recvPayRupees} onChange={(e) => setRecvPayRupees(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select value={recvPayMethod} onChange={(e) => setRecvPayMethod(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
                  <option value="upi">UPI</option>
                  <option value="bank_transfer">Bank Transfer</option>
                  <option value="cash">Cash</option>
                </select>
                <input value={recvPayRef} onChange={(e) => setRecvPayRef(e.target.value)} placeholder="UTR / Ref" className="px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRecvPayTarget(null)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy} onClick={handleRecordReceivablePayment}>{f('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'fin-payables') {
    const items: any[] = payablesQ.data?.data?.items || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-payables', 'Payables Management')}</h1>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Ref</th>
                <th className="p-3">{f('cols.seller', 'Payee')}</th>
                <th className="p-3">{f('cols.order', 'Order')}</th>
                <th className="p-3 text-right">{f('cols.gross', 'Gross')}</th>
                <th className="p-3 text-right">{f('cols.commission', 'Commission')}</th>
                <th className="p-3 text-right">{f('cols.refundAdj', 'Refund Adj.')}</th>
                <th className="p-3 text-right">{f('cols.netPayable', 'Net Payable')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{f('emptyPayables', 'No payables recorded.')}</td></tr>
              ) : (
                items.map((p) => (
                  <tr key={p._id}>
                    <td className="p-3 font-semibold">{p.payableRef}</td>
                    <td className="p-3"><span className="font-medium">{p.payeeName}</span> <Badge tone="slate">{p.payeeType}</Badge></td>
                    <td className="p-3 text-blue-700">{p.orderNumber || '—'}</td>
                    <td className="p-3 text-right">{formatINR(p.grossAmountPaise)}</td>
                    <td className="p-3 text-right text-amber-700">-{formatINR(p.commissionPaise)}</td>
                    <td className="p-3 text-right text-rose-600">-{formatINR(p.refundAdjustmentPaise)}</td>
                    <td className="p-3 text-right font-bold">{formatINR(p.netPayablePaise)}</td>
                    <td className="p-3"><Badge tone={tone(p.status)}>{st(p.status)}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  // =========================================================================
  // 9. ACCOUNTING LEDGER (CHART OF ACCOUNTS) & DOUBLE-ENTRY JOURNAL ENTRIES
  // =========================================================================
  if (tab === 'fin-ledger') {
    const accounts: any[] = ledgerQ.data?.accounts || [];
    const lines: any[] = ledgerQ.data?.ledgerLines || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-ledger', 'General Accounting Ledger')}</h1>
            <p className="text-xs text-slate-500">{f('ledgerSubtitle', 'Chart of Accounts balances derived strictly from balanced double-entry postings')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/finance-management/ledger?export=csv', 'general-ledger.csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
            <Button size="sm" onClick={() => onNavigateTab?.('fin-journal')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {f('journalEntriesBtn', 'Journal Entries')}
            </Button>
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {accounts.map((a) => (
            <button
              key={a.accountCode}
              type="button"
              onClick={() => setStatusFilter(statusFilter === a.accountCode ? 'all' : a.accountCode)}
              className={`text-left bg-white rounded-xl border p-3.5 shadow-sm transition-all ${statusFilter === a.accountCode ? 'border-blue-600 ring-2 ring-blue-500/20' : 'border-slate-200'}`}
            >
              <div className="flex justify-between items-center text-[11px] font-semibold uppercase text-slate-500">
                <span>{a.accountCode} • {a.category}</span>
                <Badge tone={a.normalBalance === 'debit' ? 'blue' : 'green'}>{a.normalBalance}</Badge>
              </div>
              <p className="text-xs font-bold text-slate-900 mt-1">{isHindi && a.nameHi ? a.nameHi : a.name}</p>
              <p className="text-base font-extrabold text-slate-900 mt-1.5 tabular-nums">{formatINR(a.balancePaise || 0)}</p>
            </button>
          ))}
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Entry #</th>
                <th className="p-3">{f('cols.account', 'Account')}</th>
                <th className="p-3">{f('cols.description', 'Description')}</th>
                <th className="p-3 text-right">{f('cols.debit', 'Debit')}</th>
                <th className="p-3 text-right">{f('cols.credit', 'Credit')}</th>
                <th className="p-3">{f('cols.date', 'Date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-500">{f('emptyLedger', 'No posted ledger lines yet.')}</td></tr>
              ) : (
                lines.map((l, idx) => (
                  <tr key={`${l.entryId}-${idx}`}>
                    <td className="p-3 font-semibold text-blue-700">{l.entryNumber}</td>
                    <td className="p-3"><span className="font-mono text-[11px] mr-1">{l.accountCode}</span>{l.accountName}</td>
                    <td className="p-3">{l.memo || l.description}</td>
                    <td className="p-3 text-right font-semibold text-blue-700">{l.debitPaise ? formatINR(l.debitPaise) : '—'}</td>
                    <td className="p-3 text-right font-semibold text-emerald-700">{l.creditPaise ? formatINR(l.creditPaise) : '—'}</td>
                    <td className="p-3 text-slate-500">{formatDateIST(l.entryDate)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'fin-journal') {
    const items: any[] = journalsQ.data?.data || [];
    const accounts: any[] = ledgerQ.data?.accounts || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-journal', 'Double-Entry Journal Entries')}</h1>
            <p className="text-xs text-slate-500">{f('journalSubtitle', 'Immutable posted journals — Debits must equal Credits; corrections use reversal entries')}</p>
          </div>
          <Button size="sm" onClick={() => setJournalOpen(true)}>
            <Plus className="w-3.5 h-3.5 mr-1.5" /> {f('newJournalBtn', 'Post Journal Entry')}
          </Button>
        </div>
        {filterBar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Entry #</th>
                <th className="p-3">{f('cols.event', 'Event / Type')}</th>
                <th className="p-3">{f('cols.description', 'Description & Lines')}</th>
                <th className="p-3 text-right">{f('cols.debit', 'Total Debit')}</th>
                <th className="p-3 text-right">{f('cols.credit', 'Total Credit')}</th>
                <th className="p-3">{f('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{f('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{f('emptyJournals', 'No journal entries found.')}</td></tr>
              ) : (
                items.map((j) => (
                  <tr key={j._id} className="align-top">
                    <td className="p-3 font-bold text-slate-900">{j.entryNumber}</td>
                    <td className="p-3"><Badge tone="slate">{j.sourceType}</Badge><div className="text-[11px] text-slate-500 mt-1">{j.sourceEvent}</div></td>
                    <td className="p-3">
                      <p className="font-semibold text-slate-900">{j.description}</p>
                      <div className="mt-1 space-y-0.5 text-[11px] text-slate-600">
                        {(j.lines || []).map((l: any, idx: number) => (
                          <div key={idx} className="flex justify-between gap-4 border-b border-dashed border-slate-100 pb-0.5">
                            <span>{l.accountCode} {l.accountName}</span>
                            <span>{l.debitPaise ? `Dr ${formatINR(l.debitPaise)}` : `Cr ${formatINR(l.creditPaise)}`}</span>
                          </div>
                        ))}
                      </div>
                    </td>
                    <td className="p-3 text-right font-bold text-blue-700">{formatINR(j.totalDebitPaise)}</td>
                    <td className="p-3 text-right font-bold text-emerald-700">{formatINR(j.totalCreditPaise)}</td>
                    <td className="p-3">
                      <Badge tone={tone(j.status)}>{st(j.status)}</Badge>
                      {j.approvalStatus === 'pending_approval' && <div className="text-[10px] text-amber-700 mt-1">{st('pending_approval')}</div>}
                    </td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      {j.status === 'draft' && j.approvalStatus === 'pending_approval' && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleApproveJournal(j._id)}>{f('approveBtn', 'Approve')}</Button>
                      )}
                      {j.status === 'posted' && !j.isReversal && (
                        <Button size="sm" variant="ghost" onClick={() => setReverseTarget(j)}>{f('reverseBtn', 'Reverse')}</Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>

        {journalOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-2xl p-5 space-y-4 max-h-[90vh] overflow-y-auto">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{f('createJournalTitle', 'Create Balanced Double-Entry Journal')}</h3>
                <button onClick={() => setJournalOpen(false)}><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <input value={jrnDesc} onChange={(e) => setJrnDesc(e.target.value)} placeholder={f('journalDescPlaceholder', 'Description *')} className="sm:col-span-2 px-3 py-2 border rounded-lg text-sm" />
                <select value={jrnChannel} onChange={(e) => setJrnChannel(e.target.value as any)} className="px-3 py-2 border rounded-lg text-sm">
                  <option value="platform">Platform</option>
                  <option value="b2c">B2C</option>
                  <option value="b2b">B2B</option>
                </select>
              </div>
              <div className="space-y-2">
                {jrnLines.map((line, i) => (
                  <div key={i} className="grid grid-cols-12 gap-2 items-center">
                    <select
                      value={line.accountCode}
                      onChange={(e) => setJrnLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, accountCode: e.target.value } : x)))}
                      className="col-span-5 px-2 py-1.5 border rounded-lg text-xs"
                    >
                      {accounts.map((a) => (
                        <option key={a.accountCode} value={a.accountCode}>{a.accountCode} — {a.name}</option>
                      ))}
                    </select>
                    <input
                      type="number"
                      placeholder="Debit ₹"
                      value={line.debitRupees}
                      onChange={(e) => setJrnLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, debitRupees: e.target.value, creditRupees: e.target.value ? '' : x.creditRupees } : x)))}
                      className="col-span-3 px-2 py-1.5 border rounded-lg text-xs"
                    />
                    <input
                      type="number"
                      placeholder="Credit ₹"
                      value={line.creditRupees}
                      onChange={(e) => setJrnLines((prev) => prev.map((x, idx) => (idx === i ? { ...x, creditRupees: e.target.value, debitRupees: e.target.value ? '' : x.debitRupees } : x)))}
                      className="col-span-3 px-2 py-1.5 border rounded-lg text-xs"
                    />
                    {jrnLines.length > 2 && (
                      <button type="button" onClick={() => setJrnLines((p) => p.filter((_, idx) => idx !== i))} className="col-span-1 text-rose-500 text-xs">×</button>
                    )}
                  </div>
                ))}
                <Button size="sm" variant="outline" onClick={() => setJrnLines((p) => [...p, { accountCode: '1020', debitRupees: '', creditRupees: '', memo: '' }])}>
                  <Plus className="w-3 h-3 mr-1" /> {f('addLine', 'Add Line')}
                </Button>
              </div>
              <div className={`p-3 rounded-lg text-xs flex justify-between font-bold ${jrnTotals.balanced ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'}`}>
                <span>Dr: {formatINR(jrnTotals.debitPaise)} | Cr: {formatINR(jrnTotals.creditPaise)}</span>
                <span>{jrnTotals.balanced ? f('balancedOk', 'Balanced (Dr = Cr)') : f('unbalancedWarn', 'Debits must equal Credits')}</span>
              </div>
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" checked={jrnStageApproval} onChange={(e) => setJrnStageApproval(e.target.checked)} />
                {f('stageMakerChecker', 'Stage as pending maker-checker approval')}
              </label>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setJournalOpen(false)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !jrnTotals.balanced || jrnDesc.trim().length < 3} onClick={handleCreateJournal}>{f('postJournalSubmit', 'Post Entry')}</Button>
              </div>
            </Card>
          </div>
        )}

        {reverseTarget && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <h3 className="font-bold text-slate-900">{f('reverseJournalTitle', 'Create Reversal Entry')} ({reverseTarget.entryNumber})</h3>
              <p className="text-xs text-slate-500">{f('reverseImmutableNote', 'Posted journal entries are immutable. This creates a mirrored reversal entry.')}</p>
              <textarea rows={3} value={reverseReason} onChange={(e) => setReverseReason(e.target.value)} placeholder={f('reasonRequired', 'Reversal reason *')} className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setReverseTarget(null)}>{f('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || reverseReason.trim().length < 4} onClick={handleReverseJournal}>{f('confirmReverse', 'Create Reversal')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 10. SETTLEMENT REPORTS & FINANCIAL STATEMENTS (TRIAL BALANCE, P&L, BALANCE SHEET, CASH FLOW)
  // =========================================================================
  if (tab === 'fin-settlement-reports' || tab === 'fin-analytics') {
    const stmt = statementsQ.data || {};
    const tb: any[] = stmt.trialBalance || [];
    const pl = stmt.profitAndLoss || {};
    const bs = stmt.balanceSheet || {};
    const cf = stmt.cashFlow || {};
    const stlSummary = settlementReportsQ.data?.summary || {};
    const an = analyticsQ.data || {};

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{f(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{f('reportsSubtitle', 'Auditable Trial Balance, Profit & Loss, Balance Sheet, Cash Flow & Seller Settlement Statements')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/finance-management/reports?export=csv', 'financial-statements.csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/finance-management/reports?export=xls', 'financial-statements.xls')}>
              <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel
            </Button>
            <Button size="sm" variant="outline" onClick={() => window.print()}>
              <Printer className="w-3.5 h-3.5 mr-1" /> PDF / Print
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {(['trial_balance', 'profit_loss', 'balance_sheet', 'cash_flow'] as const).map((rv) => (
            <Button key={rv} size="sm" variant={reportView === rv ? 'primary' : 'outline'} onClick={() => setReportView(rv)}>
              {f(`statementTabs.${rv}`, rv.replace(/_/g, ' '))}
            </Button>
          ))}
        </div>

        {tab === 'fin-settlement-reports' && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Card className="p-3.5"><p className="text-[11px] text-slate-500">{f('cols.gross', 'Gross Settled')}</p><p className="text-base font-bold">{formatINR(stlSummary.totalGrossPaise || 0)}</p></Card>
            <Card className="p-3.5"><p className="text-[11px] text-slate-500">{f('cols.commission', 'Platform Fees/Comm')}</p><p className="text-base font-bold">{formatINR(stlSummary.totalCommissionPaise || 0)}</p></Card>
            <Card className="p-3.5"><p className="text-[11px] text-slate-500">{f('cols.netPayable', 'Net Paid/Payable')}</p><p className="text-base font-bold text-blue-700">{formatINR(stlSummary.totalNetPayablePaise || 0)}</p></Card>
            <Card className="p-3.5"><p className="text-[11px] text-slate-500">{f('settledBatches', 'Settled Batches')}</p><p className="text-base font-bold text-emerald-700">{stlSummary.settledCount || 0}</p></Card>
          </div>
        )}

        {reportView === 'trial_balance' && (
          <Card className="overflow-x-auto">
            <div className="p-3 border-b flex justify-between items-center bg-slate-50/70">
              <span className="text-xs font-bold">{f('statementTabs.trial_balance', 'Trial Balance')}</span>
              <Badge tone={stmt.trialBalanceBalanced ? 'green' : 'red'}>
                {stmt.trialBalanceBalanced ? f('balancedOk', 'Balanced (Dr = Cr)') : 'Check Variance'}
              </Badge>
            </div>
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                <tr>
                  <th className="p-3">Code</th>
                  <th className="p-3">{f('cols.account', 'Account')}</th>
                  <th className="p-3">{f('cols.category', 'Category')}</th>
                  <th className="p-3 text-right">{f('cols.debit', 'Debits')}</th>
                  <th className="p-3 text-right">{f('cols.credit', 'Credits')}</th>
                  <th className="p-3 text-right">{f('cols.closingBalance', 'Closing Balance')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tb.map((r) => (
                  <tr key={r.accountCode}>
                    <td className="p-3 font-mono">{r.accountCode}</td>
                    <td className="p-3 font-semibold">{isHindi && r.nameHi ? r.nameHi : r.name}</td>
                    <td className="p-3 uppercase"><Badge tone="slate">{r.category}</Badge></td>
                    <td className="p-3 text-right">{formatINR(r.debitPaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.creditPaise)}</td>
                    <td className="p-3 text-right font-bold">{formatINR(r.closingBalancePaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}

        {reportView === 'profit_loss' && (
          <Card className="p-5 space-y-3 text-sm">
            <h3 className="font-bold text-slate-900">{f('statementTabs.profit_loss', 'Profit & Loss Statement')}</h3>
            <div className="flex justify-between py-2 border-b"><span>{f('totalRevenue', 'Total Platform Revenue')}</span><span className="font-bold text-emerald-700">{formatINR(pl.totalRevenuePaise || 0)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>{f('totalExpenses', 'Total Expenses & Subsidies')}</span><span className="font-bold text-rose-600">-{formatINR(pl.totalExpensesPaise || 0)}</span></div>
            <div className="flex justify-between py-2 text-base font-extrabold"><span>{f('netProfit', 'Net Platform Profit')}</span><span className="text-blue-700">{formatINR(pl.netProfitPaise || 0)}</span></div>
          </Card>
        )}

        {reportView === 'balance_sheet' && (
          <Card className="p-5 space-y-3 text-sm">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-900">{f('statementTabs.balance_sheet', 'Balance Sheet')}</h3>
              <Badge tone={bs.balanced ? 'green' : 'amber'}>{bs.balanced ? f('assetsEqLiabEq', 'Assets = Liabilities + Equity') : f('reviewPending', 'Reviewing')}</Badge>
            </div>
            <div className="flex justify-between py-2 border-b"><span>{f('totalAssets', 'Total Assets')}</span><span className="font-bold">{formatINR(bs.totalAssetsPaise || 0)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>{f('totalLiabilities', 'Total Liabilities')}</span><span className="font-bold">{formatINR(bs.totalLiabilitiesPaise || 0)}</span></div>
            <div className="flex justify-between py-2 font-extrabold"><span>{f('totalEquity', 'Total Equity & Retained Earnings')}</span><span>{formatINR(bs.totalEquityPaise || 0)}</span></div>
          </Card>
        )}

        {reportView === 'cash_flow' && (
          <Card className="p-5 space-y-3 text-sm">
            <h3 className="font-bold text-slate-900">{f('statementTabs.cash_flow', 'Cash Flow Summary')}</h3>
            <div className="flex justify-between py-2 border-b"><span>{f('cashInflow', 'Cash & Clearing Inflows')}</span><span className="font-bold text-emerald-700">{formatINR(cf.cashInflowPaise || 0)}</span></div>
            <div className="flex justify-between py-2 border-b"><span>{f('cashOutflow', 'Payout & Refund Outflows')}</span><span className="font-bold text-rose-600">-{formatINR(cf.cashOutflowPaise || 0)}</span></div>
            <div className="flex justify-between py-2 font-extrabold"><span>{f('netCashFlow', 'Net Cash Movement')}</span><span className="text-blue-700">{formatINR(cf.netCashFlowPaise || 0)}</span></div>
          </Card>
        )}

        {tab === 'fin-analytics' && (an.ordersByChannel || []).length > 0 && (
          <Card className="p-4">
            <h3 className="text-xs font-bold uppercase text-slate-500 mb-3">{f('channelComparison', 'B2C vs B2B Financial Analytics')}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {(an.ordersByChannel || []).map((ch: any) => (
                <div key={ch._id} className="p-3 bg-slate-50 rounded-xl border">
                  <p className="font-bold uppercase text-blue-700">{ch._id} ({ch.orders} orders)</p>
                  <p className="mt-1">GMV: <strong>{formatINR(ch.gmvPaise || 0)}</strong></p>
                  <p>Platform Fee: <strong>{formatINR(ch.platformFeePaise || 0)}</strong> | GST: <strong>{formatINR(ch.taxPaise || 0)}</strong></p>
                </div>
              ))}
            </div>
          </Card>
        )}
      </div>
    );
  }

  // =========================================================================
  // 11. FINANCE SETTINGS
  // =========================================================================
  if (tab === 'fin-settings') {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{f('tabs.fin-settings', 'Finance Settings')}</h1>
        {!currentSettings ? (
          <Card className="p-6 text-xs text-slate-500">{f('loading', 'Loading settings...')}</Card>
        ) : (
          <Card className="p-5 space-y-4 max-w-2xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="font-semibold text-slate-700">{f('settings.originState', 'Platform Origin State')}</label>
                <input
                  value={currentSettings.platformOriginState || ''}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, platformOriginState: e.target.value })}
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">{f('settings.defaultGst', 'Default GST Rate (%)')}</label>
                <input
                  type="number"
                  value={currentSettings.defaultGstRatePercent ?? 5}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, defaultGstRatePercent: e.target.value })}
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">{f('settings.settlementCycle', 'Settlement Cycle (Days)')}</label>
                <input
                  type="number"
                  value={currentSettings.settlementCycleDays ?? 7}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, settlementCycleDays: e.target.value })}
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-700">{f('settings.rounding', 'Rounding Policy')}</label>
                <select
                  value={currentSettings.roundingPolicy || 'nearest_paise'}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, roundingPolicy: e.target.value })}
                  className="w-full mt-1 px-3 py-2 border rounded-lg text-sm"
                >
                  <option value="nearest_paise">Nearest Paise</option>
                  <option value="floor_paise">Floor Paise</option>
                  <option value="ceil_paise">Ceil Paise</option>
                </select>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(currentSettings.requireMakerCheckerForPayouts)}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, requireMakerCheckerForPayouts: e.target.checked })}
                />
                {f('settings.makerCheckerPayouts', 'Require Maker-Checker approval for seller payouts')}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(currentSettings.requireMakerCheckerForJournals)}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, requireMakerCheckerForJournals: e.target.checked })}
                />
                {f('settings.makerCheckerJournals', 'Require Maker-Checker approval for manual journal entries')}
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={Boolean(currentSettings.autoPostJournalsOnVerifiedEvents)}
                  onChange={(e) => setSettingsDraft({ ...currentSettings, autoPostJournalsOnVerifiedEvents: e.target.checked })}
                />
                {f('settings.autoPostJournals', 'Auto-post double-entry journals on verified payments, COD, refunds & payouts')}
              </label>
            </div>
            <Button size="sm" disabled={busy} onClick={handleSaveSettings}>{f('saveSettingsBtn', 'Save Finance Settings')}</Button>
          </Card>
        )}
      </div>
    );
  }

  return null;
}
