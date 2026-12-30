import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  BarChart3,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  Landmark,
  Package,
  Percent,
  Plus,
  RefreshCcw,
  Search,
  ShoppingBag,
  Store,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

export const RETAILER_SIDEBAR_TABS = new Set([
  'ret-onboarding',
  'ret-all',
  'ret-pending',
  'ret-approved',
  'ret-rejected',
  'ret-active',
  'ret-inactive',
  'ret-blocked',
  'ret-documents',
  'ret-products',
  'ret-inventory',
  'ret-orders',
  'ret-payouts',
  'ret-commission',
  'ret-credit',
  'ret-reports',
]);

const CHART_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'active':
    case 'approved':
    case 'verified':
    case 'delivered':
    case 'settled':
    case 'reconciled':
    case 'signed':
      return 'green';
    case 'blocked':
    case 'suspended':
    case 'rejected':
    case 'failed':
    case 'cancelled':
      return 'red';
    case 'pending':
    case 'pending_approval':
    case 'draft':
    case 'submitted':
    case 'under_review':
    case 'additional_docs_required':
    case 'additional_info_required':
    case 'on_hold':
      return 'amber';
    case 'processing':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminRetailerManagement({ tab, onNotify }: { tab: string; onNotify: (msg: string) => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);

  const normalizedTab = tab === 'shops' ? 'ret-all' : tab;
  const isDirectoryTab = [
    'ret-onboarding',
    'ret-all',
    'ret-pending',
    'ret-approved',
    'ret-rejected',
    'ret-active',
    'ret-inactive',
    'ret-blocked',
  ].includes(normalizedTab);

  // Filters & view state
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [period, setPeriod] = useState('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [subFilter, setSubFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [view3D, setView3D] = useState(true);
  const [creditViewTab, setCreditViewTab] = useState<'khata' | 'supplier' | 'lender'>('khata');

  // Action Modals
  const [busy, setBusy] = useState(false);
  const [approveModal, setApproveModal] = useState<{ shopId: string; name: string } | null>(null);
  const [approveDecision, setApproveDecision] = useState<'approved' | 'rejected' | 'under_review' | 'additional_docs_required'>('approved');
  const [approveReason, setApproveReason] = useState('');
  const [approveNotes, setApproveNotes] = useState('');

  const [statusModal, setStatusModal] = useState<{ shopId: string; name: string; status: 'active' | 'inactive' | 'blocked' | 'suspended' } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  const [docModal, setDocModal] = useState<{ shopId: string; docId: string; name: string } | null>(null);
  const [docStatus, setDocStatus] = useState<'verified' | 'rejected' | 'additional_info_required'>('verified');
  const [docReason, setDocReason] = useState('');

  const [stockModal, setStockModal] = useState<{ inventoryId: string; name: string } | null>(null);
  const [stockDelta, setStockDelta] = useState('0');
  const [stockReason, setStockReason] = useState('');

  const [payoutModal, setPayoutModal] = useState<{ settlementId: string; ref: string; action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' } | null>(null);
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutUtr, setPayoutUtr] = useState('');

  const [commModal, setCommModal] = useState(false);
  const [commForm, setCommForm] = useState({ code: '', name: '', feeMode: 'percentage' as 'percentage' | 'fixed', ratePct: '3.5', fixedRs: '10', minRs: '0' });

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'retailers.view_sensitive' && perms.has('shops.manage'));
    return {
      approve: has('retailers.approve'),
      status: has('retailers.manage_status'),
      docs: has('retailers.verify_documents'),
      products: has('retailers.manage_products'),
      payouts: isSuper || perms.has('settlements.manage'),
      commission: has('retailers.manage_commission'),
      exportCsv: has('retailers.export'),
    };
  }, [user]);

  const directoryStatus = useMemo(() => {
    const map: Record<string, string> = {
      'ret-onboarding': 'onboarding',
      'ret-all': 'all',
      'ret-pending': 'pending',
      'ret-approved': 'approved',
      'ret-rejected': 'rejected',
      'ret-active': 'active',
      'ret-inactive': 'inactive',
      'ret-blocked': 'blocked',
    };
    return map[normalizedTab] || 'all';
  }, [normalizedTab]);

  // Queries
  const listQ = useQuery({
    queryKey: ['admin-retailers-list', normalizedTab, search, city, pincode, period, from, to, sortDir, page],
    queryFn: async () =>
      (
        await api.get(normalizedTab === 'ret-onboarding' ? '/admin/retailers/onboarding' : '/admin/retailers', {
          params: {
            status: directoryStatus,
            search: search || undefined,
            city: city || undefined,
            pincode: pincode || undefined,
            period,
            from: from || undefined,
            to: to || undefined,
            sortDir,
            page,
            limit: 15,
          },
        })
      ).data.data,
    enabled: isDirectoryTab,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const docsQ = useQuery({
    queryKey: ['admin-retailers-docs', search, subFilter],
    queryFn: async () => (await api.get('/admin/retailers/documents', { params: { search: search || undefined, status: subFilter !== 'all' ? subFilter : undefined } })).data.data,
    enabled: normalizedTab === 'ret-documents',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const productsQ = useQuery({
    queryKey: ['admin-retailers-products', search, subFilter, page],
    queryFn: async () => (await api.get('/admin/retailers/products', { params: { search: search || undefined, status: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ret-products',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const inventoryQ = useQuery({
    queryKey: ['admin-retailers-inventory', search, subFilter, page],
    queryFn: async () => (await api.get('/admin/retailers/inventory', { params: { search: search || undefined, stockFilter: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ret-inventory',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const inventoryOversightQ = useQuery({
    queryKey: ['admin-retailers-inventory-oversight'],
    queryFn: async () => (await api.get('/admin/retailers/inventory/oversight')).data.data,
    enabled: normalizedTab === 'ret-inventory',
    refetchOnWindowFocus: false,
  });

  const ordersQ = useQuery({
    queryKey: ['admin-retailers-orders', search, pincode, subFilter, period, from, to, page],
    queryFn: async () => (await api.get('/admin/retailers/orders', { params: { search: search || undefined, pincode: pincode || undefined, status: subFilter !== 'all' ? subFilter : undefined, period, from: from || undefined, to: to || undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ret-orders',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const payoutsQ = useQuery({
    queryKey: ['admin-retailers-payouts', subFilter, page],
    queryFn: async () => (await api.get('/admin/retailers/payouts', { params: { status: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ret-payouts',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const commissionsQ = useQuery({
    queryKey: ['admin-retailers-commissions'],
    queryFn: async () => (await api.get('/admin/retailers/commissions')).data.data,
    enabled: normalizedTab === 'ret-commission',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const creditsQ = useQuery({
    queryKey: ['admin-retailers-credits', search],
    queryFn: async () => (await api.get('/admin/retailers/credits', { params: { search: search || undefined } })).data.data,
    enabled: normalizedTab === 'ret-credit',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-retailer-analytics', period, from, to, city, pincode],
    queryFn: async () => (await api.get('/admin/retailers/analytics', { params: { period, from: from || undefined, to: to || undefined, city: city || undefined, pincode: pincode || undefined } })).data.data,
    enabled: normalizedTab === 'ret-reports',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-docs'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-products'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-inventory'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-orders'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-payouts'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-commissions'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-credits'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailer-analytics'] });
  };

  const openRetailerDetail = (id: string) => {
    navigate(`/admin/retailers/${id}?from=${encodeURIComponent(normalizedTab)}`);
  };

  const handleExportCsv = async () => {
    try {
      const resp = await api.get('/admin/retailers/export', {
        params: { status: directoryStatus, search: search || undefined, city: city || undefined, pincode: pincode || undefined },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-${normalizedTab}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isHindi ? 'CSV फ़ाइल डाउनलोड हो गई' : 'Retailers CSV exported');
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const submitApprove = async () => {
    if (!approveModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${approveModal.shopId}/approve`, {
        decision: approveDecision,
        reason: approveReason.trim() || undefined,
        internalNotes: approveNotes.trim() || undefined,
      });
      onNotify(isHindi ? `आवेदन ${approveDecision} किया गया` : `Application ${approveDecision}`);
      setApproveModal(null);
      setApproveReason('');
      setApproveNotes('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async () => {
    if (!statusModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${statusModal.shopId}/status`, {
        accountStatus: statusModal.status,
        reason: statusReason.trim() || undefined,
      });
      onNotify(isHindi ? 'दुकान स्थिति अपडेट हुई' : `Retailer status updated to ${statusModal.status}`);
      setStatusModal(null);
      setStatusReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDocReview = async () => {
    if (!docModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${docModal.shopId}/documents/${docModal.docId}`, {
        status: docStatus,
        reason: docReason.trim() || undefined,
      });
      onNotify(isHindi ? 'दस्तावेज़ समीक्षा अपडेट हुई' : `Document marked ${docStatus}`);
      setDocModal(null);
      setDocReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const moderateProduct = async (productId: string, moderationStatus: 'approved' | 'suspended') => {
    setBusy(true);
    try {
      await api.patch(`/admin/retailers/products/${productId}/moderation`, {
        moderationStatus,
        reason: moderationStatus === 'suspended' ? 'Admin policy review' : undefined,
      });
      onNotify(isHindi ? `उत्पाद ${moderationStatus} किया गया` : `Product ${moderationStatus}`);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitStockAdjust = async () => {
    if (!stockModal) return;
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      onNotify('Enter a non-zero integer delta');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/admin/retailers/inventory/${stockModal.inventoryId}/adjust`, {
        deltaQty: delta,
        reason: stockReason.trim(),
      });
      onNotify(isHindi ? 'स्टॉक समायोजित किया गया' : 'Stock adjusted with audit ledger');
      setStockModal(null);
      setStockReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitPayoutAction = async () => {
    if (!payoutModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/payouts/${payoutModal.settlementId}/action`, {
        action: payoutModal.action,
        reason: payoutReason.trim() || undefined,
        utrNumber: payoutUtr.trim() || undefined,
      });
      onNotify(isHindi ? 'पेआउट कार्रवाई पूर्ण हुई' : `Payout ${payoutModal.action} processed`);
      setPayoutModal(null);
      setPayoutReason('');
      setPayoutUtr('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCommissionRule = async () => {
    setBusy(true);
    try {
      await api.post('/admin/retailers/commissions/rules', {
        code: commForm.code,
        name: commForm.name,
        feeMode: commForm.feeMode,
        rateBps: commForm.feeMode === 'percentage' ? Math.round(Number(commForm.ratePct || 0) * 100) : 0,
        fixedPaise: commForm.feeMode === 'fixed' ? toPaiseInput(Number(commForm.fixedRs || 0)) : 0,
        minFeePaise: toPaiseInput(Number(commForm.minRs || 0)),
      });
      onNotify(isHindi ? 'कमीशन नियम बनाया गया' : 'Commission rule saved');
      setCommModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Store className="w-5 h-5 text-blue-600" />
            {t(`admin:modules.${normalizedTab}`, { defaultValue: t('admin:retailerMgmt.title') })}
          </h2>
          <p className="text-xs text-slate-500">{t('admin:retailerMgmt.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can.exportCsv && (isDirectoryTab || normalizedTab === 'ret-reports') && (
            <Button size="sm" variant="outline" onClick={handleExportCsv}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:retailerMgmt.exportCsv')}
            </Button>
          )}
          {normalizedTab === 'ret-commission' && can.commission && (
            <Button size="sm" onClick={() => setCommModal(true)}>
              <Plus className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:retailerMgmt.actions.newCommissionRule')}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={refreshAll}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1.5" />
            {t('admin:retailerMgmt.actions.refresh')}
          </Button>
        </div>
      </Card>

      {/* Filter Bar */}
      {normalizedTab !== 'ret-commission' && (
        <Card className="p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
              placeholder={t('admin:retailerMgmt.searchPlaceholder')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>
          {(isDirectoryTab || normalizedTab === 'ret-reports') && (
            <>
              <input className="w-32 px-2.5 py-2 rounded-xl border border-slate-200" placeholder={t('admin:retailerMgmt.allCities')} value={city} onChange={(e) => setCity(e.target.value)} />
              <input className="w-32 px-2.5 py-2 rounded-xl border border-slate-200" placeholder={t('admin:retailerMgmt.pincodeFilter')} maxLength={6} value={pincode} onChange={(e) => setPincode(e.target.value)} />
              <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={from} onChange={(e) => setFrom(e.target.value)} />
              <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={to} onChange={(e) => setTo(e.target.value)} />
              <button onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))} className="px-2.5 py-2 rounded-xl border border-slate-200 font-bold">
                {sortDir === 'desc' ? 'Newest' : 'Oldest'}
              </button>
            </>
          )}
          {!isDirectoryTab && normalizedTab !== 'ret-credit' && normalizedTab !== 'ret-reports' && (
            <select className="px-2.5 py-2 rounded-xl border border-slate-200 font-semibold" value={subFilter} onChange={(e) => setSubFilter(e.target.value)}>
              <option value="all">{t('admin:retailerMgmt.allStatuses')}</option>
              {normalizedTab === 'ret-documents' && ['submitted', 'under_review', 'verified', 'rejected', 'additional_info_required'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ret-products' && ['approved', 'pending', 'flagged'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ret-inventory' && (
                <>
                  <option value="low_stock">Low Stock</option>
                  <option value="out_of_stock">Out of Stock</option>
                </>
              )}
              {normalizedTab === 'ret-orders' && ['pending', 'confirmed', 'packed', 'out_for_delivery', 'delivered', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ret-payouts' && ['pending', 'processing', 'on_hold', 'settled', 'failed'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
        </Card>
      )}

      {/* DIRECTORY & ONBOARDING VIEWS (1-8) */}
      {isDirectoryTab && (
        <Card className="p-4">
          {listQ.isLoading ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:retailerMgmt.loading')}</p>
          ) : !(listQ.data?.items?.length) ? (
            <div className="py-10 text-center space-y-1">
              <p className="text-sm font-bold text-slate-700">{t('admin:retailerMgmt.emptyTitle')}</p>
              <p className="text-xs text-slate-500">{t('admin:retailerMgmt.emptyDesc')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.retailerId')}</th>
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.shopBusiness')}</th>
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.owner')}</th>
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.location')}</th>
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.approval')}</th>
                    <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.accountStatus')}</th>
                    {normalizedTab === 'ret-onboarding' ? (
                      <>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.docs')}</th>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.reviewer')}</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.products')}</th>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.orders')}</th>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.sales')}</th>
                        <th className="py-2 pr-3">{t('admin:retailerMgmt.columns.creditDue')}</th>
                      </>
                    )}
                    <th className="py-2 text-right">{t('admin:retailerMgmt.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.data.items.map((r: {
                    _id: string;
                    retailerCode: string;
                    name: string;
                    businessName: string;
                    ownerName: string;
                    mobile: string;
                    city: string;
                    pincode: string;
                    approvalStatus: string;
                    accountStatus: string;
                    documentsCount: number;
                    assignedReviewerName?: string;
                    totalProducts: number;
                    totalOrders: number;
                    totalSalesPaise: number;
                    outstandingCreditPaise: number;
                  }) => (
                    <tr key={r._id} className="border-b border-slate-100 hover:bg-blue-50/30">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-700">{r.retailerCode}</td>
                      <td className="py-2.5 pr-3">
                        <button onClick={() => openRetailerDetail(r._id)} className="font-extrabold text-blue-700 hover:underline text-left">
                          {r.name}
                        </button>
                        <p className="text-[11px] text-slate-500">{r.businessName}</p>
                      </td>
                      <td className="py-2.5 pr-3">
                        <p className="font-semibold">{r.ownerName}</p>
                        <p className="font-mono text-[11px] text-slate-500">{r.mobile}</p>
                      </td>
                      <td className="py-2.5 pr-3">{r.city} ({r.pincode})</td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={statusTone(r.approvalStatus)}>{t(`admin:retailerMgmt.statuses.${r.approvalStatus}`, { defaultValue: r.approvalStatus })}</Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={statusTone(r.accountStatus)}>{t(`admin:retailerMgmt.statuses.${r.accountStatus}`, { defaultValue: r.accountStatus })}</Badge>
                      </td>
                      {normalizedTab === 'ret-onboarding' ? (
                        <>
                          <td className="py-2.5 pr-3 font-bold">{r.documentsCount}</td>
                          <td className="py-2.5 pr-3">{r.assignedReviewerName || 'Unassigned'}</td>
                        </>
                      ) : (
                        <>
                          <td className="py-2.5 pr-3 font-bold">{r.totalProducts}</td>
                          <td className="py-2.5 pr-3 font-bold">{r.totalOrders}</td>
                          <td className="py-2.5 pr-3 font-bold text-blue-700">{formatINR(r.totalSalesPaise)}</td>
                          <td className="py-2.5 pr-3 font-bold text-amber-700">{formatINR(r.outstandingCreditPaise)}</td>
                        </>
                      )}
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        <Button size="sm" variant="outline" onClick={() => openRetailerDetail(r._id)}>
                          <Eye className="w-3.5 h-3.5 mr-1" />
                          {t('admin:retailerMgmt.actions.viewDetails')}
                        </Button>
                        {can.approve && (normalizedTab === 'ret-onboarding' || r.approvalStatus !== 'approved') && (
                          <Button size="sm" onClick={() => setApproveModal({ shopId: r._id, name: r.name })}>
                            <UserCheck className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {can.status && r.accountStatus !== 'blocked' && (
                          <Button size="sm" variant="danger" onClick={() => setStatusModal({ shopId: r._id, name: r.name, status: 'blocked' })}>
                            <Ban className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* 9. DOCUMENTS */}
      {normalizedTab === 'ret-documents' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Retailer</th>
                  <th className="py-2 pr-3">Document Type</th>
                  <th className="py-2 pr-3">File Name</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Uploaded</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(docsQ.data?.items || []).map((d: { _id?: string; docId?: string; shopId: string; shopName: string; docType: string; name: string; status: string; uploadedAt: string; signedUrl?: string }, idx: number) => (
                  <tr key={d.docId || d._id || idx} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3"><button onClick={() => openRetailerDetail(d.shopId)} className="font-bold text-blue-700 hover:underline">{d.shopName}</button></td>
                    <td className="py-2.5 pr-3 uppercase font-semibold"><FileCheck2 className="w-3.5 h-3.5 inline mr-1 text-blue-600" />{d.docType}</td>
                    <td className="py-2.5 pr-3">{d.name}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(d.status)}>{d.status}</Badge></td>
                    <td className="py-2.5 pr-3 text-slate-500">{formatDateIST(d.uploadedAt)}</td>
                    <td className="py-2.5 text-right space-x-1">
                      {d.signedUrl && <a href={d.signedUrl} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg border border-slate-200 text-blue-700 font-bold">Preview</a>}
                      {can.docs && (
                        <Button size="sm" onClick={() => setDocModal({ shopId: d.shopId, docId: d.docId || d._id || d.docType, name: d.name })}>
                          <ClipboardCheck className="w-3.5 h-3.5 mr-1" /> Review
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 10. RETAILER PRODUCTS */}
      {normalizedTab === 'ret-products' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Product / SKU</th>
                  <th className="py-2 pr-3">Retailer</th>
                  <th className="py-2 pr-3">Price / MRP</th>
                  <th className="py-2 pr-3">Stock</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(productsQ.data?.items || []).map((p: { _id: string; name: string; sku: string; sellerId: string; retailerName: string; sellingPricePaise: number; mrpPaise: number; availableStock: number; moderationStatus: string; isActive: boolean }) => (
                  <tr key={p._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold"><Package className="w-3.5 h-3.5 inline mr-1 text-blue-600" />{p.name} <span className="font-mono text-[10px] text-slate-400">{p.sku}</span></td>
                    <td className="py-2.5 pr-3"><button onClick={() => openRetailerDetail(p.sellerId)} className="text-blue-700 hover:underline font-semibold">{p.retailerName}</button></td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(p.sellingPricePaise)} / {formatINR(p.mrpPaise)}</td>
                    <td className="py-2.5 pr-3 font-bold">{p.availableStock}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(p.isActive ? p.moderationStatus : 'suspended')}>{p.isActive ? p.moderationStatus : 'suspended'}</Badge></td>
                    <td className="py-2.5 text-right space-x-1">
                      {can.products && p.isActive && <Button size="sm" variant="danger" disabled={busy} onClick={() => moderateProduct(p._id, 'suspended')}>Suspend</Button>}
                      {can.products && !p.isActive && <Button size="sm" disabled={busy} onClick={() => moderateProduct(p._id, 'approved')}>Approve</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 11. INVENTORY & GLOBAL OVERSIGHT */}
      {normalizedTab === 'ret-inventory' && (
        <div className="space-y-4">
          {inventoryOversightQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-6 gap-2.5 text-xs">
              <Card className="p-3"><span className="text-slate-500">Tracked Retailers</span><div className="text-lg font-black">{inventoryOversightQ.data.summary.totalRetailersTracked}</div></Card>
              <Card className="p-3"><span className="text-slate-500">Total SKUs</span><div className="text-lg font-black text-blue-700">{inventoryOversightQ.data.summary.totalSkus}</div></Card>
              <Card className="p-3"><span className="text-slate-500">Low / Out Stock</span><div className="text-lg font-black text-amber-700">{inventoryOversightQ.data.summary.lowStockCount}</div></Card>
              <Card className="p-3"><span className="text-slate-500">Expiry Alerts</span><div className="text-lg font-black text-rose-700">{inventoryOversightQ.data.summary.expiryAlertsCount}</div></Card>
              <Card className="p-3"><span className="text-slate-500">Pending Adj. Approvals</span><div className="text-lg font-black text-indigo-700">{inventoryOversightQ.data.summary.pendingAdjustmentsCount}</div></Card>
              <Card className="p-3"><span className="text-slate-500">Active Transfers</span><div className="text-lg font-black text-emerald-700">{inventoryOversightQ.data.summary.activeTransfersCount}</div></Card>
            </div>
          )}

          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-black text-slate-900">Retailer Stock Directory</h4>
              <div className="flex gap-2">
                {can.products && inventoryOversightQ.data?.policy && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      const days = window.prompt('Global Expiry Warning Window (days):', String(inventoryOversightQ.data.policy.defaultExpiryWarningDays ?? 30));
                      const thr = window.prompt('Adjustment Approval Threshold (units):', String(inventoryOversightQ.data.policy.retailerAdjustmentApprovalThresholdUnits ?? 200));
                      if (!days || !thr) return;
                      await api.put('/admin/retailers/inventory/policies', {
                        defaultExpiryWarningDays: Number(days),
                        retailerAdjustmentApprovalThresholdUnits: Number(thr),
                      });
                      await inventoryOversightQ.refetch();
                    }}
                  >
                    Configure Global Policy
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    const resp = await api.get('/admin/retailers/inventory/oversight?export=csv', { responseType: 'blob' });
                    const url = window.URL.createObjectURL(new Blob([resp.data], { type: 'text/csv;charset=utf-8;' }));
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = 'admin-retailer-inventory.csv';
                    a.click();
                    window.URL.revokeObjectURL(url);
                  }}
                >
                  Export CSV
                </Button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Product / SKU</th>
                    <th className="py-2 pr-3">Retailer</th>
                    <th className="py-2 pr-3">Available</th>
                    <th className="py-2 pr-3">Reserved</th>
                    <th className="py-2 pr-3">Alert</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(inventoryQ.data?.items || []).map((i: { _id: string; sellerId: string; retailerName: string; productName: string; sku: string; availableStock: number; reservedStock: number; isOutOfStock: boolean; isLowStock: boolean }) => (
                    <tr key={i._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-bold"><Boxes className="w-3.5 h-3.5 inline mr-1 text-blue-600" />{i.productName} <span className="font-mono text-[10px] text-slate-400">{i.sku}</span></td>
                      <td className="py-2.5 pr-3"><button onClick={() => openRetailerDetail(i.sellerId)} className="text-blue-700 hover:underline font-semibold">{i.retailerName}</button></td>
                      <td className="py-2.5 pr-3 font-black">{i.availableStock}</td>
                      <td className="py-2.5 pr-3">{i.reservedStock}</td>
                      <td className="py-2.5 pr-3">{i.isOutOfStock ? <Badge tone="red">OUT OF STOCK</Badge> : i.isLowStock ? <Badge tone="amber">LOW STOCK</Badge> : <Badge tone="green">HEALTHY</Badge>}</td>
                      <td className="py-2.5 text-right">
                        {can.products && <Button size="sm" variant="outline" onClick={() => setStockModal({ inventoryId: i._id, name: i.productName })}>Adjust</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {(inventoryOversightQ.data?.pendingAdjustments?.length || 0) > 0 && (
            <Card className="p-4 space-y-2 text-xs">
              <h4 className="font-black text-slate-900">Pending High-Value Retailer Stock Adjustments</h4>
              {inventoryOversightQ.data.pendingAdjustments.map((adj: { adjustmentId: string; retailerName: string; productId?: { name?: string }; differenceQty: number; reason: string }) => (
                <div key={adj.adjustmentId} className="p-2.5 rounded-xl border flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <strong>{adj.retailerName}</strong> • {adj.productId?.name || 'Product'} ({adj.differenceQty > 0 ? `+${adj.differenceQty}` : adj.differenceQty}) — {adj.reason}
                  </div>
                  {can.products && (
                    <div className="flex gap-1.5">
                      <Button size="sm" onClick={async () => { await api.post(`/admin/retailers/inventory/adjustments/${adj.adjustmentId}/review`, { decision: 'approve' }); await inventoryQ.refetch(); await inventoryOversightQ.refetch(); }}>Approve</Button>
                      <Button size="sm" variant="danger" onClick={async () => { await api.post(`/admin/retailers/inventory/adjustments/${adj.adjustmentId}/review`, { decision: 'reject', rejectionReason: 'Rejected by Admin' }); await inventoryOversightQ.refetch(); }}>Reject</Button>
                    </div>
                  )}
                </div>
              ))}
            </Card>
          )}

          {(inventoryOversightQ.data?.expiryAlerts?.length || 0) > 0 && (
            <Card className="p-4 space-y-2 text-xs">
              <h4 className="font-black text-rose-800">Retailer Expiry Alerts ({inventoryOversightQ.data.expiryAlerts.length})</h4>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {inventoryOversightQ.data.expiryAlerts.slice(0, 12).map((b: { batchId: string; batchNo: string; retailerName: string; productId?: { name?: string }; daysRemaining: number | null; remainingQty: number }) => (
                  <div key={b.batchId} className="p-2.5 rounded-xl border border-rose-200 bg-rose-50/40">
                    <div className="font-bold">{b.productId?.name || 'Product'} ({b.batchNo})</div>
                    <div className="text-[11px] text-slate-600">{b.retailerName} • Qty: {b.remainingQty} • {b.daysRemaining !== null ? `${b.daysRemaining}d` : ''}</div>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 12. CUSTOMER ORDERS */}
      {normalizedTab === 'ret-orders' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Order #</th>
                  <th className="py-2 pr-3">Retailer</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Payment / Status</th>
                  <th className="py-2 text-right">View</th>
                </tr>
              </thead>
              <tbody>
                {(ordersQ.data?.items || []).map((o: { _id: string; orderNumber: string; sellerId: string; retailerName: string; customerName: string; totalPaise: number; paymentMode: string; paymentStatus: string; status: string }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono font-bold text-blue-700">{o.orderNumber}</td>
                    <td className="py-2.5 pr-3"><button onClick={() => openRetailerDetail(o.sellerId)} className="font-semibold text-blue-700 hover:underline">{o.retailerName}</button></td>
                    <td className="py-2.5 pr-3">{o.customerName}</td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(o.status)}>{o.status}</Badge> <span className="text-[10px] uppercase ml-1">{o.paymentMode}</span></td>
                    <td className="py-2.5 text-right">
                      <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${o._id}?from=ret-orders`)}>
                        <ShoppingBag className="w-3.5 h-3.5 mr-1" /> Order
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 13. PAYOUTS */}
      {normalizedTab === 'ret-payouts' && (
        <div className="space-y-4">
          {payoutsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
              <Card className="p-3"><p className="text-[11px] text-slate-500">Total Paid</p><p className="text-lg font-black text-emerald-700">{formatINR(payoutsQ.data.summary.totalPaidPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Pending Payout</p><p className="text-lg font-black text-amber-700">{formatINR(payoutsQ.data.summary.pendingPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Processing</p><p className="text-lg font-black text-blue-700">{formatINR(payoutsQ.data.summary.processingPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Failed</p><p className="text-lg font-black text-rose-700">{formatINR(payoutsQ.data.summary.failedPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Commission</p><p className="text-lg font-black text-indigo-700">{formatINR(payoutsQ.data.summary.platformCommissionPaise || 0)}</p></Card>
            </div>
          )}
          <Card className="p-4">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Payout Ref</th>
                    <th className="py-2 pr-3">Retailer</th>
                    <th className="py-2 pr-3">Bank (Masked)</th>
                    <th className="py-2 pr-3">Gross / Commission</th>
                    <th className="py-2 pr-3">Net Payable</th>
                    <th className="py-2 pr-3">Status</th>
                    <th className="py-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {(payoutsQ.data?.items || []).map((s: { _id: string; settlementRef: string; sellerId: string; retailerName: string; bankAccountMasked: string; grossPaise: number; platformFeePaise: number; netPayablePaise: number; status: string }) => (
                    <tr key={s._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><Wallet className="w-3.5 h-3.5 inline mr-1 text-emerald-600" />{s.settlementRef}</td>
                      <td className="py-2.5 pr-3"><button onClick={() => openRetailerDetail(s.sellerId)} className="text-blue-700 hover:underline font-semibold">{s.retailerName}</button></td>
                      <td className="py-2.5 pr-3 font-mono">{s.bankAccountMasked}</td>
                      <td className="py-2.5 pr-3">{formatINR(s.grossPaise)} / {formatINR(s.platformFeePaise)}</td>
                      <td className="py-2.5 pr-3 font-black text-emerald-700">{formatINR(s.netPayablePaise)}</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                      <td className="py-2.5 text-right space-x-1">
                        {can.payouts && (s.status === 'pending' || s.status === 'processing') && (
                          <>
                            <Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'hold' })}>Hold</Button>
                            <Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'mark_settled' })}>Settle</Button>
                          </>
                        )}
                        {can.payouts && s.status === 'on_hold' && (
                          <Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'release_hold' })}>Release</Button>
                        )}
                        {can.payouts && s.status === 'failed' && (
                          <Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'retry' })}>Retry</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 14. COMMISSION */}
      {normalizedTab === 'ret-commission' && (
        <div className="space-y-4">
          <Card className="p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2"><Percent className="w-4 h-4 text-indigo-600" /> Configurable Commission Rules</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Name</th>
                    <th className="py-2 pr-3">Scope</th>
                    <th className="py-2 pr-3">Rate / Fixed</th>
                    <th className="py-2 pr-3">Effective From</th>
                    <th className="py-2">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(commissionsQ.data?.rules || []).map((r: { _id: string; code: string; version: number; name: string; retailerName: string; feeMode: string; rateBps: number; fixedPaise: number; effectiveFrom: string; isActive: boolean }) => (
                    <tr key={r._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono font-bold">{r.code} v{r.version}</td>
                      <td className="py-2 pr-3 font-semibold">{r.name}</td>
                      <td className="py-2 pr-3">{r.retailerName}</td>
                      <td className="py-2 pr-3 font-bold text-indigo-700">{r.feeMode === 'percentage' ? `${(r.rateBps / 100).toFixed(2)}%` : formatINR(r.fixedPaise)}</td>
                      <td className="py-2 pr-3 text-slate-500">{formatDateIST(r.effectiveFrom)}</td>
                      <td className="py-2"><Badge tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? 'Active' : 'Inactive'}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 15. CREDIT MANAGEMENT */}
      {normalizedTab === 'ret-credit' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            {t('admin:retailerMgmt.banners.creditIsolation')}
          </div>
          {creditsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-3"><p className="text-[11px] text-slate-500">Digital Khata Accounts</p><p className="text-lg font-black">{creditsQ.data.summary.khataAccountsCount}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Khata Outstanding</p><p className="text-lg font-black text-amber-700">{formatINR(creditsQ.data.summary.khataTotalOutstandingPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Supplier Credit Outstanding</p><p className="text-lg font-black text-blue-700">{formatINR(creditsQ.data.summary.supplierTotalOutstandingPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Regulated Lender Outstanding</p><p className="text-lg font-black text-indigo-700">{formatINR(creditsQ.data.summary.lenderTotalOutstandingPaise || 0)}</p></Card>
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={creditViewTab === 'khata' ? 'primary' : 'outline'} onClick={() => setCreditViewTab('khata')}><Store className="w-3.5 h-3.5 mr-1" /> Digital Khata</Button>
            <Button size="sm" variant={creditViewTab === 'supplier' ? 'primary' : 'outline'} onClick={() => setCreditViewTab('supplier')}><CreditCard className="w-3.5 h-3.5 mr-1" /> Supplier Credit</Button>
            <Button size="sm" variant={creditViewTab === 'lender' ? 'primary' : 'outline'} onClick={() => setCreditViewTab('lender')}><Landmark className="w-3.5 h-3.5 mr-1" /> Regulated Lender</Button>
          </div>
          {creditViewTab === 'khata' && (
            <Card className="p-4">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">Retailer</th>
                      <th className="py-2 pr-3">Customer</th>
                      <th className="py-2 pr-3">Limit</th>
                      <th className="py-2 pr-3">Outstanding</th>
                      <th className="py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(creditsQ.data?.retailerKhata || []).map((k: { _id: string; shopName: string; customerName: string; creditLimitPaise: number; outstandingPaise: number; status: string }) => (
                      <tr key={k._id} className="border-b border-slate-100">
                        <td className="py-2 pr-3 font-bold">{k.shopName}</td>
                        <td className="py-2 pr-3">{k.customerName}</td>
                        <td className="py-2 pr-3">{formatINR(k.creditLimitPaise)}</td>
                        <td className="py-2 pr-3 font-bold text-rose-700">{formatINR(k.outstandingPaise)}</td>
                        <td className="py-2"><Badge tone={statusTone(k.status)}>{k.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
          {creditViewTab === 'supplier' && (
            <Card className="p-4 text-xs">
              <p className="font-semibold text-slate-700">Total Supplier B2B Credit Accounts: {creditsQ.data?.supplierCredits?.length || 0}</p>
            </Card>
          )}
          {creditViewTab === 'lender' && (
            <Card className="p-4 text-xs border-indigo-200">
              <p className="font-semibold text-indigo-900">Read-Only Regulated Lender Applications: {creditsQ.data?.lenderCredits?.length || 0}</p>
            </Card>
          )}
        </div>
      )}

      {/* 16. REPORTS & ANALYTICS */}
      {normalizedTab === 'ret-reports' && (
        <div className="space-y-4">
          <Card className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex gap-1.5">
              {['7d', '30d', '90d', 'all'].map((p) => (
                <button key={p} onClick={() => setPeriod(p)} className={`px-2.5 py-1 rounded-lg font-bold border ${period === p ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button onClick={() => setView3D(true)} className={`px-3 py-1 rounded-lg font-bold border ${view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:retailerMgmt.view3D')}</button>
              <button onClick={() => setView3D(false)} className={`px-3 py-1 rounded-lg font-bold border ${!view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:retailerMgmt.view2D')}</button>
            </div>
          </Card>

          {analyticsQ.data?.kpis && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {[
                { label: t('admin:retailerMgmt.kpis.totalRetailers'), val: analyticsQ.data.kpis.totalRetailers },
                { label: t('admin:retailerMgmt.kpis.pendingRetailers'), val: analyticsQ.data.kpis.pendingRetailers },
                { label: t('admin:retailerMgmt.kpis.approvedRetailers'), val: analyticsQ.data.kpis.approvedRetailers },
                { label: t('admin:retailerMgmt.kpis.activeRetailers'), val: analyticsQ.data.kpis.activeRetailers },
                { label: t('admin:retailerMgmt.kpis.blockedRetailers'), val: analyticsQ.data.kpis.blockedRetailers },
                { label: t('admin:retailerMgmt.kpis.totalProducts'), val: analyticsQ.data.kpis.totalRetailerProducts },
                { label: t('admin:retailerMgmt.kpis.totalInventory'), val: analyticsQ.data.kpis.totalInventoryUnits },
                { label: t('admin:retailerMgmt.kpis.lowStock'), val: analyticsQ.data.kpis.lowStockProducts },
                { label: t('admin:retailerMgmt.kpis.totalOrders'), val: analyticsQ.data.kpis.totalOrders },
                { label: t('admin:retailerMgmt.kpis.grossSales'), val: formatINR(analyticsQ.data.kpis.grossSalesPaise || 0) },
                { label: t('admin:retailerMgmt.kpis.platformCommission'), val: formatINR(analyticsQ.data.kpis.platformCommissionPaise || 0) },
                { label: t('admin:retailerMgmt.kpis.totalPayout'), val: formatINR(analyticsQ.data.kpis.totalPayoutPaise || 0) },
                { label: t('admin:retailerMgmt.kpis.pendingPayout'), val: formatINR(analyticsQ.data.kpis.pendingPayoutPaise || 0) },
                { label: t('admin:retailerMgmt.kpis.creditOutstanding'), val: formatINR(analyticsQ.data.kpis.totalCreditOutstandingPaise || 0) },
              ].map((k, idx) => (
                <Card key={idx} className="p-3"><p className="text-[11px] text-slate-500">{k.label}</p><p className="text-lg font-black mt-0.5">{k.val}</p></Card>
              ))}
            </div>
          )}

          {analyticsQ.data?.charts && (
            <div className="grid lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3 flex items-center gap-1.5"><BarChart3 className="w-4 h-4 text-blue-600" />{t('admin:retailerMgmt.charts.topRetailersBySales')}</h4>
                {view3D ? (
                  <Bar3DChart data={analyticsQ.data.charts.topRetailersBySales || []} xKey="name" series={[{ key: 'value', label: 'Sales (₹)', color: '#2563eb' }]} height={250} />
                ) : (
                  <div className="h-[250px]"><ResponsiveContainer width="100%" height="100%"><BarChart data={analyticsQ.data.charts.topRetailersBySales || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={10} /><YAxis fontSize={10} /><Tooltip /><Bar dataKey="value" fill="#2563eb" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
                )}
              </Card>
              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:retailerMgmt.charts.statusDistribution')}</h4>
                {view3D ? (
                  <DonutPie3DChart data={analyticsQ.data.charts.statusDistribution || []} nameKey="name" valueKey="value" height={250} />
                ) : (
                  <div className="h-[250px]"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={analyticsQ.data.charts.statusDistribution || []} dataKey="value" nameKey="name" outerRadius={85}>{(analyticsQ.data.charts.statusDistribution || []).map((_: unknown, i: number) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* MODALS */}
      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.approveTitle')} — {approveModal.name}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={approveDecision} onChange={(e) => setApproveDecision(e.target.value as 'approved' | 'rejected' | 'under_review' | 'additional_docs_required')}>
              <option value="approved">{t('admin:retailerMgmt.actions.approve')}</option>
              <option value="under_review">{t('admin:retailerMgmt.statuses.under_review')}</option>
              <option value="additional_docs_required">{t('admin:retailerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:retailerMgmt.actions.reject')}</option>
            </select>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={approveReason} onChange={(e) => setApproveReason(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:retailerMgmt.modals.notesLabel')} value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setApproveModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitApprove}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{statusModal.name} — {statusModal.status}</h3>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStatus}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {docModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{docModal.name}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={docStatus} onChange={(e) => setDocStatus(e.target.value as 'verified' | 'rejected' | 'additional_info_required')}>
              <option value="verified">{t('admin:retailerMgmt.actions.verifyDoc')}</option>
              <option value="additional_info_required">{t('admin:retailerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:retailerMgmt.actions.rejectDoc')}</option>
            </select>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={docReason} onChange={(e) => setDocReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDocModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitDocReview}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {stockModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{stockModal.name}</h3>
            <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} placeholder="+10 or -5" />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={stockReason} onChange={(e) => setStockReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStockModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStockAdjust}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{payoutModal.ref} — {payoutModal.action}</h3>
            {payoutModal.action === 'mark_settled' ? (
              <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:retailerMgmt.modals.utrLabel')} value={payoutUtr} onChange={(e) => setPayoutUtr(e.target.value)} />
            ) : (
              <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} />
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPayoutModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitPayoutAction}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {commModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.commissionTitle')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Rule Code (e.g. RET-STD)" value={commForm.code} onChange={(e) => setCommForm({ ...commForm, code: e.target.value })} />
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Rule Name" value={commForm.name} onChange={(e) => setCommForm({ ...commForm, name: e.target.value })} />
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={commForm.feeMode} onChange={(e) => setCommForm({ ...commForm, feeMode: e.target.value as 'percentage' | 'fixed' })}>
              <option value="percentage">Percentage (%)</option>
              <option value="fixed">Fixed Fee (₹)</option>
            </select>
            {commForm.feeMode === 'percentage' ? (
              <input type="number" step="0.1" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Rate %" value={commForm.ratePct} onChange={(e) => setCommForm({ ...commForm, ratePct: e.target.value })} />
            ) : (
              <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Fixed Amount ₹" value={commForm.fixedRs} onChange={(e) => setCommForm({ ...commForm, fixedRs: e.target.value })} />
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCommModal(false)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !commForm.code || !commForm.name} onClick={submitCommissionRule}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
