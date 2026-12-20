import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Ban,
  BarChart3,
  Boxes,
  ClipboardCheck,
  CreditCard,
  Download,
  Eye,
  FileCheck2,
  Package,
  Percent,
  Plus,
  RefreshCcw,
  Search,
  ShoppingBag,
  UserCheck,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

export const WHOLESALER_SIDEBAR_TABS = new Set([
  'ws-onboarding',
  'ws-all',
  'ws-pending',
  'ws-approved',
  'ws-rejected',
  'ws-active',
  'ws-inactive',
  'ws-blocked',
  'ws-documents',
  'ws-products',
  'ws-inventory',
  'ws-orders',
  'ws-commission',
  'ws-payouts',
  'ws-credit',
  'ws-reports',
]);

const CHART_COLORS = ['#4f46e5', '#16a34a', '#f59e0b', '#dc2626', '#2563eb', '#0891b2'];

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'active':
    case 'approved':
    case 'verified':
    case 'delivered':
    case 'settled':
    case 'reconciled':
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

export function AdminWholesalerManagement({ tab, onNotify }: { tab: string; onNotify: (msg: string) => void }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);

  const normalizedTab = tab === 'wholesalers' ? 'ws-all' : tab;
  const isDirectoryTab = ['ws-onboarding', 'ws-all', 'ws-pending', 'ws-approved', 'ws-rejected', 'ws-active', 'ws-inactive', 'ws-blocked'].includes(normalizedTab);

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

  const [busy, setBusy] = useState(false);
  const [approveModal, setApproveModal] = useState<{ wsId: string; name: string } | null>(null);
  const [approveDecision, setApproveDecision] = useState<'approved' | 'rejected' | 'under_review' | 'additional_docs_required'>('approved');
  const [approveReason, setApproveReason] = useState('');
  const [approveNotes, setApproveNotes] = useState('');

  const [statusModal, setStatusModal] = useState<{ wsId: string; name: string; status: 'active' | 'inactive' | 'blocked' | 'suspended' } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  const [docModal, setDocModal] = useState<{ wsId: string; docId: string; name: string } | null>(null);
  const [docStatus, setDocStatus] = useState<'verified' | 'rejected' | 'additional_info_required'>('verified');
  const [docReason, setDocReason] = useState('');

  const [stockModal, setStockModal] = useState<{ inventoryId: string; name: string } | null>(null);
  const [stockDelta, setStockDelta] = useState('0');
  const [stockReason, setStockReason] = useState('');

  const [payoutModal, setPayoutModal] = useState<{ settlementId: string; ref: string; action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' } | null>(null);
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutUtr, setPayoutUtr] = useState('');

  const [commModal, setCommModal] = useState(false);
  const [commForm, setCommForm] = useState({ code: '', name: '', feeMode: 'percentage' as 'percentage' | 'fixed', ratePct: '2.5', fixedRs: '25' });

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'wholesalers.view_sensitive' && perms.has('wholesalers.manage'));
    return {
      approve: has('wholesalers.approve'),
      status: has('wholesalers.manage_status'),
      docs: has('wholesalers.verify_documents'),
      products: has('wholesalers.manage_products'),
      inventory: has('wholesalers.manage_inventory'),
      payouts: has('wholesalers.manage_payout'),
      commission: has('wholesalers.manage_commission'),
      exportCsv: has('wholesalers.export'),
    };
  }, [user]);

  const dirStatus = useMemo(() => {
    const m: Record<string, string> = {
      'ws-onboarding': 'onboarding',
      'ws-all': 'all',
      'ws-pending': 'pending',
      'ws-approved': 'approved',
      'ws-rejected': 'rejected',
      'ws-active': 'active',
      'ws-inactive': 'inactive',
      'ws-blocked': 'blocked',
    };
    return m[normalizedTab] || 'all';
  }, [normalizedTab]);

  const listQ = useQuery({
    queryKey: ['admin-wholesalers-list', normalizedTab, search, city, pincode, period, from, to, sortDir, page],
    queryFn: async () =>
      (
        await api.get(normalizedTab === 'ws-onboarding' ? '/admin/wholesalers/onboarding' : '/admin/wholesalers', {
          params: { status: dirStatus, search: search || undefined, city: city || undefined, pincode: pincode || undefined, period, from: from || undefined, to: to || undefined, sortDir, page, limit: 15 },
        })
      ).data.data,
    enabled: isDirectoryTab,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const docsQ = useQuery({
    queryKey: ['admin-ws-docs', search, subFilter],
    queryFn: async () => (await api.get('/admin/wholesalers/documents', { params: { search: search || undefined, status: subFilter !== 'all' ? subFilter : undefined } })).data.data,
    enabled: normalizedTab === 'ws-documents',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const productsQ = useQuery({
    queryKey: ['admin-ws-products', search, subFilter, page],
    queryFn: async () => (await api.get('/admin/wholesalers/products', { params: { search: search || undefined, status: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ws-products',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const inventoryQ = useQuery({
    queryKey: ['admin-ws-inventory', search, subFilter, page],
    queryFn: async () => (await api.get('/admin/wholesalers/inventory', { params: { search: search || undefined, stockFilter: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ws-inventory',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const ordersQ = useQuery({
    queryKey: ['admin-ws-orders', search, pincode, subFilter, period, from, to, page],
    queryFn: async () => (await api.get('/admin/wholesalers/orders', { params: { search: search || undefined, pincode: pincode || undefined, status: subFilter !== 'all' ? subFilter : undefined, period, from: from || undefined, to: to || undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ws-orders',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const commissionsQ = useQuery({
    queryKey: ['admin-ws-commissions'],
    queryFn: async () => (await api.get('/admin/wholesalers/commissions')).data.data,
    enabled: normalizedTab === 'ws-commission',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const payoutsQ = useQuery({
    queryKey: ['admin-ws-payouts', subFilter, page],
    queryFn: async () => (await api.get('/admin/wholesalers/payouts', { params: { status: subFilter !== 'all' ? subFilter : undefined, page, limit: 20 } })).data.data,
    enabled: normalizedTab === 'ws-payouts',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const creditsQ = useQuery({
    queryKey: ['admin-ws-credits', search],
    queryFn: async () => (await api.get('/admin/wholesalers/credits', { params: { search: search || undefined } })).data.data,
    enabled: normalizedTab === 'ws-credit',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const analyticsQ = useQuery({
    queryKey: ['admin-wholesaler-analytics', period, from, to, city, pincode],
    queryFn: async () => (await api.get('/admin/wholesalers/analytics', { params: { period, from: from || undefined, to: to || undefined, city: city || undefined, pincode: pincode || undefined } })).data.data,
    enabled: normalizedTab === 'ws-reports',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-wholesalers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-docs'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-products'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-inventory'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-orders'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-commissions'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-payouts'] });
    queryClient.invalidateQueries({ queryKey: ['admin-ws-credits'] });
    queryClient.invalidateQueries({ queryKey: ['admin-wholesaler-analytics'] });
  };

  const openDetail = (id: string) => navigate(`/admin/wholesalers/${id}?from=${encodeURIComponent(normalizedTab)}`);

  const handleExportCsv = async () => {
    try {
      const resp = await api.get('/admin/wholesalers/export', { params: { status: dirStatus, search: search || undefined, city: city || undefined, pincode: pincode || undefined }, responseType: 'blob' });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-${normalizedTab}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isHindi ? 'CSV फ़ाइल डाउनलोड हो गई' : 'Wholesalers CSV exported');
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const submitApprove = async () => {
    if (!approveModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/${approveModal.wsId}/approve`, { decision: approveDecision, reason: approveReason.trim() || undefined, internalNotes: approveNotes.trim() || undefined });
      onNotify(isHindi ? `आवेदन ${approveDecision} किया गया` : `Application ${approveDecision}`);
      setApproveModal(null);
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
      await api.put(`/admin/wholesalers/${statusModal.wsId}/status`, { accountStatus: statusModal.status, reason: statusReason.trim() || undefined });
      onNotify(isHindi ? 'खाता स्थिति अपडेट हुई' : `Status updated to ${statusModal.status}`);
      setStatusModal(null);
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
      await api.put(`/admin/wholesalers/${docModal.wsId}/documents/${docModal.docId}`, { status: docStatus, reason: docReason.trim() || undefined });
      onNotify(isHindi ? 'दस्तावेज़ समीक्षा अपडेट हुई' : `Document marked ${docStatus}`);
      setDocModal(null);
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
      await api.patch(`/admin/wholesalers/products/${productId}/moderation`, { moderationStatus, reason: moderationStatus === 'suspended' ? 'Admin policy review' : undefined });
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
    if (!Number.isInteger(delta) || delta === 0) return onNotify('Enter non-zero integer delta');
    setBusy(true);
    try {
      await api.post(`/admin/wholesalers/inventory/${stockModal.inventoryId}/adjust`, { deltaQty: delta, reason: stockReason.trim() });
      onNotify(isHindi ? 'इन्वेंटरी लेज़र अपडेट हुआ' : 'Inventory adjusted cleanly');
      setStockModal(null);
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
      await api.put(`/admin/wholesalers/payouts/${payoutModal.settlementId}/action`, { action: payoutModal.action, reason: payoutReason.trim() || undefined, utrNumber: payoutUtr.trim() || undefined });
      onNotify(isHindi ? 'पेआउट कार्रवाई पूर्ण हुई' : `Payout ${payoutModal.action} processed`);
      setPayoutModal(null);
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
      await api.post('/admin/wholesalers/commissions/rules', {
        code: commForm.code,
        name: commForm.name,
        feeMode: commForm.feeMode,
        rateBps: commForm.feeMode === 'percentage' ? Math.round(Number(commForm.ratePct || 0) * 100) : 0,
        fixedPaise: commForm.feeMode === 'fixed' ? toPaiseInput(Number(commForm.fixedRs || 0)) : 0,
      });
      onNotify(isHindi ? 'B2B कमीशन नियम सहेजा गया' : 'B2B commission rule created');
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
            <Warehouse className="w-5 h-5 text-indigo-600" />
            {t(`admin:modules.${normalizedTab}`, { defaultValue: t('admin:wholesalerMgmt.title') })}
          </h2>
          <p className="text-xs text-slate-500">{t('admin:wholesalerMgmt.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {can.exportCsv && (isDirectoryTab || normalizedTab === 'ws-reports') && (
            <Button size="sm" variant="outline" onClick={handleExportCsv}><Download className="w-3.5 h-3.5 mr-1.5" />{t('admin:wholesalerMgmt.exportCsv')}</Button>
          )}
          {normalizedTab === 'ws-commission' && can.commission && (
            <Button size="sm" onClick={() => setCommModal(true)}><Plus className="w-3.5 h-3.5 mr-1.5" />{t('admin:wholesalerMgmt.actions.newCommissionRule')}</Button>
          )}
          <Button size="sm" variant="outline" onClick={refreshAll}><RefreshCcw className="w-3.5 h-3.5 mr-1.5" />{t('admin:wholesalerMgmt.actions.refresh')}</Button>
        </div>
      </Card>

      {normalizedTab !== 'ws-commission' && (
        <Card className="p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
              placeholder={t('admin:wholesalerMgmt.searchPlaceholder')}
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
            />
          </div>
          {(isDirectoryTab || normalizedTab === 'ws-reports') && (
            <>
              <input className="w-32 px-2.5 py-2 rounded-xl border border-slate-200" placeholder={t('admin:wholesalerMgmt.allCities')} value={city} onChange={(e) => setCity(e.target.value)} />
              <input className="w-32 px-2.5 py-2 rounded-xl border border-slate-200" placeholder={t('admin:wholesalerMgmt.pincodeFilter')} maxLength={6} value={pincode} onChange={(e) => setPincode(e.target.value)} />
              <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={from} onChange={(e) => setFrom(e.target.value)} />
              <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={to} onChange={(e) => setTo(e.target.value)} />
              <button onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))} className="px-2.5 py-2 rounded-xl border border-slate-200 font-bold">{sortDir === 'desc' ? 'Newest' : 'Oldest'}</button>
            </>
          )}
          {!isDirectoryTab && normalizedTab !== 'ws-credit' && normalizedTab !== 'ws-reports' && (
            <select className="px-2.5 py-2 rounded-xl border border-slate-200 font-semibold" value={subFilter} onChange={(e) => setSubFilter(e.target.value)}>
              <option value="all">{t('admin:wholesalerMgmt.allStatuses')}</option>
              {normalizedTab === 'ws-documents' && ['submitted', 'under_review', 'verified', 'rejected', 'additional_info_required'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ws-products' && ['approved', 'pending', 'flagged'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ws-inventory' && (<><option value="low_stock">Low Stock</option><option value="out_of_stock">Out of Stock</option></>)}
              {normalizedTab === 'ws-orders' && ['pending', 'accepted', 'processing', 'packed', 'dispatched', 'delivered', 'cancelled'].map((s) => <option key={s} value={s}>{s}</option>)}
              {normalizedTab === 'ws-payouts' && ['pending', 'processing', 'on_hold', 'settled', 'failed'].map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          )}
        </Card>
      )}

      {/* DIRECTORY & ONBOARDING (1-8) */}
      {isDirectoryTab && (
        <Card className="p-4">
          {listQ.isLoading ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:wholesalerMgmt.loading')}</p>
          ) : listQ.isError ? (
            <div className="py-8 text-center space-y-2">
              <p className="text-xs font-bold text-rose-700">{getApiError(listQ.error) || t('admin:wholesalerMgmt.errorTitle')}</p>
              <Button size="sm" variant="outline" onClick={refreshAll}>{t('admin:wholesalerMgmt.retry')}</Button>
            </div>
          ) : !(listQ.data?.items?.length) ? (
            <div className="py-10 text-center space-y-1">
              <p className="text-sm font-bold text-slate-700">{t('admin:wholesalerMgmt.emptyTitle')}</p>
              <p className="text-xs text-slate-500">{t('admin:wholesalerMgmt.emptyDesc')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.wholesalerId')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.companyName')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.owner')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.location')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.approval')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.accountStatus')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.warehouses')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.products')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.orders')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.sales')}</th>
                    <th className="py-2 pr-3">{t('admin:wholesalerMgmt.columns.creditDue')}</th>
                    <th className="py-2 text-right">{t('admin:wholesalerMgmt.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {listQ.data.items.map((w: {
                    _id: string;
                    wholesalerCode: string;
                    companyName: string;
                    businessType?: string;
                    ownerName: string;
                    mobile: string;
                    city: string;
                    pincode: string;
                    approvalStatus: string;
                    accountStatus: string;
                    totalWarehouses: number;
                    totalProducts: number;
                    totalOrders: number;
                    totalSalesPaise: number;
                    outstandingCreditPaise: number;
                  }) => (
                    <tr key={w._id} className="border-b border-slate-100 hover:bg-indigo-50/30">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-700">{w.wholesalerCode}</td>
                      <td className="py-2.5 pr-3">
                        <button onClick={() => openDetail(w._id)} className="font-extrabold text-blue-700 hover:underline text-left">{w.companyName}</button>
                        <p className="text-[11px] text-slate-500">{w.businessType || 'Wholesaler'}</p>
                      </td>
                      <td className="py-2.5 pr-3"><p className="font-semibold">{w.ownerName}</p><p className="font-mono text-[11px] text-slate-500">{w.mobile}</p></td>
                      <td className="py-2.5 pr-3">{w.city} ({w.pincode})</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(w.approvalStatus)}>{t(`admin:wholesalerMgmt.statuses.${w.approvalStatus}`, { defaultValue: w.approvalStatus })}</Badge></td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(w.accountStatus)}>{t(`admin:wholesalerMgmt.statuses.${w.accountStatus}`, { defaultValue: w.accountStatus })}</Badge></td>
                      <td className="py-2.5 pr-3 font-bold">{w.totalWarehouses}</td>
                      <td className="py-2.5 pr-3 font-bold">{w.totalProducts}</td>
                      <td className="py-2.5 pr-3 font-bold">{w.totalOrders}</td>
                      <td className="py-2.5 pr-3 font-bold text-blue-700">{formatINR(w.totalSalesPaise)}</td>
                      <td className="py-2.5 pr-3 font-bold text-amber-700">{formatINR(w.outstandingCreditPaise)}</td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        <Button size="sm" variant="outline" onClick={() => openDetail(w._id)}><Eye className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.viewDetails')}</Button>
                        {can.approve && (normalizedTab === 'ws-onboarding' || w.approvalStatus !== 'approved') && (
                          <Button size="sm" onClick={() => setApproveModal({ wsId: w._id, name: w.companyName })}><UserCheck className="w-3.5 h-3.5" /></Button>
                        )}
                        {can.status && w.accountStatus !== 'blocked' && (
                          <Button size="sm" variant="danger" onClick={() => setStatusModal({ wsId: w._id, name: w.companyName, status: 'blocked' })}><Ban className="w-3.5 h-3.5" /></Button>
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

      {normalizedTab === 'ws-documents' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Doc Type</th><th className="py-2 pr-3">File</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Actions</th></tr></thead>
              <tbody>
                {(docsQ.data?.items || []).map((d: { _id?: string; docId?: string; wholesalerId: string; companyName: string; docType: string; name: string; status?: string; signedUrl?: string }, idx: number) => (
                  <tr key={d.docId || d._id || idx} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3"><button onClick={() => openDetail(d.wholesalerId)} className="font-bold text-blue-700 hover:underline">{d.companyName}</button></td>
                    <td className="py-2.5 pr-3 uppercase font-semibold"><FileCheck2 className="w-3.5 h-3.5 inline mr-1 text-indigo-600" />{d.docType}</td>
                    <td className="py-2.5 pr-3">{d.name}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(d.status || 'submitted')}>{d.status || 'submitted'}</Badge></td>
                    <td className="py-2.5 text-right space-x-1">
                      {d.signedUrl && <a href={d.signedUrl} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg border border-slate-200 text-blue-700 font-bold">Preview</a>}
                      {can.docs && <Button size="sm" onClick={() => setDocModal({ wsId: d.wholesalerId, docId: d.docId || d._id || d.docType, name: d.name })}><ClipboardCheck className="w-3.5 h-3.5 mr-1" /> Review</Button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {normalizedTab === 'ws-products' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Product / SKU</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Wholesale Price</th><th className="py-2 pr-3">MOQ</th><th className="py-2 pr-3">Stock</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Actions</th></tr></thead>
              <tbody>
                {(productsQ.data?.items || []).map((p: { _id: string; name: string; sku: string; sellerId: string; wholesalerName: string; wholesalePricePaise?: number; sellingPricePaise: number; moq: number; availableStock: number; moderationStatus: string; isActive: boolean }) => (
                  <tr key={p._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold"><Package className="w-3.5 h-3.5 inline mr-1 text-indigo-600" />{p.name} <span className="font-mono text-[10px] text-slate-400">{p.sku}</span></td>
                    <td className="py-2.5 pr-3"><button onClick={() => openDetail(p.sellerId)} className="text-blue-700 hover:underline font-semibold">{p.wholesalerName}</button></td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(p.wholesalePricePaise || p.sellingPricePaise)}</td>
                    <td className="py-2.5 pr-3 font-bold">{p.moq}</td>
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

      {normalizedTab === 'ws-inventory' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Product / SKU</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Available</th><th className="py-2 pr-3">Reserved</th><th className="py-2 pr-3">Alert</th><th className="py-2 text-right">Actions</th></tr></thead>
              <tbody>
                {(inventoryQ.data?.items || []).map((i: { _id: string; sellerId: string; wholesalerName: string; productName: string; sku: string; availableStock: number; reservedStock: number; isOutOfStock: boolean; isLowStock: boolean }) => (
                  <tr key={i._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold"><Boxes className="w-3.5 h-3.5 inline mr-1 text-indigo-600" />{i.productName} <span className="font-mono text-[10px] text-slate-400">{i.sku}</span></td>
                    <td className="py-2.5 pr-3"><button onClick={() => openDetail(i.sellerId)} className="text-blue-700 hover:underline font-semibold">{i.wholesalerName}</button></td>
                    <td className="py-2.5 pr-3 font-black">{i.availableStock}</td>
                    <td className="py-2.5 pr-3">{i.reservedStock}</td>
                    <td className="py-2.5 pr-3">{i.isOutOfStock ? <Badge tone="red">OUT OF STOCK</Badge> : i.isLowStock ? <Badge tone="amber">LOW STOCK</Badge> : <Badge tone="green">HEALTHY</Badge>}</td>
                    <td className="py-2.5 text-right">{can.inventory && <Button size="sm" variant="outline" onClick={() => setStockModal({ inventoryId: i._id, name: i.productName })}>Adjust</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {normalizedTab === 'ws-orders' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Order / PO</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Buyer</th><th className="py-2 pr-3">Total</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">View</th></tr></thead>
              <tbody>
                {(ordersQ.data?.items || []).map((o: { _id: string; orderNumber: string; poNumber?: string; sellerId: string; wholesalerName: string; buyerName: string; totalPaise: number; status: string }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono font-bold text-blue-700">{o.orderNumber} {o.poNumber ? <span className="text-[10px] text-slate-500">({o.poNumber})</span> : ''}</td>
                    <td className="py-2.5 pr-3"><button onClick={() => openDetail(o.sellerId)} className="text-blue-700 hover:underline font-semibold">{o.wholesalerName}</button></td>
                    <td className="py-2.5 pr-3">{o.buyerName}</td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(o.status)}>{o.status}</Badge></td>
                    <td className="py-2.5 text-right"><Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${o._id}?from=ws-orders`)}><ShoppingBag className="w-3.5 h-3.5 mr-1" /> Order</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {normalizedTab === 'ws-commission' && (
        <Card className="p-4">
          <h3 className="text-sm font-extrabold mb-3 flex items-center gap-2"><Percent className="w-4 h-4 text-indigo-600" /> B2B Wholesaler Commission Rules</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Code</th><th className="py-2 pr-3">Name</th><th className="py-2 pr-3">Scope</th><th className="py-2 pr-3">Rate / Fixed</th><th className="py-2 pr-3">Effective From</th><th className="py-2">Status</th></tr></thead>
              <tbody>
                {(commissionsQ.data?.rules || []).map((r: { _id: string; code: string; version: number; name: string; wholesalerName: string; feeMode: string; rateBps: number; fixedPaise: number; effectiveFrom: string; isActive: boolean }) => (
                  <tr key={r._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold">{r.code} v{r.version}</td>
                    <td className="py-2 pr-3 font-semibold">{r.name}</td>
                    <td className="py-2 pr-3">{r.wholesalerName}</td>
                    <td className="py-2 pr-3 font-bold text-indigo-700">{r.feeMode === 'percentage' ? `${(r.rateBps / 100).toFixed(2)}%` : formatINR(r.fixedPaise)}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatDateIST(r.effectiveFrom)}</td>
                    <td className="py-2"><Badge tone={r.isActive ? 'green' : 'slate'}>{r.isActive ? 'Active' : 'Inactive'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {normalizedTab === 'ws-payouts' && (
        <div className="space-y-4">
          {payoutsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5">
              <Card className="p-3"><p className="text-[11px] text-slate-500">Total Paid</p><p className="text-lg font-black text-emerald-700">{formatINR(payoutsQ.data.summary.totalPaidPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Pending</p><p className="text-lg font-black text-amber-700">{formatINR(payoutsQ.data.summary.pendingPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Processing</p><p className="text-lg font-black text-blue-700">{formatINR(payoutsQ.data.summary.processingPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Failed</p><p className="text-lg font-black text-rose-700">{formatINR(payoutsQ.data.summary.failedPayoutPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Commission</p><p className="text-lg font-black text-indigo-700">{formatINR(payoutsQ.data.summary.platformCommissionPaise || 0)}</p></Card>
            </div>
          )}
          <Card className="p-4">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Payout Ref</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Bank (Masked)</th><th className="py-2 pr-3">Net Payable</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Actions</th></tr></thead>
                <tbody>
                  {(payoutsQ.data?.items || []).map((s: { _id: string; settlementRef: string; sellerId: string; wholesalerName: string; bankAccountMasked: string; netPayablePaise: number; status: string }) => (
                    <tr key={s._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><Wallet className="w-3.5 h-3.5 inline mr-1 text-emerald-600" />{s.settlementRef}</td>
                      <td className="py-2.5 pr-3"><button onClick={() => openDetail(s.sellerId)} className="text-blue-700 hover:underline font-semibold">{s.wholesalerName}</button></td>
                      <td className="py-2.5 pr-3 font-mono">{s.bankAccountMasked}</td>
                      <td className="py-2.5 pr-3 font-black text-emerald-700">{formatINR(s.netPayablePaise)}</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                      <td className="py-2.5 text-right space-x-1">
                        {can.payouts && (s.status === 'pending' || s.status === 'processing') && (<><Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'hold' })}>Hold</Button><Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'mark_settled' })}>Settle</Button></>)}
                        {can.payouts && s.status === 'on_hold' && <Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'release_hold' })}>Release</Button>}
                        {can.payouts && s.status === 'failed' && <Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'retry' })}>Retry</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {normalizedTab === 'ws-credit' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">{t('admin:wholesalerMgmt.banners.creditIsolation')}</div>
          {creditsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-3"><p className="text-[11px] text-slate-500">Supplier Credit Accounts</p><p className="text-lg font-black">{creditsQ.data.summary.accountsCount}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Total Credit Issued</p><p className="text-lg font-black text-blue-700">{formatINR(creditsQ.data.summary.totalLimitPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Total Outstanding</p><p className="text-lg font-black text-amber-700">{formatINR(creditsQ.data.summary.totalOutstandingPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Overdue Credit</p><p className="text-lg font-black text-rose-700">{formatINR(creditsQ.data.summary.overdueAmountPaise || 0)}</p></Card>
            </div>
          )}
          <Card className="p-4">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Buyer / Retailer</th><th className="py-2 pr-3">Limit</th><th className="py-2 pr-3">Outstanding</th><th className="py-2">Status</th></tr></thead>
                <tbody>
                  {(creditsQ.data?.accounts || []).map((a: { _id: string; wholesalerName: string; buyerName: string; creditLimitPaise: number; outstandingPaise: number; status: string }) => (
                    <tr key={a._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-bold"><CreditCard className="w-3.5 h-3.5 inline mr-1 text-amber-600" />{a.wholesalerName}</td>
                      <td className="py-2 pr-3">{a.buyerName}</td>
                      <td className="py-2 pr-3">{formatINR(a.creditLimitPaise)}</td>
                      <td className="py-2 pr-3 font-bold text-rose-700">{formatINR(a.outstandingPaise)}</td>
                      <td className="py-2"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {normalizedTab === 'ws-reports' && (
        <div className="space-y-4">
          <Card className="p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex gap-1.5">
              {['7d', '30d', '90d', 'all'].map((p) => (
                <button key={p} onClick={() => setPeriod(p)} className={`px-2.5 py-1 rounded-lg font-bold border ${period === p ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{p.toUpperCase()}</button>
              ))}
            </div>
            <div className="flex gap-1.5">
              <button onClick={() => setView3D(true)} className={`px-3 py-1 rounded-lg font-bold border ${view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:wholesalerMgmt.view3D')}</button>
              <button onClick={() => setView3D(false)} className={`px-3 py-1 rounded-lg font-bold border ${!view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:wholesalerMgmt.view2D')}</button>
            </div>
          </Card>
          {analyticsQ.data?.kpis && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {[
                { label: t('admin:wholesalerMgmt.kpis.totalWholesalers'), val: analyticsQ.data.kpis.totalWholesalers },
                { label: t('admin:wholesalerMgmt.kpis.pendingApproval'), val: analyticsQ.data.kpis.pendingApproval },
                { label: t('admin:wholesalerMgmt.kpis.approvedWholesalers'), val: analyticsQ.data.kpis.approvedWholesalers },
                { label: t('admin:wholesalerMgmt.kpis.activeWholesalers'), val: analyticsQ.data.kpis.activeWholesalers },
                { label: t('admin:wholesalerMgmt.kpis.totalWarehouses'), val: analyticsQ.data.kpis.totalWarehouses },
                { label: t('admin:wholesalerMgmt.kpis.totalProducts'), val: analyticsQ.data.kpis.totalWholesaleProducts },
                { label: t('admin:wholesalerMgmt.kpis.totalInventory'), val: analyticsQ.data.kpis.totalInventoryUnits },
                { label: t('admin:wholesalerMgmt.kpis.totalOrders'), val: analyticsQ.data.kpis.totalB2bOrders },
                { label: t('admin:wholesalerMgmt.kpis.grossSales'), val: formatINR(analyticsQ.data.kpis.totalWholesaleSalesPaise || 0) },
                { label: t('admin:wholesalerMgmt.kpis.platformCommission'), val: formatINR(analyticsQ.data.kpis.platformCommissionPaise || 0) },
                { label: t('admin:wholesalerMgmt.kpis.totalPayout'), val: formatINR(analyticsQ.data.kpis.totalPayoutPaise || 0) },
                { label: t('admin:wholesalerMgmt.kpis.pendingPayout'), val: formatINR(analyticsQ.data.kpis.pendingPayoutPaise || 0) },
                { label: t('admin:wholesalerMgmt.kpis.creditOutstanding'), val: formatINR(analyticsQ.data.kpis.totalCreditOutstandingPaise || 0) },
                { label: t('admin:wholesalerMgmt.kpis.overdueCredit'), val: formatINR(analyticsQ.data.kpis.overdueCreditPaise || 0) },
              ].map((k, idx) => <Card key={idx} className="p-3"><p className="text-[11px] text-slate-500">{k.label}</p><p className="text-lg font-black mt-0.5">{k.val}</p></Card>)}
            </div>
          )}
          {analyticsQ.data?.charts && (
            <div className="grid lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="font-extrabold text-sm mb-3 flex items-center gap-1.5"><BarChart3 className="w-4 h-4 text-indigo-600" />{t('admin:wholesalerMgmt.charts.topWholesalersBySales')}</h4>
                {view3D ? <Bar3DChart data={analyticsQ.data.charts.topWholesalersBySales || []} xKey="name" series={[{ key: 'value', label: 'Sales (₹)', color: '#4f46e5' }]} height={250} /> : <div className="h-[250px]"><ResponsiveContainer width="100%" height="100%"><BarChart data={analyticsQ.data.charts.topWholesalersBySales || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="name" fontSize={10} /><YAxis fontSize={10} /><Tooltip /><Bar dataKey="value" fill="#4f46e5" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>}
              </Card>
              <Card className="p-4">
                <h4 className="font-extrabold text-sm mb-3">{t('admin:wholesalerMgmt.charts.statusDistribution')}</h4>
                {view3D ? <DonutPie3DChart data={analyticsQ.data.charts.statusDistribution || []} nameKey="name" valueKey="value" height={250} /> : <div className="h-[250px]"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={analyticsQ.data.charts.statusDistribution || []} dataKey="value" nameKey="name" outerRadius={85}>{(analyticsQ.data.charts.statusDistribution || []).map((_: unknown, i: number) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div>}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* MODALS */}
      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.approveTitle')} — {approveModal.name}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={approveDecision} onChange={(e) => setApproveDecision(e.target.value as 'approved' | 'rejected' | 'under_review' | 'additional_docs_required')}>
              <option value="approved">{t('admin:wholesalerMgmt.actions.approve')}</option>
              <option value="under_review">{t('admin:wholesalerMgmt.statuses.under_review')}</option>
              <option value="additional_docs_required">{t('admin:wholesalerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:wholesalerMgmt.actions.reject')}</option>
            </select>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={approveReason} onChange={(e) => setApproveReason(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.notesLabel')} value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setApproveModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitApprove}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{statusModal.name} — {statusModal.status}</h3>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitStatus}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
      {docModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{docModal.name}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={docStatus} onChange={(e) => setDocStatus(e.target.value as 'verified' | 'rejected' | 'additional_info_required')}>
              <option value="verified">{t('admin:wholesalerMgmt.actions.verifyDoc')}</option>
              <option value="additional_info_required">{t('admin:wholesalerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:wholesalerMgmt.actions.rejectDoc')}</option>
            </select>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={docReason} onChange={(e) => setDocReason(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setDocModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitDocReview}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
      {stockModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{stockModal.name}</h3>
            <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={stockReason} onChange={(e) => setStockReason(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setStockModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitStockAdjust}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{payoutModal.ref} — {payoutModal.action}</h3>
            {payoutModal.action === 'mark_settled' ? <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:wholesalerMgmt.modals.utrLabel')} value={payoutUtr} onChange={(e) => setPayoutUtr(e.target.value)} /> : <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} />}
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setPayoutModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitPayoutAction}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
      {commModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.commissionTitle')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Code (e.g. WS-B2B)" value={commForm.code} onChange={(e) => setCommForm({ ...commForm, code: e.target.value })} />
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder="Rule Name" value={commForm.name} onChange={(e) => setCommForm({ ...commForm, name: e.target.value })} />
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={commForm.feeMode} onChange={(e) => setCommForm({ ...commForm, feeMode: e.target.value as 'percentage' | 'fixed' })}><option value="percentage">Percentage (%)</option><option value="fixed">Fixed (₹)</option></select>
            {commForm.feeMode === 'percentage' ? <input type="number" step="0.1" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={commForm.ratePct} onChange={(e) => setCommForm({ ...commForm, ratePct: e.target.value })} /> : <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={commForm.fixedRs} onChange={(e) => setCommForm({ ...commForm, fixedRs: e.target.value })} />}
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setCommModal(false)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy || !commForm.code || !commForm.name} onClick={submitCommissionRule}>{t('admin:wholesalerMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
    </div>
  );
}
