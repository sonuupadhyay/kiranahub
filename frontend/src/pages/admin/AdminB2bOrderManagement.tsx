import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  RefreshCcw,
  RotateCcw,
  Search,
  ShieldAlert,
  Truck,
} from 'lucide-react';
import { Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { AdminPagination } from './AdminShared';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode } from '../../i18n/helpers';
import { useAppStore } from '../../store/useAppStore';

export const B2B_ORDER_SIDEBAR_TABS = new Set([
  'b2b-orders-all',
  'b2b-orders-new',
  'b2b-orders-pending-acceptance',
  'b2b-orders-accepted',
  'b2b-orders-processing',
  'b2b-orders-packed',
  'b2b-orders-dispatched',
  'b2b-orders-delivered',
  'b2b-orders-partially-delivered',
  'b2b-orders-cancelled',
  'b2b-orders-returns',
  'b2b-orders-disputes',
]);

const TAB_TO_VIEW: Record<string, string> = {
  'b2b-orders-all': 'all',
  'b2b-orders-new': 'new',
  'b2b-orders-pending-acceptance': 'pending_acceptance',
  'b2b-orders-accepted': 'accepted',
  'b2b-orders-processing': 'processing',
  'b2b-orders-packed': 'packed',
  'b2b-orders-dispatched': 'dispatched',
  'b2b-orders-delivered': 'delivered',
  'b2b-orders-partially-delivered': 'partially_delivered',
  'b2b-orders-cancelled': 'cancelled',
};

