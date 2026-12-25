import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Bell,
  BookOpen,
  Building2,
  CheckCircle2,
  Clock,
  Coins,
  CreditCard,
  Download,
  FileSpreadsheet,
  Landmark,
  Layers,
  Lock,
  Percent,
  Plus,
  RefreshCcw,
  Scale,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  TrendingUp,
  Users,
  Wallet,
  Webhook,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const CREDIT_SIDEBAR_TABS = new Set([
  'cred-dashboard',
  'cred-cr-all',
  'cred-cr-retailer',
  'cred-cr-customer',
  'cred-cr-limits',
  'cred-cr-utilization',
  'cred-cr-outstanding',
  'cred-cr-due',
  'cred-cr-repayments',
  'cred-cr-overdue',
  'cred-rw-all',
  'cred-rw-wholesaler',
  'cred-rw-retailer',
  'cred-rw-requests',
  'cred-rw-limits',
  'cred-rw-utilization',
  'cred-rw-outstanding',
  'cred-rw-repayments',
  'cred-rw-overdue',
  'cred-lnd-partners',
  'cred-lnd-apps',
  'cred-lnd-products',
  'cred-lnd-credit-apps',
  'cred-lnd-limits',
  'cred-lnd-utilization',
  'cred-lnd-outstanding',
  'cred-lnd-repayments',
  'cred-lnd-api-status',
  'cred-lnd-webhooks',
  'cred-lnd-reconciliation',
  'cred-transactions',
  'cred-adjustments',
  'cred-reports',
  'cred-settings',
]);