const CHART_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'delivered':
    case 'paid':
    case 'accepted':
    case 'approved':
    case 'resolved':
    case 'received':
      return 'green';
    case 'cancelled':
    case 'rejected':
    case 'failed':
      return 'red';
    case 'pending':
    case 'pending_acceptance':
    case 'partially_delivered':
    case 'requested':
    case 'under_review':
    case 'escalated':
      return 'amber';
    case 'processing':
    case 'packed':
    case 'dispatched':
    case 'out_for_delivery':
    case 'pickup_scheduled':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminB2bOrderManagement({ tab, onNotify }: { tab: string; onNotify: (msg: string) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);
  const perms = user?.adminPermissions || [];
  const isSuper = user?.activeRole === 'super_admin';

  const can = useMemo(
    () => ({
      cancel: isSuper || perms.includes('b2b_orders.cancel') || perms.includes('b2b_orders.manage'),
      returns: isSuper || perms.includes('b2b_orders.manage_returns') || perms.includes('b2b_orders.manage'),
      disputes: isSuper || perms.includes('b2b_orders.manage_disputes') || perms.includes('b2b_orders.manage'),
      exportData: isSuper || perms.includes('b2b_orders.export') || perms.includes('b2b_orders.manage'),
    }),
    [isSuper, perms]
  );

  const normalizedTab = tab === 'b2b-orders' ? 'b2b-orders-all' : tab;
  const isReturns = normalizedTab === 'b2b-orders-returns';
  const isDisputes = normalizedTab === 'b2b-orders-disputes';
  const isCancelled = normalizedTab === 'b2b-orders-cancelled';
  const isDirectory = !isReturns && !isDisputes;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [wholesalerId, setWholesalerId] = useState('');
  const [retailerId, setRetailerId] = useState('');
  const [pincode, setPincode] = useState('');
  const [paymentMode, setPaymentMode] = useState('all');
  const [creditStatus, setCreditStatus] = useState('all');
  const [deliveryStatus, setDeliveryStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState<'createdAt' | 'totalPaise' | 'quantity' | 'status'>('createdAt');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [view3D, setView3D] = useState(true);
  const [busy, setBusy] = useState(false);

  const [returnModal, setReturnModal] = useState<{ returnId: string; returnNumber: string; action: string; items?: Array<{ productId: string; name?: string }> } | null>(null);
  const [returnNotes, setReturnNotes] = useState('');
  const [returnCond, setReturnCond] = useState<'sealed_good' | 'opened_good' | 'damaged' | 'expired'>('sealed_good');
  const [returnRestock, setReturnRestock] = useState(true);

  const [disputeModal, setDisputeModal] = useState<{ disputeId: string; disputeRef: string; status: string } | null>(null);
  const [disputeStatus, setDisputeStatus] = useState('under_review');
  const [disputeAssignee, setDisputeAssignee] = useState('');
  const [disputeNotes, setDisputeNotes] = useState('');
  const [disputeInternal, setDisputeInternal] = useState('');

  const statsQ = useQuery({
    queryKey: ['admin-b2b-orders-stats', fromDate, toDate, wholesalerId],
    queryFn: async () =>
      (await api.get('/admin/b2b-orders/stats', { params: { from: fromDate || undefined, to: toDate || undefined, wholesalerId: wholesalerId || undefined } })).data.data,
    staleTime: 15000,
  });

  const ordersQ = useQuery({
    queryKey: [
      'admin-b2b-orders',
      normalizedTab,
      search,
      statusFilter,
      wholesalerId,
      retailerId,
      pincode,
      paymentMode,
      creditStatus,
      deliveryStatus,
      fromDate,
      toDate,
      sortBy,
      sortDir,
      page,
    ],
    enabled: isDirectory,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get('/admin/b2b-orders', {
          params: {
            view: TAB_TO_VIEW[normalizedTab] || 'all',
            search: search || undefined,
            status: normalizedTab === 'b2b-orders-all' && statusFilter !== 'all' ? statusFilter : undefined,
            wholesalerId: wholesalerId || undefined,
            retailerId: retailerId || undefined,
            pincode: pincode || undefined,
            paymentMode: paymentMode !== 'all' ? paymentMode : undefined,
            creditStatus: creditStatus !== 'all' ? creditStatus : undefined,
            deliveryStatus: deliveryStatus !== 'all' ? deliveryStatus : undefined,
            from: fromDate || undefined,
            to: toDate || undefined,
            sortBy,
            sortDir,
            page,
            limit: 20,
          },
        })
      ).data.data,
  });

  const cancellationsQ = useQuery({
    queryKey: ['admin-b2b-orders-cancellations', search, page],
    enabled: isCancelled,
    placeholderData: keepPreviousData,
    queryFn: async () => (await api.get('/admin/b2b-orders/cancellations', { params: { search: search || undefined, page, limit: 20 } })).data.data,
  });

  const returnsQ = useQuery({
    queryKey: ['admin-b2b-orders-returns', search, statusFilter, page],
    enabled: isReturns,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (await api.get('/admin/b2b-orders/returns', { params: { search: search || undefined, status: statusFilter !== 'all' ? statusFilter : undefined, page, limit: 20 } })).data.data,
  });

  const disputesQ = useQuery({
    queryKey: ['admin-b2b-orders-disputes', search, statusFilter, page],
    enabled: isDisputes,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (await api.get('/admin/b2b-orders/disputes', { params: { search: search || undefined, status: statusFilter !== 'all' ? statusFilter : undefined, page, limit: 20 } })).data.data,
  });

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-stats'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-sidebar-counts'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-cancellations'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-returns'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-disputes'] }),
    ]);
  };

  const labelStatus = (st?: string) => {
    if (!st) return '—';
    return t(`admin:b2bOrderMgmt.statuses.${st}`, { defaultValue: st.replace(/_/g, ' ') });
  };

  const openDetail = (id: string) => {
    navigate(`/admin/b2b-orders/${id}?from=${normalizedTab}`);
  };

  const handleExport = async (format: 'csv' | 'excel') => {
    try {
      const resp = await api.get('/admin/b2b-orders/export', {
        params: { view: TAB_TO_VIEW[normalizedTab] || 'all', search: search || undefined, wholesalerId: wholesalerId || undefined, format },
        responseType: 'blob',
      });
      const blob = new Blob([resp.data], { type: format === 'excel' ? 'application/vnd.ms-excel' : 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-b2b-orders.${format === 'excel' ? 'xls' : 'csv'}`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isHindi ? 'B2B ऑर्डर डेटा निर्यात हो गया' : 'B2B purchase orders exported');
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const submitReturnAction = async () => {
    if (!returnModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/b2b-orders/returns/${returnModal.returnId}/action`, {
        action: returnModal.action,
        notes: returnNotes.trim() || undefined,
        reason: returnNotes.trim() || undefined,
        verifiedItems:
          returnModal.action === 'mark_received' && returnModal.items
            ? returnModal.items.map((it) => ({
                productId: String(it.productId),
                conditionVerified: returnCond,
                restockable: returnRestock,
              }))
            : undefined,
      });
      setReturnModal(null);
      setReturnNotes('');
      onNotify(isHindi ? 'रिटर्न अपडेट हो गया' : 'B2B return updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDisputeAction = async () => {
    if (!disputeModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/b2b-orders/disputes/${disputeModal.disputeId}/action`, {
        status: disputeStatus,
        assignedTo: disputeAssignee || undefined,
        resolutionNotes: disputeNotes.trim() || undefined,
        internalNote: disputeInternal.trim() || undefined,
      });
      setDisputeModal(null);
      setDisputeNotes('');
      setDisputeInternal('');
      onNotify(isHindi ? 'B2B विवाद अपडेट हो गया' : 'B2B dispute updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const kpis = statsQ.data?.kpis;
  const activeQuery = isReturns ? returnsQ : isDisputes ? disputesQ : ordersQ;

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <FileSpreadsheet className="w-5 h-5 text-blue-600" />
            {t('admin:b2bOrderMgmt.title')} — {t(`admin:modules.${normalizedTab}`, { defaultValue: normalizedTab })}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{t('admin:b2bOrderMgmt.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => refreshAll()}><RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.refresh')}</Button>
          {can.exportData && isDirectory && (
            <>
              <Button variant="outline" size="sm" onClick={() => handleExport('csv')}><Download className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.exportCsv')}</Button>
              <Button variant="outline" size="sm" onClick={() => handleExport('excel')}><Download className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.exportExcel')}</Button>
            </>
          )}
        </div>
      </Card>

      {/* All 17 Database KPIs */}
      {kpis && isDirectory && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          {[
            { k: t('admin:b2bOrderMgmt.kpis.totalPOs'), v: kpis.totalPurchaseOrders, cls: 'text-slate-900' },
            { k: t('admin:b2bOrderMgmt.kpis.newOrders'), v: kpis.newOrders, cls: 'text-amber-700' },
            { k: t('admin:b2bOrderMgmt.kpis.pendingAcceptance'), v: kpis.pendingAcceptance, cls: 'text-amber-700' },
            { k: t('admin:b2bOrderMgmt.kpis.acceptedOrders'), v: kpis.acceptedOrders, cls: 'text-emerald-700' },
            { k: t('admin:b2bOrderMgmt.kpis.processingOrders'), v: kpis.processingOrders, cls: 'text-blue-700' },
            { k: t('admin:b2bOrderMgmt.kpis.packedOrders'), v: kpis.packedOrders, cls: 'text-indigo-700' },
            { k: t('admin:b2bOrderMgmt.kpis.dispatchedOrders'), v: kpis.dispatchedOrders, cls: 'text-blue-700' },
            { k: t('admin:b2bOrderMgmt.kpis.deliveredOrders'), v: kpis.deliveredOrders, cls: 'text-emerald-700' },
            { k: t('admin:b2bOrderMgmt.kpis.partiallyDelivered'), v: kpis.partiallyDeliveredOrders, cls: 'text-amber-700' },
            { k: t('admin:b2bOrderMgmt.kpis.cancelledOrders'), v: kpis.cancelledOrders, cls: 'text-rose-700' },
            { k: t('admin:b2bOrderMgmt.kpis.returnRequests'), v: kpis.returnRequests, cls: 'text-amber-700' },
            { k: t('admin:b2bOrderMgmt.kpis.openDisputes'), v: kpis.openDisputes, cls: 'text-rose-700' },
            { k: t('admin:b2bOrderMgmt.kpis.totalValue'), v: formatINR(kpis.totalB2bOrderValuePaise || 0), cls: 'text-slate-900' },
            { k: t('admin:b2bOrderMgmt.kpis.totalWholesaleSales'), v: formatINR(kpis.totalWholesaleSalesPaise || 0), cls: 'text-blue-700' },
            { k: t('admin:b2bOrderMgmt.kpis.totalCommission'), v: formatINR(kpis.totalCommissionPaise || 0), cls: 'text-indigo-700' },
            { k: t('admin:b2bOrderMgmt.kpis.pendingPayments'), v: formatINR(kpis.pendingPaymentsPaise || 0), cls: 'text-amber-700' },
            { k: t('admin:b2bOrderMgmt.kpis.outstandingCredit'), v: formatINR(kpis.outstandingCreditPaise || 0), cls: 'text-rose-700' },
          ].map((item, idx) => (
            <Card key={idx} className="p-3">
              <p className="text-[11px] text-slate-500 truncate">{item.k}</p>
              <p className={`text-base font-black mt-0.5 ${item.cls}`}>{item.v}</p>
            </Card>
          ))}
        </div>
      )}

      {/* 3D / 2D Charts */}
      {normalizedTab === 'b2b-orders-all' && statsQ.data?.charts && (
        <div className="space-y-2">
          <div className="flex justify-end gap-1.5 text-xs">
            <button onClick={() => setView3D(true)} className={`px-3 py-1 rounded-lg font-bold border ${view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:b2bOrderMgmt.view3d')}</button>
            <button onClick={() => setView3D(false)} className={`px-3 py-1 rounded-lg font-bold border ${!view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>{t('admin:b2bOrderMgmt.view2d')}</button>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-4">
              <h4 className="font-extrabold text-xs mb-2 flex items-center gap-1.5"><BarChart3 className="w-4 h-4 text-blue-600" /> {t('admin:b2bOrderMgmt.charts.dailyTrend')}</h4>
              {view3D ? (
                <Bar3DChart data={statsQ.data.charts.dailyTrend || []} xKey="label" series={[{ key: 'valueInr', label: 'Value (₹)', color: '#2563eb' }]} height={220} />
              ) : (
                <div className="h-[220px]"><ResponsiveContainer width="100%" height="100%"><BarChart data={statsQ.data.charts.dailyTrend || []}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="label" fontSize={10} /><YAxis fontSize={10} /><Tooltip /><Bar dataKey="valueInr" fill="#2563eb" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer></div>
              )}
            </Card>
            <Card className="p-4">
              <h4 className="font-extrabold text-xs mb-2">{t('admin:b2bOrderMgmt.charts.statusMix')}</h4>
              {view3D ? (
                <DonutPie3DChart data={statsQ.data.charts.statusBreakdown || []} nameKey="name" valueKey="value" height={220} />
              ) : (
                <div className="h-[220px]"><ResponsiveContainer width="100%" height="100%"><PieChart><Pie data={statsQ.data.charts.statusBreakdown || []} dataKey="value" nameKey="name" outerRadius={80}>{(statsQ.data.charts.statusBreakdown || []).map((_: unknown, i: number) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer></div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <Card className="p-3.5 space-y-2 text-xs">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input className="w-full rounded-xl border border-slate-200 pl-8 pr-3 py-2 text-xs" placeholder={t('admin:b2bOrderMgmt.searchPlaceholder')} value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
          </div>
          {isDirectory && (
            <>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={wholesalerId} onChange={(e) => { setWholesalerId(e.target.value); setPage(1); }}>
                <option value="">{t('admin:b2bOrderMgmt.filters.allWholesalers')}</option>
                {(statsQ.data?.wholesalers || []).map((w: { _id: string; companyName: string }) => <option key={w._id} value={w._id}>{w.companyName}</option>)}
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={retailerId} onChange={(e) => { setRetailerId(e.target.value); setPage(1); }}>
                <option value="">{t('admin:b2bOrderMgmt.filters.allRetailers')}</option>
                {(statsQ.data?.retailers || []).map((u: { _id: string; fullName: string }) => <option key={u._id} value={u._id}>{u.fullName}</option>)}
              </select>
              <input className="rounded-xl border border-slate-200 px-2.5 py-2 w-28" placeholder="PIN" value={pincode} onChange={(e) => { setPincode(e.target.value); setPage(1); }} />
              {normalizedTab === 'b2b-orders-all' && (
                <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                  <option value="all">{t('admin:b2bOrderMgmt.filters.allStatus')}</option>
                  {['pending', 'pending_acceptance', 'accepted', 'processing', 'packed', 'dispatched', 'partially_delivered', 'delivered', 'cancelled'].map((s) => (
                    <option key={s} value={s}>{labelStatus(s)}</option>
                  ))}
                </select>
              )}
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={paymentMode} onChange={(e) => { setPaymentMode(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2bOrderMgmt.filters.allPaymentModes')}</option>
                {['upi', 'netbanking', 'gateway', 'cash', 'supplier_credit'].map((m) => <option key={m} value={m}>{translatePaymentMode(m, t)}</option>)}
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={creditStatus} onChange={(e) => { setCreditStatus(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2bOrderMgmt.filters.allCredit')}</option>
                <option value="credit_used">{t('admin:b2bOrderMgmt.filters.creditUsed')}</option>
                <option value="no_credit">{t('admin:b2bOrderMgmt.filters.noCredit')}</option>
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={deliveryStatus} onChange={(e) => { setDeliveryStatus(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2bOrderMgmt.filters.allDelivery')}</option>
                {['unassigned', 'assigned', 'picked_up', 'in_transit', 'delivered', 'failed'].map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <input type="date" className="rounded-xl border border-slate-200 px-2.5 py-2" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
              <input type="date" className="rounded-xl border border-slate-200 px-2.5 py-2" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={`${sortBy}:${sortDir}`} onChange={(e) => { const [sb, sd] = e.target.value.split(':'); setSortBy(sb as 'createdAt' | 'totalPaise' | 'quantity' | 'status'); setSortDir(sd as 'asc' | 'desc'); }}>
                <option value="createdAt:desc">Date (Desc)</option>
                <option value="createdAt:asc">Date (Asc)</option>
                <option value="totalPaise:desc">Amount (Desc)</option>
                <option value="quantity:desc">Quantity (Desc)</option>
                <option value="status:asc">Status</option>
              </select>
            </>
          )}
          {(isReturns || isDisputes) && (
            <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="all">{t('admin:b2bOrderMgmt.filters.allStatus')}</option>
              {(isReturns
                ? ['requested', 'under_review', 'approved', 'rejected', 'pickup_scheduled', 'received', 'replacement_dispatched', 'resolved']
                : ['open', 'under_review', 'awaiting_retailer_response', 'awaiting_wholesaler_response', 'escalated', 'resolved', 'rejected', 'closed']
              ).map((s) => <option key={s} value={s}>{labelStatus(s)}</option>)}
            </select>
          )}
        </div>
      </Card>

      {activeQuery.isError && (
        <Card className="p-6 text-center space-y-2 border-rose-200 bg-rose-50/40">
          <p className="text-sm font-bold text-rose-700">{t('admin:b2bOrderMgmt.loadError')}</p>
          <p className="text-xs text-rose-600">{getApiError(activeQuery.error)}</p>
          <Button size="sm" onClick={() => activeQuery.refetch()}>{t('admin:b2bOrderMgmt.retry')}</Button>
        </Card>
      )}

      {/* DIRECTORY TABLE (All 16 Columns) */}
      {isDirectory && !activeQuery.isError && (
        <Card className="p-4">
          {activeQuery.isLoading ? (
            <p className="py-10 text-center text-xs text-slate-500">Loading...</p>
          ) : (ordersQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2bOrderMgmt.emptyOrders')}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">PO / Order ID</th>
                      <th className="py-2 pr-3">Retailer</th>
                      <th className="py-2 pr-3">Retailer ID</th>
                      <th className="py-2 pr-3">Wholesaler</th>
                      <th className="py-2 pr-3">Wholesaler ID</th>
                      <th className="py-2 pr-3">Products</th>
                      <th className="py-2 pr-3">Qty</th>
                      <th className="py-2 pr-3">Wholesale Price</th>
                      <th className="py-2 pr-3">GST</th>
                      <th className="py-2 pr-3">Commission</th>
                      <th className="py-2 pr-3">Total Amount</th>
                      <th className="py-2 pr-3">Payment Type</th>
                      <th className="py-2 pr-3">Credit Status</th>
                      <th className="py-2 pr-3">Order Status</th>
                      <th className="py-2 pr-3">Order Date</th>
                      <th className="py-2 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ordersQ.data?.items || []).map((o: {
                      _id: string;
                      poNumber: string;
                      orderNumber: string;
                      retailerName: string;
                      retailerCode: string;
                      wholesalerName: string;
                      wholesalerCode: string;
                      productCount: number;
                      productSummary: string;
                      totalQuantity: number;
                      subtotalPaise: number;
                      taxPaise: number;
                      platformFeePaise: number;
                      totalPaise: number;
                      paymentMode: string;
                      creditStatus: string;
                      isCreditUsed: boolean;
                      status: string;
                      deliveryStatus: string;
                      createdAt: string;
                    }) => (
                      <tr key={o._id} className="border-b border-slate-100 hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3 font-mono font-bold"><button onClick={() => openDetail(o._id)} className="text-blue-700 hover:underline">{o.poNumber}</button></td>
                        <td className="py-2.5 pr-3 font-semibold">{o.retailerName}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">{o.retailerCode}</td>
                        <td className="py-2.5 pr-3 font-semibold">{o.wholesalerName}</td>
                        <td className="py-2.5 pr-3 font-mono text-[11px]">{o.wholesalerCode}</td>
                        <td className="py-2.5 pr-3 max-w-[160px] truncate" title={o.productSummary}>{o.productCount} ({o.productSummary})</td>
                        <td className="py-2.5 pr-3 font-bold">{o.totalQuantity}</td>
                        <td className="py-2.5 pr-3">{formatINR(o.subtotalPaise || 0)}</td>
                        <td className="py-2.5 pr-3">{formatINR(o.taxPaise || 0)}</td>
                        <td className="py-2.5 pr-3 font-bold text-indigo-700">{formatINR(o.platformFeePaise || 0)}</td>
                        <td className="py-2.5 pr-3 font-black">{formatINR(o.totalPaise || 0)}</td>
                        <td className="py-2.5 pr-3">{translatePaymentMode(o.paymentMode, t)}</td>
                        <td className="py-2.5 pr-3"><Badge tone={o.isCreditUsed ? 'amber' : 'slate'}>{o.creditStatus}</Badge></td>
                        <td className="py-2.5 pr-3"><Badge tone={statusTone(o.status)}>{labelStatus(o.status)}</Badge><div className="mt-0.5 text-[10px] text-slate-500"><Truck className="w-3 h-3 inline mr-0.5" />{o.deliveryStatus}</div></td>
                        <td className="py-2.5 pr-3 whitespace-nowrap text-slate-500">{formatDateIST(o.createdAt)}</td>
                        <td className="py-2.5 text-right whitespace-nowrap"><Button size="sm" variant="outline" onClick={() => openDetail(o._id)}><Eye className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.actions.viewDetails')}</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <AdminPagination page={page} totalPages={Math.max(1, Math.ceil((ordersQ.data?.total || 0) / 20))} total={ordersQ.data?.total || 0} onPageChange={setPage} />
            </>
          )}
        </Card>
      )}

      {isCancelled && (cancellationsQ.data?.items || []).length > 0 && (
        <Card className="p-4 space-y-2">
          <h3 className="text-sm font-extrabold">B2B Cancellation Audit Records</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">PO ID</th><th className="py-2 pr-3">Retailer</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Reason</th><th className="py-2 pr-3">Requested By</th><th className="py-2 pr-3">Stock Restored</th><th className="py-2 text-right">Action</th></tr></thead>
              <tbody>
                {(cancellationsQ.data?.items || []).map((c: { _id: string; poNumber: string; retailerName: string; wholesalerName: string; cancellationReason: string; requestedBy: string; stockRestored: boolean }) => (
                  <tr key={c._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold"><button onClick={() => openDetail(c._id)} className="text-blue-700 hover:underline">{c.poNumber}</button></td>
                    <td className="py-2 pr-3">{c.retailerName}</td>
                    <td className="py-2 pr-3">{c.wholesalerName}</td>
                    <td className="py-2 pr-3">{c.cancellationReason}</td>
                    <td className="py-2 pr-3">{c.requestedBy}</td>
                    <td className="py-2 pr-3"><Badge tone={c.stockRestored ? 'green' : 'slate'}>{c.stockRestored ? 'Restored' : 'Pending'}</Badge></td>
                    <td className="py-2 text-right"><Button size="sm" variant="outline" onClick={() => openDetail(c._id)}>{t('admin:b2bOrderMgmt.actions.viewDetails')}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {isReturns && !returnsQ.isError && (
        <Card className="p-4">
          {(returnsQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2bOrderMgmt.emptyReturns')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Return ID</th><th className="py-2 pr-3">Order</th><th className="py-2 pr-3">Retailer</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Reason / Notes</th><th className="py-2 pr-3">Restocked</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Action</th></tr></thead>
                <tbody>
                  {(returnsQ.data?.items || []).map((r: { _id: string; returnNumber: string; orderId: string; orderNumber: string; retailerName: string; wholesalerName: string; notes: string; stockRestored?: boolean; status: string; items?: Array<{ productId: string; name?: string }> }) => (
                    <tr key={r._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><RotateCcw className="w-3.5 h-3.5 inline mr-1 text-amber-600" />{r.returnNumber}</td>
                      <td className="py-2.5 pr-3 font-mono"><button onClick={() => openDetail(r.orderId)} className="text-blue-700 hover:underline">{r.orderNumber}</button></td>
                      <td className="py-2.5 pr-3">{r.retailerName}</td>
                      <td className="py-2.5 pr-3">{r.wholesalerName}</td>
                      <td className="py-2.5 pr-3">{r.notes}</td>
                      <td className="py-2.5 pr-3"><Badge tone={r.stockRestored ? 'green' : 'slate'}>{r.stockRestored ? 'Yes' : 'No'}</Badge></td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(r.status)}>{labelStatus(r.status)}</Badge></td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        {can.returns && ['requested', 'under_review'].includes(r.status) && (
                          <>
                            <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'approve', items: r.items })}>{t('admin:b2bOrderMgmt.actions.approve')}</Button>
                            <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'reject' })}>{t('admin:b2bOrderMgmt.actions.reject')}</Button>
                          </>
                        )}
                        {can.returns && r.status === 'approved' && <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'schedule_pickup' })}>{t('admin:b2bOrderMgmt.actions.schedulePickup')}</Button>}
                        {can.returns && ['approved', 'pickup_scheduled'].includes(r.status) && <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'mark_received', items: r.items })}>{t('admin:b2bOrderMgmt.actions.verifyReceipt')}</Button>}
                        {can.returns && ['approved', 'received'].includes(r.status) && <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'initiate_settlement' })}>{t('admin:b2bOrderMgmt.actions.settleReturn')}</Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {isDisputes && !disputesQ.isError && (
        <Card className="p-4 space-y-3">
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">{t('admin:b2bOrderMgmt.banners.disputeRule')}</p>
          {(disputesQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2bOrderMgmt.emptyDisputes')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b border-slate-200 text-slate-500 text-left"><th className="py-2 pr-3">Dispute ID</th><th className="py-2 pr-3">PO / Order</th><th className="py-2 pr-3">Retailer</th><th className="py-2 pr-3">Wholesaler</th><th className="py-2 pr-3">Category</th><th className="py-2 pr-3">Description</th><th className="py-2 pr-3">Status</th><th className="py-2 pr-3">Assigned</th><th className="py-2 text-right">Action</th></tr></thead>
                <tbody>
                  {(disputesQ.data?.items || []).map((d: { _id: string; disputeRef: string; orderId: string; orderNumber: string; retailerName: string; wholesalerName: string; category: string; description: string; status: string; assignedAdminName?: string }) => (
                    <tr key={d._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><AlertTriangle className="w-3.5 h-3.5 inline mr-1 text-rose-600" />{d.disputeRef}</td>
                      <td className="py-2.5 pr-3 font-mono"><button onClick={() => openDetail(d.orderId)} className="text-blue-700 hover:underline">{d.orderNumber}</button></td>
                      <td className="py-2.5 pr-3">{d.retailerName}</td>
                      <td className="py-2.5 pr-3">{d.wholesalerName}</td>
                      <td className="py-2.5 pr-3">{d.category}</td>
                      <td className="py-2.5 pr-3 max-w-xs truncate">{d.description}</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(d.status)}>{labelStatus(d.status)}</Badge></td>
                      <td className="py-2.5 pr-3">{d.assignedAdminName || 'Unassigned'}</td>
                      <td className="py-2.5 text-right">{can.disputes && <Button size="sm" onClick={() => { setDisputeModal({ disputeId: d._id, disputeRef: d.disputeRef, status: d.status }); setDisputeStatus(d.status); }}><ShieldAlert className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.actions.manageDispute')}</Button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {returnModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{returnModal.returnNumber} — {returnModal.action}</h3>
            {returnModal.action === 'mark_received' && (
              <div className="space-y-2 text-xs">
                <select className="w-full rounded-xl border p-2" value={returnCond} onChange={(e) => setReturnCond(e.target.value as 'sealed_good' | 'opened_good' | 'damaged' | 'expired')}>
                  <option value="sealed_good">Sealed / Resalable</option>
                  <option value="opened_good">Opened / Good</option>
                  <option value="damaged">Damaged (Do Not Restock)</option>
                  <option value="expired">Expired (Do Not Restock)</option>
                </select>
                <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={returnRestock} onChange={(e) => setReturnRestock(e.target.checked)} /><span>Restock verified goods into Wholesaler Inventory</span></label>
              </div>
            )}
            <textarea className="w-full rounded-xl border p-2.5 text-xs" rows={2} placeholder={t('admin:b2bOrderMgmt.modals.reasonLabel')} value={returnNotes} onChange={(e) => setReturnNotes(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setReturnModal(null)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitReturnAction}>{t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}

      {disputeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{disputeModal.disputeRef} — {t('admin:b2bOrderMgmt.actions.manageDispute')}</h3>
            <select className="w-full rounded-xl border p-2 text-xs" value={disputeStatus} onChange={(e) => setDisputeStatus(e.target.value)}>
              {['open', 'under_review', 'awaiting_retailer_response', 'awaiting_wholesaler_response', 'escalated', 'resolved', 'rejected', 'closed'].map((s) => (
                <option key={s} value={s}>{labelStatus(s)}</option>
              ))}
            </select>
            <select className="w-full rounded-xl border p-2 text-xs" value={disputeAssignee} onChange={(e) => setDisputeAssignee(e.target.value)}>
              <option value="">Assign Administrator</option>
              {(disputesQ.data?.staffAdmins || []).map((a: { _id: string; fullName: string; role: string }) => <option key={a._id} value={a._id}>{a.fullName} ({a.role})</option>)}
            </select>
            <input className="w-full rounded-xl border p-2 text-xs" placeholder={t('admin:b2bOrderMgmt.detail.notePlaceholder')} value={disputeInternal} onChange={(e) => setDisputeInternal(e.target.value)} />
            <textarea className="w-full rounded-xl border p-2.5 text-xs" rows={2} placeholder="Resolution reasoning..." value={disputeNotes} onChange={(e) => setDisputeNotes(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setDisputeModal(null)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy} onClick={submitDisputeAction}><CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
    </div>
  );
}