function tone(s?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (['active', 'approved', 'healthy', 'processed', 'matched', 'resolved', 'disbursed', 'closed', 'repaid'].includes(s || '')) return 'green';
  if (['partially_utilized', 'partially_approved', 'under_review', 'agreement_pending', 'submitted', 'reserved', 'utilized'].includes(s || '')) return 'blue';
  if (['pending', 'pending_approval', 'repayment_due', 'on_hold', 'degraded', 'untested', 'received', 'eligibility_pending', 'kyc_pending'].includes(s || ''))
    return 'amber';
  if (['overdue', 'suspended', 'rejected', 'blocked', 'failed', 'amount_mismatch', 'status_mismatch', 'missing_lender_response', 'unmatched'].includes(s || ''))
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

export function AdminCreditManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab?: (tabId: string) => void;
}) {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const c = (k: string, dv?: string) => t(`admin:creditMgmt.${k}`, { defaultValue: dv || k });
  const st = (s?: string) => (s ? t(`admin:creditMgmt.statuses.${s}`, { defaultValue: s.replace(/_/g, ' ') }) : '—');

  const [range, setRange] = useState('all');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [systemFilter, setSystemFilter] = useState('all');
  const [crSubView, setCrSubView] = useState<'accounts' | 'requests' | 'disputes'>('accounts');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  // Limit / Status modal
  const [editAccount, setEditAccount] = useState<{ system: 'customer_retailer' | 'retailer_wholesaler'; item: any } | null>(null);
  const [editLimitRupees, setEditLimitRupees] = useState('');
  const [editStatus, setEditStatus] = useState('active');
  const [editReason, setEditReason] = useState('');

  // Repayment modal
  const [repayModal, setRepayModal] = useState<{ system: 'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender'; item: any } | null>(null);
  const [repayRupees, setRepayRupees] = useState('');
  const [repayMethod, setRepayMethod] = useState('upi');
  const [repayRef, setRepayRef] = useState('');
  const [repayLenderConfirmed, setRepayLenderConfirmed] = useState(false);

  // B2B Request Decision modal
  const [reqModal, setReqModal] = useState<any>(null);
  const [reqDecision, setReqDecision] = useState('approved');
  const [reqLimitRupees, setReqLimitRupees] = useState('');
  const [reqReason, setReqReason] = useState('');

  // Lender Partner modal
  const [lenderModal, setLenderModal] = useState(false);
  const [lndCode, setLndCode] = useState('');
  const [lndName, setLndName] = useState('');
  const [lndRbiName, setLndRbiName] = useState('');
  const [lndEnv, setLndEnv] = useState<'sandbox' | 'production'>('sandbox');
  const [lndWebhookUrl, setLndWebhookUrl] = useState('');
  const [lndWebhookSecret, setLndWebhookSecret] = useState('');

  // Adjustment modal
  const [adjModal, setAdjModal] = useState(false);
  const [adjSystem, setAdjSystem] = useState<'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender'>('customer_retailer');
  const [adjAccountId, setAdjAccountId] = useState('');
  const [adjType, setAdjType] = useState('credit_waiver');
  const [adjRupees, setAdjRupees] = useState('');
  const [adjReason, setAdjReason] = useState('');

  const invalidateAll = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('admin-cred') });
  };

  // Queries gated by tab
  const dashboardQ = useQuery({
    queryKey: ['admin-cred-dashboard', range],
    enabled: tab === 'cred-dashboard',
    queryFn: async () => (await api.get('/admin/credit-management/dashboard', { params: { range } })).data.data,
  });

  const crRetailersQ = useQuery({
    queryKey: ['admin-cred-cr-retailers', search],
    enabled: tab === 'cred-cr-retailer',
    queryFn: async () => (await api.get('/admin/credit-management/customer-retailer/retailers', { params: { search: search || undefined } })).data.data,
  });

  const crAcctView = useMemo(() => {
    if (tab === 'cred-cr-outstanding') return 'outstanding';
    if (tab === 'cred-cr-due') return 'due';
    if (tab === 'cred-cr-overdue') return 'overdue';
    if (tab === 'cred-cr-utilization') return 'utilization';
    return 'all';
  }, [tab]);

  const isCrAccountTab = ['cred-cr-all', 'cred-cr-customer', 'cred-cr-limits', 'cred-cr-utilization', 'cred-cr-outstanding', 'cred-cr-due', 'cred-cr-overdue'].includes(tab);
  const crAccountsQ = useQuery({
    queryKey: ['admin-cred-cr-accts', crAcctView, search, statusFilter, page],
    enabled: isCrAccountTab,
    queryFn: async () =>
      (await api.get('/admin/credit-management/customer-retailer/accounts', { params: { view: crAcctView, search: search || undefined, status: statusFilter, page, limit: 15 } })).data,
  });

  const crRepaymentsQ = useQuery({
    queryKey: ['admin-cred-cr-repays', page],
    enabled: tab === 'cred-cr-repayments',
    queryFn: async () => (await api.get('/admin/credit-management/customer-retailer/repayments', { params: { page, limit: 15 } })).data,
  });

  const crRequestsQ = useQuery({
    queryKey: ['admin-cred-cr-requests', statusFilter],
    enabled: isCrAccountTab && crSubView === 'requests',
    queryFn: async () =>
      (await api.get('/admin/credit-management/customer-retailer/requests', { params: { status: statusFilter } })).data.data || [],
  });

  const crDisputesQ = useQuery({
    queryKey: ['admin-cred-cr-disputes'],
    enabled: isCrAccountTab && crSubView === 'disputes',
    queryFn: async () => (await api.get('/admin/credit-management/customer-retailer/disputes')).data.data || [],
  });

  const rwWholesalersQ = useQuery({
    queryKey: ['admin-cred-rw-ws', search],
    enabled: tab === 'cred-rw-wholesaler',
    queryFn: async () => (await api.get('/admin/credit-management/retailer-wholesaler/wholesalers', { params: { search: search || undefined } })).data.data,
  });

  const rwAcctView = useMemo(() => {
    if (tab === 'cred-rw-outstanding') return 'outstanding';
    if (tab === 'cred-rw-overdue') return 'overdue';
    if (tab === 'cred-rw-utilization') return 'utilization';
    return 'all';
  }, [tab]);

  const isRwAccountTab = ['cred-rw-all', 'cred-rw-retailer', 'cred-rw-limits', 'cred-rw-outstanding', 'cred-rw-overdue'].includes(tab);
  const rwAccountsQ = useQuery({
    queryKey: ['admin-cred-rw-accts', rwAcctView, search, page],
    enabled: isRwAccountTab,
    queryFn: async () =>
      (await api.get('/admin/credit-management/retailer-wholesaler/accounts', { params: { view: rwAcctView, search: search || undefined, page, limit: 15 } })).data,
  });

  const rwRequestsQ = useQuery({
    queryKey: ['admin-cred-rw-requests', statusFilter, page],
    enabled: tab === 'cred-rw-requests',
    queryFn: async () => (await api.get('/admin/credit-management/retailer-wholesaler/requests', { params: { status: statusFilter, page, limit: 15 } })).data,
  });

  const rwUtilQ = useQuery({
    queryKey: ['admin-cred-rw-util'],
    enabled: tab === 'cred-rw-utilization',
    queryFn: async () => (await api.get('/admin/credit-management/retailer-wholesaler/utilization')).data.data,
  });

  const rwRepaymentsQ = useQuery({
    queryKey: ['admin-cred-rw-repays', page],
    enabled: tab === 'cred-rw-repayments',
    queryFn: async () => (await api.get('/admin/credit-management/retailer-wholesaler/repayments', { params: { page, limit: 15 } })).data,
  });

  const lndPartnersQ = useQuery({
    queryKey: ['admin-cred-lnd-partners'],
    enabled: tab === 'cred-lnd-partners' || tab === 'cred-lnd-api-status',
    queryFn: async () => (await api.get('/admin/credit-management/lender/partners')).data.data,
  });

  const lndProductsQ = useQuery({
    queryKey: ['admin-cred-lnd-products'],
    enabled: tab === 'cred-lnd-products',
    queryFn: async () => (await api.get('/admin/credit-management/lender/products')).data.data,
  });

  const lndAppView = useMemo(() => {
    if (tab === 'cred-lnd-limits') return 'limits';
    if (tab === 'cred-lnd-utilization') return 'utilization';
    if (tab === 'cred-lnd-outstanding') return 'outstanding';
    return 'all';
  }, [tab]);

  const isLndAppTab = ['cred-lnd-apps', 'cred-lnd-credit-apps', 'cred-lnd-limits', 'cred-lnd-utilization', 'cred-lnd-outstanding', 'cred-lnd-repayments'].includes(tab);
  const lndAppsQ = useQuery({
    queryKey: ['admin-cred-lnd-apps', lndAppView, search, statusFilter, page],
    enabled: isLndAppTab,
    queryFn: async () =>
      (await api.get('/admin/credit-management/lender/applications', { params: { view: lndAppView, search: search || undefined, status: statusFilter, page, limit: 15 } })).data,
  });

  const lndApiLogsQ = useQuery({
    queryKey: ['admin-cred-lnd-apilogs', page],
    enabled: tab === 'cred-lnd-api-status',
    queryFn: async () => (await api.get('/admin/credit-management/lender/api-logs', { params: { page, limit: 20 } })).data,
  });

  const lndWebhooksQ = useQuery({
    queryKey: ['admin-cred-lnd-webhooks', page],
    enabled: tab === 'cred-lnd-webhooks',
    queryFn: async () => (await api.get('/admin/credit-management/lender/webhook-logs', { params: { page, limit: 20 } })).data,
  });

  const lndReconQ = useQuery({
    queryKey: ['admin-cred-lnd-recon', page],
    enabled: tab === 'cred-lnd-reconciliation',
    queryFn: async () => (await api.get('/admin/credit-management/lender/reconciliation', { params: { page, limit: 20 } })).data,
  });

  const txnsQ = useQuery({
    queryKey: ['admin-cred-txns', systemFilter, search, page],
    enabled: tab === 'cred-transactions',
    queryFn: async () =>
      (await api.get('/admin/credit-management/transactions', { params: { creditSystem: systemFilter, search: search || undefined, page, limit: 20 } })).data,
  });

  const adjQ = useQuery({
    queryKey: ['admin-cred-adj', systemFilter],
    enabled: tab === 'cred-adjustments',
    queryFn: async () => (await api.get('/admin/credit-management/adjustments', { params: { creditSystem: systemFilter } })).data.data,
  });

  const reportsQ = useQuery({
    queryKey: ['admin-cred-reports'],
    enabled: tab === 'cred-reports',
    queryFn: async () => (await api.get('/admin/credit-management/reports')).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-cred-settings'],
    enabled: tab === 'cred-settings',
    queryFn: async () => (await api.get('/admin/credit-management/settings')).data.data,
  });
  const [settingsDraft, setSettingsDraft] = useState<any>(null);
  const currentSettings = settingsDraft || settingsQ.data;

  // Actions
  const handleSaveLimitAndStatus = async () => {
    if (!editAccount || !editReason.trim()) return;
    setBusy(true);
    try {
      const path =
        editAccount.system === 'customer_retailer'
          ? `/admin/credit-management/customer-retailer/accounts/${editAccount.item._id}`
          : `/admin/credit-management/retailer-wholesaler/accounts/${editAccount.item._id}`;
      await api.patch(path, {
        creditLimitPaise: Math.round(Number(editLimitRupees || 0) * 100),
        lifecycleStatus: editStatus,
        reason: editReason.trim(),
      });
      setEditAccount(null);
      setEditReason('');
      onNotify(c('accountUpdatedToast', 'Credit limit & lifecycle status updated'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to update credit account'));
    } finally {
      setBusy(false);
    }
  };

  const handleRecordRepayment = async () => {
    if (!repayModal) return;
    setBusy(true);
    try {
      const amtPaise = Math.round(Number(repayRupees || 0) * 100);
      if (repayModal.system === 'customer_retailer') {
        await api.post('/admin/credit-management/customer-retailer/repayments', {
          accountId: repayModal.item._id,
          amountPaise: amtPaise,
          paymentMethod: repayMethod,
          paymentReference: repayRef,
        });
      } else if (repayModal.system === 'retailer_wholesaler') {
        await api.post('/admin/credit-management/retailer-wholesaler/repayments', {
          accountId: repayModal.item._id,
          amountPaise: amtPaise,
          paymentMethod: repayMethod,
          paymentReference: repayRef,
        });
      } else {
        await api.post('/admin/credit-management/lender/repayments', {
          applicationId: repayModal.item._id,
          amountPaise: amtPaise,
          paymentReference: repayRef,
          lenderConfirmed: repayLenderConfirmed,
        });
      }
      setRepayModal(null);
      setRepayRef('');
      setRepayLenderConfirmed(false);
      onNotify(c('repaymentSavedToast', 'Verified repayment recorded'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Repayment failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleSendReminder = async (id: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/credit-management/customer-retailer/accounts/${id}/remind`, {});
      onNotify(c('reminderSentToast', 'Overdue repayment reminder sent'));
    } catch (err) {
      onNotify(getApiError(err, 'Failed to send reminder'));
    } finally {
      setBusy(false);
    }
  };

  const handleDecideRequest = async () => {
    if (!reqModal || !reqReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/credit-management/retailer-wholesaler/requests/${reqModal._id}/decide`, {
        decision: reqDecision,
        approvedLimitPaise: reqLimitRupees ? Math.round(Number(reqLimitRupees) * 100) : undefined,
        reason: reqReason.trim(),
      });
      setReqModal(null);
      setReqReason('');
      onNotify(c('requestDecidedToast', 'B2B credit request decision recorded'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Decision failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveLender = async () => {
    setBusy(true);
    try {
      await api.post('/admin/credit-management/lender/partners', {
        code: lndCode,
        name: lndName,
        rbiRegulatedEntityName: lndRbiName,
        environment: lndEnv,
        webhookUrl: lndWebhookUrl || undefined,
        webhookSecret: lndWebhookSecret || undefined,
      });
      setLenderModal(false);
      setLndWebhookSecret('');
      onNotify(c('lenderSavedToast', 'Third-party lender configuration saved securely'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save lender'));
    } finally {
      setBusy(false);
    }
  };

  const handleLenderHealthCheck = async (code: string) => {
    setBusy(true);
    try {
      await api.post(`/admin/credit-management/lender/partners/${code}/health-check`, {});
      onNotify(`${code}: ${c('healthCheckToast', 'API health check completed')}`);
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Health check failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleRunLenderRecon = async () => {
    setBusy(true);
    try {
      const r = await api.post('/admin/credit-management/lender/reconciliation/run', {});
      onNotify(`${c('reconCompleteToast', 'Lender reconciliation completed')} (${r.data?.data?.evaluated || 0})`);
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Reconciliation failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAdjustment = async () => {
    setBusy(true);
    try {
      await api.post('/admin/credit-management/adjustments', {
        creditSystem: adjSystem,
        accountId: adjAccountId,
        adjustmentType: adjType,
        amountPaise: Math.round(Number(adjRupees || 0) * 100),
        reason: adjReason,
      });
      setAdjModal(false);
      setAdjReason('');
      onNotify(c('adjCreatedToast', 'Credit adjustment staged for approval'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Adjustment failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleApproveAdjustment = async (id: string, decision: 'approved' | 'rejected') => {
    setBusy(true);
    try {
      await api.post(`/admin/credit-management/adjustments/${id}/approve`, { decision });
      onNotify(`${c('adjUpdatedToast', 'Adjustment')} ${st(decision)}`);
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Adjustment decision failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!currentSettings) return;
    setBusy(true);
    try {
      await api.put('/admin/credit-management/settings', {
        nearLimitThresholdPct: Number(currentSettings.nearLimitThresholdPct || 80),
        overdueGraceDays: Number(currentSettings.overdueGraceDays || 0),
        autoReserveOnB2cCreditOrder: Boolean(currentSettings.autoReserveOnB2cCreditOrder),
        autoReserveOnB2bCreditOrder: Boolean(currentSettings.autoReserveOnB2bCreditOrder),
        requireWholesalerApprovalForB2bCredit: Boolean(currentSettings.requireWholesalerApprovalForB2bCredit),
        requireMakerCheckerForAdjustments: Boolean(currentSettings.requireMakerCheckerForAdjustments),
        allowSharedCustomerCreditAcrossRetailers: Boolean(currentSettings.allowSharedCustomerCreditAcrossRetailers),
        autoAlertOnOverdue: Boolean(currentSettings.autoAlertOnOverdue),
      });
      setSettingsDraft(null);
      onNotify(c('settingsSavedToast', 'Credit management settings saved'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save credit settings'));
    } finally {
      setBusy(false);
    }
  };

  const toolbar = (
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
            placeholder={c('searchPlaceholder', 'Search customer, retailer, wholesaler, lender ref...')}
            className="w-full pl-9 pr-3 py-1.5 text-sm border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/30"
          />
        </div>
        <select value={range} onChange={(e) => setRange(e.target.value)} className="px-2.5 py-1.5 text-sm border border-slate-200 rounded-lg bg-white">
          <option value="all">{c('ranges.all', 'All Time')}</option>
          <option value="today">{c('ranges.today', 'Today')}</option>
          <option value="7d">{c('ranges.7d', 'Last 7 Days')}</option>
          <option value="30d">{c('ranges.30d', 'Last 30 Days')}</option>
          <option value="90d">{c('ranges.90d', 'Last 90 Days')}</option>
        </select>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSearch('');
            setStatusFilter('all');
            setSystemFilter('all');
            invalidateAll();
          }}
        >
          <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {c('refresh', 'Refresh')}
        </Button>
      </div>
    </Card>
  );

  const sharedModals = (
    <>
      {editAccount && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-900">{c('manageLimitTitle', 'Manage Credit Limit & Status')}</h3>
              <button onClick={() => setEditAccount(null)}><X className="w-4 h-4" /></button>
            </div>
            <div>
              <label className="text-xs font-semibold">{c('cols.limit', 'Approved Credit Limit (₹)')}</label>
              <input type="number" value={editLimitRupees} onChange={(e) => setEditLimitRupees(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
            </div>
            <div>
              <label className="text-xs font-semibold">{c('cols.status', 'Lifecycle Status')}</label>
              <select value={editStatus} onChange={(e) => setEditStatus(e.target.value)} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm">
                {['draft', 'pending_approval', 'active', 'partially_utilized', 'fully_utilized', 'repayment_due', 'overdue', 'on_hold', 'suspended', 'closed', 'rejected'].map((s) => (
                  <option key={s} value={s}>{st(s)}</option>
                ))}
              </select>
            </div>
            <textarea rows={2} value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder={c('reasonRequired', 'Reason for change *')} className="w-full px-3 py-2 border rounded-lg text-sm" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditAccount(null)}>{c('cancel', 'Cancel')}</Button>
              <Button size="sm" disabled={busy || editReason.trim().length < 3} onClick={handleSaveLimitAndStatus}>{c('confirm', 'Update')}</Button>
            </div>
          </Card>
        </div>
      )}

      {repayModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="font-bold text-slate-900">{c('recordRepayTitle', 'Record Verified Repayment')}</h3>
              <button onClick={() => setRepayModal(null)}><X className="w-4 h-4" /></button>
            </div>
            <input type="number" value={repayRupees} onChange={(e) => setRepayRupees(e.target.value)} placeholder="Repayment Amount (₹)" className="w-full px-3 py-2 border rounded-lg text-sm" />
            <input value={repayRef} onChange={(e) => setRepayRef(e.target.value)} placeholder="Verified UTR / Payment Reference *" className="w-full px-3 py-2 border rounded-lg text-sm" />
            {repayModal.system === 'third_party_lender' && (
              <label className="flex items-center gap-2 text-xs font-medium text-amber-800 bg-amber-50 p-2 rounded-lg">
                <input type="checkbox" checked={repayLenderConfirmed} onChange={(e) => setRepayLenderConfirmed(e.target.checked)} />
                {c('lenderConfirmLabel', 'Verified with external lender confirmation / webhook')}
              </label>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRepayModal(null)}>{c('cancel', 'Cancel')}</Button>
              <Button size="sm" disabled={busy || repayRef.trim().length < 3} onClick={handleRecordRepayment}>{c('confirm', 'Record Repayment')}</Button>
            </div>
          </Card>
        </div>
      )}
    </>
  );

  // =========================================================================
  // 1. CENTRALIZED CREDIT DASHBOARD (SEPARATE LEDGERS A, B & C)
  // =========================================================================
  if (tab === 'cred-dashboard') {
    const ov = dashboardQ.data?.overall || {};
    const sys = dashboardQ.data?.systems || {};
    const cr = sys.customerRetailer || {};
    const rw = sys.retailerWholesaler || {};
    const lnd = sys.thirdPartyLender || {};

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{c('dashboardTitle', 'Multi-System Credit Command Center')}</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {c('dashboardSubtitle', 'Strict isolation across Customer–Retailer Khata, Retailer–Wholesaler B2B Credit, and Third-Party Lender Credit')}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/credit-management/reports?export=csv', 'multi-system-credit-report.csv')}>
            <Download className="w-4 h-4 mr-1.5" /> {c('exportReportBtn', 'Export Credit Report')}
          </Button>
        </div>

        {toolbar}

        {/* Overall Risk & Portfolio Summary Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {[
            { label: c('ov.activeAccounts', 'Active Accounts'), val: String(ov.totalActiveCreditAccounts || 0), tone: 'border-l-blue-600' },
            { label: c('ov.approvedLimits', 'Approved Limits'), val: formatINR(ov.totalApprovedCreditLimitsPaise || 0), tone: 'border-l-indigo-600' },
            { label: c('ov.utilized', 'Credit Utilized'), val: formatINR(ov.totalCreditUtilizedPaise || 0), tone: 'border-l-sky-600' },
            { label: c('ov.available', 'Available Credit'), val: formatINR(ov.totalAvailableCreditPaise || 0), tone: 'border-l-emerald-600' },
            { label: c('ov.outstanding', 'Total Outstanding'), val: formatINR(ov.totalOutstandingCreditPaise || 0), tone: 'border-l-amber-600' },
            { label: c('ov.repaid', 'Total Repaid'), val: formatINR(ov.totalRepaidAmountPaise || 0), tone: 'border-l-teal-600' },
            { label: c('ov.overdue', 'Total Overdue'), val: formatINR(ov.totalOverdueAmountPaise || 0), tone: 'border-l-rose-600' },
            { label: c('ov.pendingReq', 'Pending Requests'), val: String(ov.pendingCreditRequests || 0), tone: 'border-l-yellow-500' },
            { label: c('ov.rejectedReq', 'Rejected Requests'), val: String(ov.rejectedCreditRequests || 0), tone: 'border-l-slate-500' },
            { label: c('ov.nearLimit', 'Near Limit Accounts'), val: String(ov.accountsNearLimit || 0), tone: 'border-l-orange-500' },
            { label: c('ov.riskAccounts', 'Risk / Overdue / Blocked'), val: String(ov.accountsInRiskStatus || 0), tone: 'border-l-red-600' },
            { label: c('ov.lenderRecon', 'Lender Recon Exceptions'), val: String(ov.lenderReconciliationExceptions || 0), tone: 'border-l-purple-600' },
          ].map((k, idx) => (
            <Card key={idx} className={`p-3.5 border-l-4 ${k.tone}`}>
              <p className="text-[11px] font-semibold text-slate-500 uppercase truncate">{k.label}</p>
              <p className="text-base font-extrabold text-slate-900 mt-1 tabular-nums">{k.val}</p>
            </Card>
          ))}
        </div>

        {/* Three Strictly Independent Credit Systems */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-5 border-t-4 border-t-blue-600 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <Badge tone="blue">{c('ledgerABadge', 'LEDGER A')}</Badge>
                <h2 className="text-sm font-bold text-slate-900 mt-1">{c('sysATitle', 'Customer–Retailer Credit')}</h2>
              </div>
              <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('cred-cr-all')}>{c('openLedgerBtn', 'Open')}</Button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span>{c('limitsLabel', 'Credit Limits')}</span><strong>{formatINR(cr.totalLimitsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('utilizedLabel', 'Utilized / Outstanding')}</span><strong>{formatINR(cr.totalOutstandingPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('repaidLabel', 'Repayments')}</span><strong className="text-emerald-700">{formatINR(cr.totalRepaymentsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('overdueLabel', 'Overdue')}</span><strong className="text-rose-600">{formatINR(cr.totalOverduePaise || 0)}</strong></div>
            </div>
          </Card>

          <Card className="p-5 border-t-4 border-t-indigo-600 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <Badge tone="blue">{c('ledgerBBadge', 'LEDGER B')}</Badge>
                <h2 className="text-sm font-bold text-slate-900 mt-1">{c('sysBTitle', 'Retailer–Wholesaler Credit')}</h2>
              </div>
              <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('cred-rw-all')}>{c('openLedgerBtn', 'Open')}</Button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span>{c('limitsLabel', 'B2B Credit Limits')}</span><strong>{formatINR(rw.totalLimitsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('utilizedLabel', 'Utilized / Outstanding')}</span><strong>{formatINR(rw.totalOutstandingPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('repaidLabel', 'Repayments')}</span><strong className="text-emerald-700">{formatINR(rw.totalRepaymentsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('overdueLabel', 'Overdue')}</span><strong className="text-rose-600">{formatINR(rw.totalOverduePaise || 0)}</strong></div>
            </div>
          </Card>

          <Card className="p-5 border-t-4 border-t-violet-600 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <Badge tone="amber">{c('ledgerCBadge', 'LEDGER C • NON-POOL')}</Badge>
                <h2 className="text-sm font-bold text-slate-900 mt-1">{c('sysCTitle', 'Third-Party Lender Credit')}</h2>
              </div>
              <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('cred-lnd-apps')}>{c('openLedgerBtn', 'Open')}</Button>
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex justify-between"><span>{c('limitsLabel', 'Lender Approved Limits')}</span><strong>{formatINR(lnd.totalApprovedLimitsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('utilizedLabel', 'Utilized / Outstanding')}</span><strong>{formatINR(lnd.totalOutstandingPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('repaidLabel', 'Lender Repayments')}</span><strong className="text-emerald-700">{formatINR(lnd.totalRepaymentsPaise || 0)}</strong></div>
              <div className="flex justify-between"><span>{c('overdueLabel', 'Overdue')}</span><strong className="text-rose-600">{formatINR(lnd.totalOverduePaise || 0)}</strong></div>
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. SYSTEM A: CUSTOMER-RETAILER CREDIT
  // =========================================================================
  if (tab === 'cred-cr-retailer') {
    const items: any[] = crRetailersQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-cr-retailer', 'Retailer-wise Customer Credit')}</h1>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">{c('cols.retailer', 'Retailer')}</th>
                <th className="p-3">{c('cols.city', 'City / PIN')}</th>
                <th className="p-3 text-right">{c('cols.customers', 'Customers')}</th>
                <th className="p-3 text-right">{c('cols.limit', 'Assigned Limit')}</th>
                <th className="p-3 text-right">{c('cols.utilized', 'Utilized')}</th>
                <th className="p-3 text-right">{c('cols.available', 'Available')}</th>
                <th className="p-3 text-right">{c('cols.repaid', 'Repaid')}</th>
                <th className="p-3 text-right">{c('cols.overdue', 'Overdue')}</th>
                <th className="p-3">{c('cols.status', 'Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={9} className="p-8 text-center text-slate-500">{c('emptyCr', 'No Customer-Retailer Khata facilities found.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r.retailerId}>
                    <td className="p-3 font-semibold">{r.retailerName}</td>
                    <td className="p-3">{r.city} {r.pincode}</td>
                    <td className="p-3 text-right font-bold">{r.totalCustomersWithCredit}</td>
                    <td className="p-3 text-right">{formatINR(r.totalLimitPaise)}</td>
                    <td className="p-3 text-right text-blue-700 font-semibold">{formatINR(r.totalUtilizedPaise)}</td>
                    <td className="p-3 text-right text-emerald-700">{formatINR(r.totalAvailablePaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.totalRepaymentsPaise)}</td>
                    <td className="p-3 text-right text-rose-600 font-bold">{formatINR(r.totalOverduePaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (isCrAccountTab) {
    const items: any[] = crAccountsQ.data?.data?.items || [];
    const reqItems: any[] = crRequestsQ.data || [];
    const disputeItems: any[] = crDisputesQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{c(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{c('crIsolateNote', 'Per customer–retailer relationship isolation: credit from one store does not carry to another.')}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {tab === 'cred-cr-all' && (
              <div className="flex gap-1 bg-slate-100 p-1 rounded-lg text-xs">
                {([
                  ['accounts', c('crSub.accounts', 'Accounts')],
                  ['requests', c('crSub.requests', 'Credit Requests')],
                  ['disputes', c('crSub.disputes', 'Disputed Txns')],
                ] as const).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setCrSubView(id)}
                    className={`px-2.5 py-1 rounded-md font-semibold ${crSubView === id ? 'bg-white text-blue-700 shadow-sm' : 'text-slate-600'}`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
            <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/credit-management/customer-retailer/accounts?view=${crAcctView}&export=csv`, `customer-credit-${crAcctView}.csv`)}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
          </div>
        </div>
        {toolbar}
        {tab === 'cred-cr-all' && crSubView === 'requests' ? (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                <tr>
                  <th className="p-3">{c('cols.customer', 'Customer')}</th>
                  <th className="p-3">{c('cols.retailer', 'Retailer')}</th>
                  <th className="p-3 text-right">Requested Limit</th>
                  <th className="p-3">Tenure</th>
                  <th className="p-3">Status</th>
                  <th className="p-3">Notes / Reason</th>
                  <th className="p-3">{c('cols.date', 'Submitted')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {reqItems.length === 0 ? (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-500">No customer-retailer credit requests found.</td></tr>
                ) : (
                  reqItems.map((r) => (
                    <tr key={r._id}>
                      <td className="p-3"><div className="font-semibold">{r.customerId?.fullName || 'Customer'}</div><div className="text-[11px] text-slate-500">{r.customerId?.mobile}</div></td>
                      <td className="p-3">{r.shopId?.name || 'Retail Store'}</td>
                      <td className="p-3 text-right font-bold">{formatINR(r.requestedLimitPaise)}</td>
                      <td className="p-3">{r.requestedDurationDays}d</td>
                      <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                      <td className="p-3 max-w-xs truncate">{r.rejectionReason || r.retailerInfoPrompt || r.customerNotes || '—'}</td>
                      <td className="p-3">{formatDateIST(r.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        ) : tab === 'cred-cr-all' && crSubView === 'disputes' ? (
          <Card className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b text-slate-600 uppercase">
                <tr>
                  <th className="p-3">Txn Ref</th>
                  <th className="p-3">{c('cols.customer', 'Customer')}</th>
                  <th className="p-3">{c('cols.retailer', 'Retailer')}</th>
                  <th className="p-3">Type</th>
                  <th className="p-3 text-right">Amount</th>
                  <th className="p-3">Dispute Reason</th>
                  <th className="p-3">{c('cols.date', 'Date')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {disputeItems.length === 0 ? (
                  <tr><td colSpan={7} className="p-8 text-center text-slate-500">No disputed Khata transactions found.</td></tr>
                ) : (
                  disputeItems.map((d) => (
                    <tr key={d._id}>
                      <td className="p-3 font-semibold">{d.transactionRef}</td>
                      <td className="p-3">{d.customerId?.fullName || 'Customer'} ({d.customerId?.mobile})</td>
                      <td className="p-3">{d.shopId?.name || 'Retail Store'}</td>
                      <td className="p-3">{d.type}</td>
                      <td className="p-3 text-right font-bold">{formatINR(d.amountPaise)}</td>
                      <td className="p-3 text-rose-700">{d.disputeNotes || '—'}</td>
                      <td className="p-3">{formatDateIST(d.disputedAt || d.createdAt)}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </Card>
        ) : (
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">{c('cols.customer', 'Customer')}</th>
                <th className="p-3">{c('cols.retailer', 'Associated Retailer')}</th>
                <th className="p-3 text-right">{c('cols.limit', 'Approved Limit')}</th>
                <th className="p-3 text-right">{c('cols.utilized', 'Utilized')}</th>
                <th className="p-3 text-right">{c('cols.available', 'Available')}</th>
                <th className="p-3">{c('cols.dueDate', 'Due Date')}</th>
                <th className="p-3">{c('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{c('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyCr', 'No customer credit accounts found.')}</td></tr>
              ) : (
                items.map((a) => (
                  <tr key={a._id}>
                    <td className="p-3"><div className="font-semibold">{a.customerName}</div><div className="text-[11px] text-slate-500">{a.customerMobile}</div></td>
                    <td className="p-3 font-medium">{a.retailerName}</td>
                    <td className="p-3 text-right font-semibold">{formatINR(a.approvedLimitPaise)}</td>
                    <td className="p-3 text-right font-bold text-blue-700">{formatINR(a.utilizedPaise)} ({a.utilizationPct}%)</td>
                    <td className="p-3 text-right text-emerald-700">{formatINR(a.availableCreditPaise)}</td>
                    <td className="p-3">{a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}{a.isOverdue && <div className="text-[10px] text-rose-600 font-bold">{a.daysOverdue}d overdue</div>}</td>
                    <td className="p-3"><Badge tone={tone(a.lifecycleStatus)}>{st(a.lifecycleStatus)}</Badge></td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => { setEditAccount({ system: 'customer_retailer', item: a }); setEditLimitRupees(String((a.approvedLimitPaise / 100).toFixed(2))); setEditStatus(a.lifecycleStatus); }}>{c('manageLimitBtn', 'Manage')}</Button>
                      {a.outstandingPaise > 0 && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => { setRepayModal({ system: 'customer_retailer', item: a }); setRepayRupees(String((a.outstandingPaise / 100).toFixed(2))); }}>{c('repayBtn', 'Repay')}</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleSendReminder(a._id)}><Bell className="w-3.5 h-3.5" /></Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        )}
        {sharedModals}
      </div>
    );
  }

  if (tab === 'cred-cr-repayments' || tab === 'cred-rw-repayments') {
    const isB2b = tab === 'cred-rw-repayments';
    const items: any[] = (isB2b ? rwRepaymentsQ.data?.data : crRepaymentsQ.data?.data) || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c(`tabs.${tab}`, tab)}</h1>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Ref</th>
                <th className="p-3">{c('cols.party', 'Borrower')}</th>
                <th className="p-3">{c('cols.counterparty', 'Creditor')}</th>
                <th className="p-3 text-right">{c('cols.amount', 'Repaid')}</th>
                <th className="p-3 text-right">{c('cols.balanceAfter', 'Balance After')}</th>
                <th className="p-3">Method / Payment Ref</th>
                <th className="p-3">{c('cols.date', 'Date')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyRepays', 'No verified repayments recorded yet.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.transactionRef}</td>
                    <td className="p-3">{isB2b ? (r.buyerId?.fullName || 'Retailer') : (r.customerId?.fullName || 'Customer')}</td>
                    <td className="p-3">{isB2b ? (r.wholesalerId?.companyName || 'Wholesaler') : (r.shopId?.name || 'Retail Store')}</td>
                    <td className="p-3 text-right font-bold text-emerald-700">{formatINR(r.amountPaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.balanceAfterPaise)}</td>
                    <td className="p-3">{r.paymentMethod || 'upi'} • {r.paymentReference || '—'}</td>
                    <td className="p-3 text-slate-500">{formatDateIST(r.createdAt)}</td>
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
  // 3. SYSTEM B: RETAILER-WHOLESALER CREDIT (B2B)
  // =========================================================================
  if (tab === 'cred-rw-wholesaler') {
    const items: any[] = rwWholesalersQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-rw-wholesaler', 'Wholesaler-wise B2B Credit')}</h1>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">{c('cols.wholesaler', 'Wholesaler')}</th>
                <th className="p-3 text-right">{c('cols.retailersCount', 'Retailers')}</th>
                <th className="p-3 text-right">{c('cols.limit', 'Assigned Limit')}</th>
                <th className="p-3 text-right">{c('cols.utilized', 'Utilized')}</th>
                <th className="p-3 text-right">{c('cols.available', 'Available')}</th>
                <th className="p-3 text-right">{c('cols.repaid', 'Repaid')}</th>
                <th className="p-3 text-right">{c('cols.overdue', 'Overdue')}</th>
                <th className="p-3">{c('cols.status', 'Status')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyRw', 'No Wholesaler B2B credit exposure found.')}</td></tr>
              ) : (
                items.map((w) => (
                  <tr key={w.wholesalerId}>
                    <td className="p-3 font-semibold">{w.wholesalerName}</td>
                    <td className="p-3 text-right font-bold">{w.totalRetailersWithCredit}</td>
                    <td className="p-3 text-right">{formatINR(w.totalLimitPaise)}</td>
                    <td className="p-3 text-right text-blue-700 font-semibold">{formatINR(w.totalUtilizedPaise)}</td>
                    <td className="p-3 text-right text-emerald-700">{formatINR(w.totalAvailablePaise)}</td>
                    <td className="p-3 text-right">{formatINR(w.totalRepaymentsPaise)}</td>
                    <td className="p-3 text-right text-rose-600 font-bold">{formatINR(w.totalOverduePaise)}</td>
                    <td className="p-3"><Badge tone={tone(w.status)}>{st(w.status)}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (isRwAccountTab) {
    const items: any[] = rwAccountsQ.data?.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{c(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{c('rwIsolateNote', 'Per retailer–wholesaler relationship isolation: limits and balances never merge across wholesalers.')}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/credit-management/retailer-wholesaler/accounts?view=${rwAcctView}&export=csv`, `b2b-credit-${rwAcctView}.csv`)}>
            <Download className="w-3.5 h-3.5 mr-1" /> CSV
          </Button>
        </div>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">{c('cols.retailer', 'Retailer / Buyer')}</th>
                <th className="p-3">{c('cols.wholesaler', 'Wholesaler')}</th>
                <th className="p-3 text-right">{c('cols.limit', 'Approved Limit')}</th>
                <th className="p-3 text-right">{c('cols.utilized', 'Utilized')}</th>
                <th className="p-3 text-right">{c('cols.available', 'Available')}</th>
                <th className="p-3">{c('cols.dueDate', 'Due Date')}</th>
                <th className="p-3">{c('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{c('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyRw', 'No Retailer-Wholesaler accounts found.')}</td></tr>
              ) : (
                items.map((a) => (
                  <tr key={a._id}>
                    <td className="p-3"><div className="font-semibold">{a.retailerName}</div><div className="text-[11px] text-slate-500">{a.retailerMobile}</div></td>
                    <td className="p-3 font-medium">{a.wholesalerName}</td>
                    <td className="p-3 text-right font-semibold">{formatINR(a.approvedLimitPaise)}</td>
                    <td className="p-3 text-right font-bold text-blue-700">{formatINR(a.utilizedPaise)}</td>
                    <td className="p-3 text-right text-emerald-700">{formatINR(a.availableCreditPaise)}</td>
                    <td className="p-3">{a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}</td>
                    <td className="p-3"><Badge tone={tone(a.lifecycleStatus)}>{st(a.lifecycleStatus)}</Badge></td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => { setEditAccount({ system: 'retailer_wholesaler', item: a }); setEditLimitRupees(String((a.approvedLimitPaise / 100).toFixed(2))); setEditStatus(a.lifecycleStatus); }}>{c('manageLimitBtn', 'Manage')}</Button>
                      {a.outstandingPaise > 0 && (
                        <Button size="sm" variant="outline" onClick={() => { setRepayModal({ system: 'retailer_wholesaler', item: a }); setRepayRupees(String((a.outstandingPaise / 100).toFixed(2))); }}>{c('repayBtn', 'Repay')}</Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {sharedModals}
      </div>
    );
  }

  if (tab === 'cred-rw-requests') {
    const items: any[] = rwRequestsQ.data?.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-rw-requests', 'B2B Credit Requests')}</h1>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Request #</th>
                <th className="p-3">{c('cols.retailer', 'Retailer')}</th>
                <th className="p-3">{c('cols.wholesaler', 'Wholesaler')}</th>
                <th className="p-3 text-right">{c('cols.requestedLimit', 'Requested')}</th>
                <th className="p-3 text-right">{c('cols.approvedLimit', 'Approved')}</th>
                <th className="p-3">Wholesaler Gate</th>
                <th className="p-3">{c('cols.status', 'Status')}</th>
                <th className="p-3 text-right">{c('cols.actions', 'Actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyRequests', 'No B2B credit requests submitted.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.requestNumber}</td>
                    <td className="p-3">{r.buyerId?.fullName || r.retailerName}</td>
                    <td className="p-3">{r.wholesalerId?.companyName || r.counterpartyName}</td>
                    <td className="p-3 text-right font-semibold">{formatINR(r.requestedLimitPaise)}</td>
                    <td className="p-3 text-right font-bold text-emerald-700">{formatINR(r.approvedLimitPaise || 0)}</td>
                    <td className="p-3"><Badge tone={tone(r.wholesalerDecisionStatus)}>{st(r.wholesalerDecisionStatus)}</Badge></td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                    <td className="p-3 text-right">
                      {!['approved', 'partially_approved', 'rejected', 'cancelled'].includes(r.status) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setReqModal(r);
                            setReqDecision('approved');
                            setReqLimitRupees(String((r.requestedLimitPaise / 100).toFixed(2)));
                          }}
                        >
                          {c('decideBtn', 'Review')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {reqModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{reqModal.requestNumber} — {c('decideBtn', 'Review Request')}</h3>
                <button onClick={() => setReqModal(null)}><X className="w-4 h-4" /></button>
              </div>
              <select value={reqDecision} onChange={(e) => setReqDecision(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="wholesaler_approve">{c('wsApproveOpt', 'Record Wholesaler Approval')}</option>
                <option value="approved">{c('approveOpt', 'Approve Full Limit')}</option>
                <option value="partially_approved">{c('partialApproveOpt', 'Partially Approve Limit')}</option>
                <option value="under_review">{c('underReviewOpt', 'Mark Under Review')}</option>
                <option value="rejected">{c('rejectOpt', 'Reject Request')}</option>
              </select>
              {['approved', 'partially_approved'].includes(reqDecision) && (
                <input type="number" value={reqLimitRupees} onChange={(e) => setReqLimitRupees(e.target.value)} placeholder="Approved Limit (₹)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              )}
              <textarea rows={3} value={reqReason} onChange={(e) => setReqReason(e.target.value)} placeholder={c('reasonRequired', 'Decision reason *')} className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setReqModal(null)}>{c('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || reqReason.trim().length < 3} onClick={handleDecideRequest}>{c('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'cred-rw-utilization') {
    const reservations: any[] = rwUtilQ.data?.reservations || [];
    const orders: any[] = rwUtilQ.data?.orders || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-rw-utilization', 'B2B Credit Utilization & Reservations')}</h1>
        <Card className="overflow-x-auto">
          <div className="p-3 border-b bg-slate-50 text-xs font-bold">{c('reservationsTitle', 'Active Credit Reservations')} ({reservations.length})</div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Ref</th>
                <th className="p-3">Order #</th>
                <th className="p-3 text-right">Reserved</th>
                <th className="p-3 text-right">Utilized</th>
                <th className="p-3 text-right">Released</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {reservations.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">{c('emptyReservations', 'No credit reservations yet.')}</td></tr>
              ) : (
                reservations.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.reservationRef}</td>
                    <td className="p-3 text-blue-700 font-medium">{r.orderNumber}</td>
                    <td className="p-3 text-right">{formatINR(r.reservedAmountPaise)}</td>
                    <td className="p-3 text-right font-bold">{formatINR(r.utilizedAmountPaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.releasedAmountPaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.status)}>{st(r.status)}</Badge></td>
                    <td className="p-3 text-right space-x-1">
                      {r.status === 'reserved' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy} onClick={async () => { await api.post(`/admin/credit-management/retailer-wholesaler/reservations/${r._id}/utilize`, {}); invalidateAll(); }}>Utilize</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { await api.post(`/admin/credit-management/retailer-wholesaler/reservations/${r._id}/release`, {}); invalidateAll(); }}>Release</Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto">
          <div className="p-3 border-b bg-slate-50 text-xs font-bold">{c('poCreditOrdersTitle', 'B2B Purchase Orders Using Supplier Credit')} ({orders.length})</div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Order #</th>
                <th className="p-3">{c('cols.retailer', 'Retailer')}</th>
                <th className="p-3">{c('cols.wholesaler', 'Wholesaler')}</th>
                <th className="p-3 text-right">{c('cols.amount', 'Amount')}</th>
                <th className="p-3">Order Status</th>
                <th className="p-3">Payment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {orders.length === 0 ? (
                <tr><td colSpan={6} className="p-6 text-center text-slate-500">{c('emptyRwOrders', 'No B2B credit orders yet.')}</td></tr>
              ) : (
                orders.map((o) => (
                  <tr key={o._id}>
                    <td className="p-3 font-semibold text-blue-700">{o.orderNumber}</td>
                    <td className="p-3">{o.buyerId?.fullName || 'Retailer'}</td>
                    <td className="p-3">{o.sellerId?.companyName || o.sellerId?.businessName || 'Wholesaler'}</td>
                    <td className="p-3 text-right font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="p-3"><Badge tone={tone(o.status)}>{st(o.status)}</Badge></td>
                    <td className="p-3"><Badge tone={tone(o.paymentStatus)}>{st(o.paymentStatus)}</Badge></td>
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
  // 4. SYSTEM C: THIRD-PARTY LENDER CREDIT
  // =========================================================================
  if (tab === 'cred-lnd-partners') {
    const items: any[] = lndPartnersQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-lnd-partners', 'Third-Party Lender Management')}</h1>
            <p className="text-xs text-slate-500">{c('lenderSecretNote', 'Credentials and webhook secrets are encrypted at rest and never exposed to the frontend.')}</p>
          </div>
          <Button size="sm" onClick={() => setLenderModal(true)}><Plus className="w-3.5 h-3.5 mr-1" /> {c('addLenderBtn', 'Add / Configure Lender')}</Button>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Code</th>
                <th className="p-3">Lender Name / NBFC</th>
                <th className="p-3">Env</th>
                <th className="p-3 text-right">Products</th>
                <th className="p-3">API Health</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyLenders', 'No lending partners configured.')}</td></tr>
              ) : (
                items.map((l) => (
                  <tr key={l._id}>
                    <td className="p-3 font-mono font-bold">{l.code}</td>
                    <td className="p-3"><div className="font-semibold">{l.name}</div><div className="text-[11px] text-slate-500">{l.rbiRegulatedEntityName}</div></td>
                    <td className="p-3 uppercase"><Badge tone={l.environment === 'production' ? 'green' : 'amber'}>{l.environment || 'sandbox'}</Badge></td>
                    <td className="p-3 text-right font-bold">{l.activeProductsCount || 0}</td>
                    <td className="p-3"><Badge tone={tone(l.healthStatus || 'healthy')}>{st(l.healthStatus || 'healthy')}</Badge></td>
                    <td className="p-3"><Badge tone={l.isActive ? 'green' : 'red'}>{l.isActive ? st('active') : st('suspended')}</Badge></td>
                    <td className="p-3 text-right">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => handleLenderHealthCheck(l.code)}>{c('pingBtn', 'Health Check')}</Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {lenderModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{c('addLenderBtn', 'Configure Lender Partner')}</h3>
                <button onClick={() => setLenderModal(false)}><X className="w-4 h-4" /></button>
              </div>
              <input value={lndCode} onChange={(e) => setLndCode(e.target.value)} placeholder="Lender Code (e.g. HDFC_NBFC) *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={lndName} onChange={(e) => setLndName(e.target.value)} placeholder="Display Name *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={lndRbiName} onChange={(e) => setLndRbiName(e.target.value)} placeholder="RBI Regulated Entity Name *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <select value={lndEnv} onChange={(e) => setLndEnv(e.target.value as any)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="sandbox">Sandbox</option>
                <option value="production">Production</option>
              </select>
              <input value={lndWebhookUrl} onChange={(e) => setLndWebhookUrl(e.target.value)} placeholder="Webhook URL (optional)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input type="password" value={lndWebhookSecret} onChange={(e) => setLndWebhookSecret(e.target.value)} placeholder="Webhook Secret (encrypted, write-only)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setLenderModal(false)}>{c('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !lndCode.trim() || !lndName.trim() || !lndRbiName.trim()} onClick={handleSaveLender}>{c('confirm', 'Save')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'cred-lnd-products') {
    const items: any[] = lndProductsQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-lnd-products', 'Lender Credit Products')}</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Product Code</th>
                <th className="p-3">Lender</th>
                <th className="p-3">Product Name</th>
                <th className="p-3">Eligible Type</th>
                <th className="p-3 text-right">Range</th>
                <th className="p-3">Interest / Fees (Partner Terms)</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyProducts', 'No lender products synced yet.')}</td></tr>
              ) : (
                items.map((p) => (
                  <tr key={p._id}>
                    <td className="p-3 font-mono font-bold">{p.productCode}</td>
                    <td className="p-3">{p.lenderName || p.lenderCode}</td>
                    <td className="p-3 font-semibold">{p.name}</td>
                    <td className="p-3 uppercase"><Badge tone="slate">{p.eligibleApplicantType}</Badge></td>
                    <td className="p-3 text-right">{formatINR(p.minAmountPaise)} – {formatINR(p.maxAmountPaise)}</td>
                    <td className="p-3 text-slate-600">{p.interestInfo}</td>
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

  if (isLndAppTab) {
    const items: any[] = lndAppsQ.data?.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{c(`tabs.${tab}`, tab)}</h1>
            <p className="text-xs text-slate-500">{c('lenderSourceNote', 'Lender-reported approvals and balances are tracked strictly outside platform-owned funds.')}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/credit-management/lender/applications?view=${lndAppView}&export=csv`, `lender-credit-${lndAppView}.csv`)}>
            <Download className="w-3.5 h-3.5 mr-1" /> CSV
          </Button>
        </div>
        {toolbar}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">App #</th>
                <th className="p-3">Applicant</th>
                <th className="p-3">Lender</th>
                <th className="p-3 text-right">Requested</th>
                <th className="p-3 text-right">Lender Approved</th>
                <th className="p-3 text-right">Outstanding</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyLenderApps', 'No third-party lender applications found.')}</td></tr>
              ) : (
                items.map((a) => (
                  <tr key={a._id}>
                    <td className="p-3 font-semibold">{a.applicationNumber}{a.isTestData && <span className="ml-1 text-[10px] text-amber-600">[SANDBOX]</span>}</td>
                    <td className="p-3"><div>{a.applicantName}</div><div className="text-[11px] text-slate-500">{a.applicantMobile}</div></td>
                    <td className="p-3 font-mono">{a.lenderCode}</td>
                    <td className="p-3 text-right">{formatINR(a.requestedAmountPaise)}</td>
                    <td className="p-3 text-right font-semibold text-blue-700">{formatINR(a.approvedLimitPaise)}</td>
                    <td className="p-3 text-right font-bold">{formatINR(a.outstandingPaise)}</td>
                    <td className="p-3"><Badge tone={tone(a.status)}>{st(a.status)}</Badge></td>
                    <td className="p-3 text-right">
                      {a.outstandingPaise > 0 && (
                        <Button size="sm" variant="outline" onClick={() => { setRepayModal({ system: 'third_party_lender', item: a }); setRepayRupees(String((a.outstandingPaise / 100).toFixed(2))); }}>
                          {c('repayBtn', 'Record Lender Repay')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {sharedModals}
      </div>
    );
  }

  if (tab === 'cred-lnd-api-status') {
    const partners: any[] = lndPartnersQ.data || [];
    const logs: any[] = lndApiLogsQ.data?.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-lnd-api-status', 'Lender API Status & Health')}</h1>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {partners.map((p) => (
            <Card key={p._id} className="p-4 flex items-center justify-between">
              <div>
                <p className="text-xs font-bold">{p.name} ({p.code})</p>
                <p className="text-[11px] text-slate-500">{p.environment || 'sandbox'} • {p.lastHealthCheckAt ? formatDateIST(p.lastHealthCheckAt) : 'Not checked'}</p>
              </div>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => handleLenderHealthCheck(p.code)}>{c('pingBtn', 'Check')}</Button>
            </Card>
          ))}
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Lender</th>
                <th className="p-3">API</th>
                <th className="p-3">Env</th>
                <th className="p-3">HTTP</th>
                <th className="p-3">Latency</th>
                <th className="p-3">Result</th>
                <th className="p-3">Checked At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr><td colSpan={7} className="p-6 text-center text-slate-500">{c('emptyApiLogs', 'Run a health check to view API telemetry.')}</td></tr>
              ) : (
                logs.map((l) => (
                  <tr key={l._id}>
                    <td className="p-3 font-mono font-bold">{l.lenderCode}</td>
                    <td className="p-3">{l.apiName}</td>
                    <td className="p-3 uppercase">{l.environment}</td>
                    <td className="p-3">{l.httpStatus}</td>
                    <td className="p-3">{l.responseTimeMs}ms</td>
                    <td className="p-3"><Badge tone={l.success ? 'green' : 'red'}>{l.success ? 'OK' : l.errorMessage || 'FAIL'}</Badge></td>
                    <td className="p-3 text-slate-500">{formatDateIST(l.checkedAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'cred-lnd-webhooks') {
    const items: any[] = lndWebhooksQ.data?.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-lnd-webhooks', 'Lender Webhook Logs')}</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Event ID</th>
                <th className="p-3">Lender</th>
                <th className="p-3">Event Type</th>
                <th className="p-3">Application #</th>
                <th className="p-3">Signature</th>
                <th className="p-3">Status</th>
                <th className="p-3">Received At</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyWebhooks', 'No third-party lender webhooks logged yet.')}</td></tr>
              ) : (
                items.map((w) => (
                  <tr key={w._id}>
                    <td className="p-3 font-mono font-semibold">{w.webhookEventId}</td>
                    <td className="p-3">{w.lenderCode}</td>
                    <td className="p-3">{w.eventType}</td>
                    <td className="p-3 font-medium text-blue-700">{w.applicationNumber || '—'}</td>
                    <td className="p-3"><Badge tone={w.signatureValid ? 'green' : 'red'}>{w.signatureValid ? 'Valid HMAC' : 'Rejected'}</Badge></td>
                    <td className="p-3"><Badge tone={tone(w.processingStatus)}>{st(w.processingStatus)}</Badge></td>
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

  if (tab === 'cred-lnd-reconciliation') {
    const items: any[] = lndReconQ.data?.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-lnd-reconciliation', 'Third-Party Lender Reconciliation')}</h1>
            <p className="text-xs text-slate-500">{c('lenderReconSub', 'Compares platform lender records against lender-reported balances & disbursement events.')}</p>
          </div>
          <Button size="sm" disabled={busy} onClick={handleRunLenderRecon}><RefreshCcw className="w-3.5 h-3.5 mr-1.5" /> {c('runReconBtn', 'Run Lender Reconciliation')}</Button>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Recon Ref</th>
                <th className="p-3">Lender</th>
                <th className="p-3">App #</th>
                <th className="p-3 text-right">Platform Outstanding</th>
                <th className="p-3 text-right">Lender Reported</th>
                <th className="p-3 text-right">Variance</th>
                <th className="p-3">Match Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyLenderRecon', 'Run lender reconciliation to compare records.')}</td></tr>
              ) : (
                items.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3 font-semibold">{r.reconRef}</td>
                    <td className="p-3">{r.lenderCode}</td>
                    <td className="p-3 font-medium text-blue-700">{r.internalRef}</td>
                    <td className="p-3 text-right">{formatINR(r.internalAmountPaise)}</td>
                    <td className="p-3 text-right">{formatINR(r.externalAmountPaise)}</td>
                    <td className={`p-3 text-right font-bold ${r.variancePaise !== 0 ? 'text-rose-600' : 'text-emerald-700'}`}>{formatINR(r.variancePaise)}</td>
                    <td className="p-3"><Badge tone={tone(r.matchStatus)}>{st(r.matchStatus)}</Badge></td>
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
  // 5. CONSOLIDATED CREDIT TRANSACTIONS, ADJUSTMENTS, REPORTS & SETTINGS
  // =========================================================================
  if (tab === 'cred-transactions') {
    const items: any[] = txnsQ.data?.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-transactions', 'Credit Transactions Ledger')}</h1>
          <Button size="sm" variant="outline" onClick={() => downloadFile(`/admin/credit-management/transactions?creditSystem=${systemFilter}&export=csv`, 'credit-transactions.csv')}>
            <Download className="w-3.5 h-3.5 mr-1" /> CSV
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <select value={systemFilter} onChange={(e) => setSystemFilter(e.target.value)} className="px-3 py-1.5 text-xs border rounded-lg bg-white">
            <option value="all">{c('allSystems', 'All Credit Systems (Tagged)')}</option>
            <option value="customer_retailer">{c('sysATitle', 'Customer–Retailer Credit')}</option>
            <option value="retailer_wholesaler">{c('sysBTitle', 'Retailer–Wholesaler Credit')}</option>
            <option value="third_party_lender">{c('sysCTitle', 'Third-Party Lender Credit')}</option>
          </select>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">System</th>
                <th className="p-3">Ref</th>
                <th className="p-3">Type</th>
                <th className="p-3">Party</th>
                <th className="p-3">Counterparty</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Payment Ref</th>
                <th className="p-3">Date</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{c('emptyTxns', 'No credit transactions found.')}</td></tr>
              ) : (
                items.map((tx) => (
                  <tr key={tx._id}>
                    <td className="p-3"><Badge tone={tx.creditSystem === 'customer_retailer' ? 'blue' : tx.creditSystem === 'retailer_wholesaler' ? 'green' : 'amber'}>{st(tx.creditSystem)}</Badge></td>
                    <td className="p-3 font-semibold">{tx.transactionRef}</td>
                    <td className="p-3 uppercase">{tx.type}</td>
                    <td className="p-3">{tx.party}</td>
                    <td className="p-3">{tx.counterparty}</td>
                    <td className="p-3 text-right font-bold">{formatINR(tx.amountPaise)}</td>
                    <td className="p-3 text-slate-500">{tx.paymentReference}</td>
                    <td className="p-3 text-slate-500">{formatDateIST(tx.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'cred-adjustments') {
    const items: any[] = adjQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-adjustments', 'Credit Adjustments (Maker-Checker)')}</h1>
          <Button size="sm" onClick={() => setAdjModal(true)}><Plus className="w-3.5 h-3.5 mr-1" /> {c('newAdjBtn', 'New Adjustment')}</Button>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Ref</th>
                <th className="p-3">System</th>
                <th className="p-3">Type</th>
                <th className="p-3 text-right">Amount</th>
                <th className="p-3">Reason</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{c('emptyAdj', 'No credit adjustments staged.')}</td></tr>
              ) : (
                items.map((a) => (
                  <tr key={a._id}>
                    <td className="p-3 font-semibold">{a.adjustmentRef}</td>
                    <td className="p-3"><Badge tone="slate">{st(a.creditSystem)}</Badge></td>
                    <td className="p-3 uppercase">{a.adjustmentType.replace(/_/g, ' ')}</td>
                    <td className="p-3 text-right font-bold">{formatINR(a.amountPaise)}</td>
                    <td className="p-3">{a.reason}</td>
                    <td className="p-3"><Badge tone={tone(a.approvalStatus)}>{st(a.approvalStatus)}</Badge></td>
                    <td className="p-3 text-right space-x-1">
                      {a.approvalStatus === 'pending_approval' && (
                        <>
                          <Button size="sm" variant="outline" disabled={busy} onClick={() => handleApproveAdjustment(a._id, 'approved')}>{c('approveBtn', 'Approve')}</Button>
                          <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleApproveAdjustment(a._id, 'rejected')}>{c('rejectBtn', 'Reject')}</Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {adjModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{c('newAdjBtn', 'Create Credit Adjustment')}</h3>
                <button onClick={() => setAdjModal(false)}><X className="w-4 h-4" /></button>
              </div>
              <select value={adjSystem} onChange={(e) => setAdjSystem(e.target.value as any)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="customer_retailer">{c('sysATitle', 'Customer–Retailer Credit')}</option>
                <option value="retailer_wholesaler">{c('sysBTitle', 'Retailer–Wholesaler Credit')}</option>
                <option value="third_party_lender">{c('sysCTitle', 'Third-Party Lender Credit')}</option>
              </select>
              <input value={adjAccountId} onChange={(e) => setAdjAccountId(e.target.value)} placeholder="Credit Account / Loan ID *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <select value={adjType} onChange={(e) => setAdjType(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="credit_waiver">Credit Waiver</option>
                <option value="debit_charge">Debit Charge</option>
                <option value="write_off">Write Off</option>
                <option value="dispute_hold">Dispute Hold</option>
                <option value="repayment_correction">Repayment Correction</option>
              </select>
              <input type="number" value={adjRupees} onChange={(e) => setAdjRupees(e.target.value)} placeholder="Amount (₹) *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <textarea rows={2} value={adjReason} onChange={(e) => setAdjReason(e.target.value)} placeholder="Audit Reason *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setAdjModal(false)}>{c('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !adjAccountId.trim() || !adjRupees || adjReason.trim().length < 4} onClick={handleCreateAdjustment}>{c('confirm', 'Submit')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'cred-reports') {
    const items: any[] = reportsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-reports', 'Multi-System Credit Ledger Report')}</h1>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/credit-management/reports?export=csv', 'credit-reports.csv')}><Download className="w-3.5 h-3.5 mr-1" /> CSV</Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/credit-management/reports?export=xls', 'credit-reports.xls')}><FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Independent Credit Ledger</th>
                <th className="p-3 text-right">Accounts / Facilities</th>
                <th className="p-3 text-right">Approved Limits</th>
                <th className="p-3 text-right">Outstanding</th>
                <th className="p-3 text-right">Available</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((r) => (
                <tr key={r.system}>
                  <td className="p-3 font-bold text-slate-900">{r.label}</td>
                  <td className="p-3 text-right">{r.accounts}</td>
                  <td className="p-3 text-right font-semibold">{formatINR(r.totalLimitPaise)}</td>
                  <td className="p-3 text-right font-bold text-amber-700">{formatINR(r.totalOutstandingPaise)}</td>
                  <td className="p-3 text-right font-bold text-emerald-700">{formatINR(r.totalAvailablePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'cred-settings') {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{c('tabs.cred-settings', 'Credit Settings')}</h1>
        {!currentSettings ? (
          <Card className="p-6 text-xs text-slate-500">{c('loading', 'Loading settings...')}</Card>
        ) : (
          <Card className="p-5 space-y-4 max-w-2xl text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="font-semibold text-slate-700">{c('settings.nearLimitPct', 'Near-Limit Alert Threshold (%)')}</label>
                <input type="number" value={currentSettings.nearLimitThresholdPct ?? 80} onChange={(e) => setSettingsDraft({ ...currentSettings, nearLimitThresholdPct: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div>
                <label className="font-semibold text-slate-700">{c('settings.graceDays', 'Overdue Grace Period (Days)')}</label>
                <input type="number" value={currentSettings.overdueGraceDays ?? 0} onChange={(e) => setSettingsDraft({ ...currentSettings, overdueGraceDays: e.target.value })} className="w-full mt-1 px-3 py-2 border rounded-lg text-sm" />
              </div>
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.requireWholesalerApprovalForB2bCredit)} onChange={(e) => setSettingsDraft({ ...currentSettings, requireWholesalerApprovalForB2bCredit: e.target.checked })} /> {c('settings.wsApproval', 'Require Wholesaler approval before finalizing B2B credit requests')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.requireMakerCheckerForAdjustments)} onChange={(e) => setSettingsDraft({ ...currentSettings, requireMakerCheckerForAdjustments: e.target.checked })} /> {c('settings.makerCheckerAdj', 'Require Maker-Checker approval for credit adjustments')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.allowSharedCustomerCreditAcrossRetailers)} onChange={(e) => setSettingsDraft({ ...currentSettings, allowSharedCustomerCreditAcrossRetailers: e.target.checked })} /> {c('settings.sharedCustomer', 'Allow shared Customer Khata across retailers (keep disabled for store isolation)')}</label>
            <Button size="sm" disabled={busy} onClick={handleSaveSettings}>{c('saveSettingsBtn', 'Save Credit Settings')}</Button>
          </Card>
        )}
      </div>
    );
  }

  return null;
}
