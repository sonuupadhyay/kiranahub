import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Download,
  Eye,
  RefreshCcw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShoppingBag,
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

export const B2C_ORDER_SIDEBAR_TABS = new Set([
  'b2c-orders-all',
  'b2c-orders-new',
  'b2c-orders-confirmed',
  'b2c-orders-accepted',
  'b2c-orders-processing',
  'b2c-orders-packed',
  'b2c-orders-ready-pickup',
  'b2c-orders-out-for-delivery',
  'b2c-orders-delivered',
  'b2c-orders-cancelled',
  'b2c-orders-returns',
  'b2c-orders-refunds',
  'b2c-orders-disputes',
]);

const TAB_TO_VIEW: Record<string, string> = {
  'b2c-orders-all': 'all',
  'b2c-orders-new': 'new',
  'b2c-orders-confirmed': 'confirmed',
  'b2c-orders-accepted': 'accepted',
  'b2c-orders-processing': 'processing',
  'b2c-orders-packed': 'packed',
  'b2c-orders-ready-pickup': 'ready_for_pickup',
  'b2c-orders-out-for-delivery': 'out_for_delivery',
  'b2c-orders-delivered': 'delivered',
  'b2c-orders-cancelled': 'cancelled',
};

const CHART_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'delivered':
    case 'paid':
    case 'successful':
    case 'processed':
    case 'approved':
    case 'resolved':
    case 'received':
    case 'completed':
      return 'green';
    case 'cancelled':
    case 'rejected':
    case 'failed':
      return 'red';
    case 'pending':
    case 'requested':
    case 'under_review':
    case 'refund_pending':
    case 'refund_requested':
    case 'escalated':
    case 'awaiting_customer_response':
    case 'awaiting_retailer_response':
      return 'amber';
    case 'confirmed':
    case 'accepted':
    case 'processing':
    case 'packed':
    case 'ready_for_pickup':
    case 'dispatched':
    case 'out_for_delivery':
    case 'pickup_scheduled':
    case 'in_transit':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminB2cOrderManagement({ tab, onNotify }: { tab: string; onNotify: (msg: string) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);
  const perms = user?.adminPermissions || [];
  const isSuper = user?.activeRole === 'super_admin';

  const can = useMemo(
    () => ({
      cancel: isSuper || perms.includes('orders.cancel') || perms.includes('orders.manage'),
      returns: isSuper || perms.includes('orders.manage_returns') || perms.includes('orders.manage'),
      refunds: isSuper || perms.includes('orders.manage_refunds'),
      disputes: isSuper || perms.includes('orders.manage_disputes') || perms.includes('orders.manage'),
      exportData: isSuper || perms.includes('orders.export') || perms.includes('orders.manage'),
    }),
    [isSuper, perms]
  );

  const normalizedTab = tab === 'b2c-orders' ? 'b2c-orders-all' : tab;
  const isReturns = normalizedTab === 'b2c-orders-returns';
  const isRefunds = normalizedTab === 'b2c-orders-refunds';
  const isDisputes = normalizedTab === 'b2c-orders-disputes';
  const isCancelled = normalizedTab === 'b2c-orders-cancelled';
  const isDirectory = !isReturns && !isRefunds && !isDisputes;

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [creditStatus, setCreditStatus] = useState('all');
  const [shopId, setShopId] = useState('');
  const [deliveryStatus, setDeliveryStatus] = useState('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState<'createdAt' | 'totalPaise' | 'status'>('createdAt');
  const [sortDir, setSortDir] = useState<'desc' | 'asc'>('desc');
  const [page, setPage] = useState(1);
  const [view3D, setView3D] = useState(true);
  const [busy, setBusy] = useState(false);

  // Action Modals
  const [returnModal, setReturnModal] = useState<{ returnId: string; returnRef: string; action: string; items?: Array<{ productId: string; name: string }> } | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnCondition, setReturnCondition] = useState<'sealed_good' | 'opened_good' | 'damaged' | 'expired'>('sealed_good');
  const [returnRestock, setReturnRestock] = useState(true);

  const [refundModal, setRefundModal] = useState<{ refundId: string; refundRef: string; action: string } | null>(null);
  const [refundReason, setRefundReason] = useState('');
  const [manualRef, setManualRef] = useState('');

  const [disputeModal, setDisputeModal] = useState<{ disputeId: string; disputeRef: string; currentStatus: string } | null>(null);
  const [disputeStatus, setDisputeStatus] = useState('under_review');
  const [disputeAssignee, setDisputeAssignee] = useState('');
  const [disputeNotes, setDisputeNotes] = useState('');
  const [disputeInternalNote, setDisputeInternalNote] = useState('');

  const [cancelReviewModal, setCancelReviewModal] = useState<{ orderId: string; orderNumber: string; decision: 'approve' | 'reject' } | null>(null);
  const [cancelReviewReason, setCancelReviewReason] = useState('');

  const statsQ = useQuery({
    queryKey: ['admin-b2c-orders-stats', fromDate, toDate, shopId],
    queryFn: async () =>
      (
        await api.get('/admin/b2c-orders/stats', {
          params: { from: fromDate || undefined, to: toDate || undefined, shopId: shopId || undefined },
        })
      ).data.data,
    staleTime: 15000,
  });

  const ordersQ = useQuery({
    queryKey: [
      'admin-b2c-orders',
      normalizedTab,
      search,
      statusFilter,
      paymentStatus,
      creditStatus,
      shopId,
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
        await api.get('/admin/b2c-orders', {
          params: {
            view: TAB_TO_VIEW[normalizedTab] || 'all',
            search: search || undefined,
            status: normalizedTab === 'b2c-orders-all' && statusFilter !== 'all' ? statusFilter : undefined,
            paymentStatus: paymentStatus !== 'all' ? paymentStatus : undefined,
            creditStatus: creditStatus !== 'all' ? creditStatus : undefined,
            shopId: shopId || undefined,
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
    queryKey: ['admin-b2c-orders-cancellations', search, page],
    enabled: isCancelled,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (await api.get('/admin/b2c-orders/cancellations', { params: { search: search || undefined, page, limit: 20 } })).data.data,
  });

  const returnsQ = useQuery({
    queryKey: ['admin-b2c-orders-returns', search, statusFilter, page],
    enabled: isReturns,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get('/admin/b2c-orders/returns', {
          params: { search: search || undefined, status: statusFilter !== 'all' ? statusFilter : undefined, page, limit: 20 },
        })
      ).data.data,
  });

  const refundsQ = useQuery({
    queryKey: ['admin-b2c-orders-refunds', search, statusFilter, page],
    enabled: isRefunds,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get('/admin/b2c-orders/refunds', {
          params: { search: search || undefined, status: statusFilter !== 'all' ? statusFilter : undefined, page, limit: 20 },
        })
      ).data.data,
  });

  const disputesQ = useQuery({
    queryKey: ['admin-b2c-orders-disputes', search, statusFilter, page],
    enabled: isDisputes,
    placeholderData: keepPreviousData,
    queryFn: async () =>
      (
        await api.get('/admin/b2c-orders/disputes', {
          params: { search: search || undefined, status: statusFilter !== 'all' ? statusFilter : undefined, page, limit: 20 },
        })
      ).data.data,
  });

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-stats'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-sidebar-counts'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-cancellations'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-returns'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-refunds'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-disputes'] }),
    ]);
  };

  const labelStatus = (st?: string) => {
    if (!st) return '—';
    return t(`admin:b2cOrderMgmt.statuses.${st}`, { defaultValue: st.replace(/_/g, ' ') });
  };

  const openOrderDetail = (orderId: string) => {
    navigate(`/admin/b2c-orders/${orderId}?from=${normalizedTab}`);
  };

  const handleExport = async (format: 'csv' | 'excel') => {
    try {
      const resp = await api.get('/admin/b2c-orders/export', {
        params: {
          view: TAB_TO_VIEW[normalizedTab] || 'all',
          search: search || undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          paymentStatus: paymentStatus !== 'all' ? paymentStatus : undefined,
          creditStatus: creditStatus !== 'all' ? creditStatus : undefined,
          shopId: shopId || undefined,
          from: fromDate || undefined,
          to: toDate || undefined,
          format,
        },
        responseType: 'blob',
      });
      const blob = new Blob([resp.data], { type: format === 'excel' ? 'application/vnd.ms-excel' : 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-b2c-orders.${format === 'excel' ? 'xls' : 'csv'}`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isHindi ? 'ऑर्डर डेटा निर्यात हो गया' : 'B2C orders exported');
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const submitReturnAction = async () => {
    if (!returnModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/b2c-orders/returns/${returnModal.returnId}/action`, {
        action: returnModal.action,
        reason: returnReason.trim() || undefined,
        notes: returnReason.trim() || undefined,
        verifiedItems:
          returnModal.action === 'mark_received' && returnModal.items
            ? returnModal.items.map((it) => ({
                productId: it.productId,
                conditionVerified: returnCondition,
                restockable: returnRestock,
              }))
            : undefined,
      });
      setReturnModal(null);
      setReturnReason('');
      onNotify(isHindi ? 'रिटर्न अनुरोध अपडेट किया गया' : 'Return request updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitRefundAction = async () => {
    if (!refundModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/b2c-orders/refunds/${refundModal.refundId}/action`, {
        action: refundModal.action,
        reason: refundReason.trim() || undefined,
        notes: refundReason.trim() || undefined,
        manualReference: manualRef.trim() || undefined,
      });
      setRefundModal(null);
      setRefundReason('');
      setManualRef('');
      onNotify(isHindi ? 'रिफंड स्थिति अपडेट हो गई' : 'Refund action executed');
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
      await api.put(`/admin/b2c-orders/disputes/${disputeModal.disputeId}/action`, {
        status: disputeStatus,
        assignedTo: disputeAssignee || undefined,
        resolutionNotes: disputeNotes.trim() || undefined,
        internalNote: disputeInternalNote.trim() || undefined,
      });
      setDisputeModal(null);
      setDisputeNotes('');
      setDisputeInternalNote('');
      onNotify(isHindi ? 'विवाद स्थिति अपडेट हो गई' : 'Dispute updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCancelReview = async () => {
    if (!cancelReviewModal || !cancelReviewReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2c-orders/${cancelReviewModal.orderId}/cancel`, {
        decision: cancelReviewModal.decision,
        reason: cancelReviewReason.trim(),
        initiateRefund: true,
      });
      setCancelReviewModal(null);
      setCancelReviewReason('');
      onNotify(isHindi ? 'रद्दीकरण निर्णय सहेजा गया' : 'Cancellation review saved');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const kpis = statsQ.data?.kpis;
  const activeQuery = isReturns ? returnsQ : isRefunds ? refundsQ : isDisputes ? disputesQ : ordersQ;

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-black text-slate-900 flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-blue-600" />
            {t('admin:b2cOrderMgmt.title')} — {t(`admin:modules.${normalizedTab}`, { defaultValue: normalizedTab })}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">{t('admin:b2cOrderMgmt.subtitle')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => refreshAll()}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.refresh')}
          </Button>
          {can.exportData && isDirectory && (
            <>
              <Button variant="outline" size="sm" onClick={() => handleExport('csv')}>
                <Download className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.exportCsv')}
              </Button>
              <Button variant="outline" size="sm" onClick={() => handleExport('excel')}>
                <Download className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.exportExcel')}
              </Button>
            </>
          )}
        </div>
      </Card>

      {/* Dashboard Statistics (All 14 DB KPIs) */}
      {kpis && (normalizedTab === 'b2c-orders-all' || isDirectory) && (
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2.5">
          {[
            { k: t('admin:b2cOrderMgmt.kpis.totalOrders'), v: kpis.totalOrders, cls: 'text-slate-900' },
            { k: t('admin:b2cOrderMgmt.kpis.newOrders'), v: kpis.newOrders, cls: 'text-amber-700' },
            { k: t('admin:b2cOrderMgmt.kpis.confirmedOrders'), v: kpis.confirmedOrders, cls: 'text-blue-700' },
            { k: t('admin:b2cOrderMgmt.kpis.processingOrders'), v: kpis.processingOrders, cls: 'text-blue-700' },
            { k: t('admin:b2cOrderMgmt.kpis.packedOrders'), v: kpis.packedOrders, cls: 'text-indigo-700' },
            { k: t('admin:b2cOrderMgmt.kpis.outForDelivery'), v: kpis.outForDelivery, cls: 'text-blue-700' },
            { k: t('admin:b2cOrderMgmt.kpis.deliveredOrders'), v: kpis.deliveredOrders, cls: 'text-emerald-700' },
            { k: t('admin:b2cOrderMgmt.kpis.cancelledOrders'), v: kpis.cancelledOrders, cls: 'text-rose-700' },
            { k: t('admin:b2cOrderMgmt.kpis.returnRequests'), v: kpis.returnRequests, cls: 'text-amber-700' },
            { k: t('admin:b2cOrderMgmt.kpis.refundRequests'), v: kpis.refundRequests, cls: 'text-rose-700' },
            { k: t('admin:b2cOrderMgmt.kpis.openDisputes'), v: kpis.openDisputes, cls: 'text-rose-700' },
            { k: t('admin:b2cOrderMgmt.kpis.totalOrderValue'), v: formatINR(kpis.totalOrderValuePaise || 0), cls: 'text-slate-900' },
            { k: t('admin:b2cOrderMgmt.kpis.totalCommission'), v: formatINR(kpis.totalCommissionPaise || 0), cls: 'text-indigo-700' },
            { k: t('admin:b2cOrderMgmt.kpis.pendingPayments'), v: formatINR(kpis.pendingPaymentsPaise || 0), cls: 'text-amber-700' },
          ].map((item, idx) => (
            <Card key={idx} className="p-3">
              <p className="text-[11px] text-slate-500 truncate">{item.k}</p>
              <p className={`text-base font-black mt-0.5 ${item.cls}`}>{item.v}</p>
            </Card>
          ))}
        </div>
      )}

      {/* 3D Analytics Strip on All Orders */}
      {normalizedTab === 'b2c-orders-all' && statsQ.data?.charts && (
        <div className="space-y-2">
          <div className="flex justify-end gap-1.5 text-xs">
            <button onClick={() => setView3D(true)} className={`px-3 py-1 rounded-lg font-bold border ${view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
              {t('admin:b2cOrderMgmt.view3d')}
            </button>
            <button onClick={() => setView3D(false)} className={`px-3 py-1 rounded-lg font-bold border ${!view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}>
              {t('admin:b2cOrderMgmt.view2d')}
            </button>
          </div>
          <div className="grid lg:grid-cols-2 gap-4">
            <Card className="p-4">
              <h4 className="font-extrabold text-xs mb-2 flex items-center gap-1.5">
                <BarChart3 className="w-4 h-4 text-blue-600" /> {t('admin:b2cOrderMgmt.charts.dailyTrend')}
              </h4>
              {view3D ? (
                <Bar3DChart data={statsQ.data.charts.dailyTrend || []} xKey="label" series={[{ key: 'valueInr', label: 'Value (₹)', color: '#2563eb' }]} height={220} />
              ) : (
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={statsQ.data.charts.dailyTrend || []}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="label" fontSize={10} />
                      <YAxis fontSize={10} />
                      <Tooltip />
                      <Bar dataKey="valueInr" fill="#2563eb" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
            <Card className="p-4">
              <h4 className="font-extrabold text-xs mb-2">{t('admin:b2cOrderMgmt.charts.statusMix')}</h4>
              {view3D ? (
                <DonutPie3DChart data={statsQ.data.charts.statusBreakdown || []} nameKey="name" valueKey="value" height={220} />
              ) : (
                <div className="h-[220px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={statsQ.data.charts.statusBreakdown || []} dataKey="value" nameKey="name" outerRadius={80}>
                        {(statsQ.data.charts.statusBreakdown || []).map((_: unknown, i: number) => (
                          <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* Search & Filter Toolbar */}
      <Card className="p-3.5 space-y-2.5 text-xs">
        <div className="flex flex-wrap gap-2">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              className="w-full rounded-xl border border-slate-200 pl-8 pr-3 py-2 text-xs"
              placeholder={t('admin:b2cOrderMgmt.searchPlaceholder')}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
            />
          </div>

          {isDirectory && (
            <>
              {normalizedTab === 'b2c-orders-all' && (
                <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
                  <option value="all">{t('admin:b2cOrderMgmt.filters.allStatus')}</option>
                  {['pending', 'confirmed', 'accepted', 'processing', 'packed', 'ready_for_pickup', 'dispatched', 'out_for_delivery', 'delivered', 'cancelled', 'refund_requested', 'refunded'].map((s) => (
                    <option key={s} value={s}>{labelStatus(s)}</option>
                  ))}
                </select>
              )}
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={paymentStatus} onChange={(e) => { setPaymentStatus(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2cOrderMgmt.filters.allPayments')}</option>
                {['pending', 'authorized', 'paid', 'failed', 'refund_pending', 'refunded'].map((s) => (
                  <option key={s} value={s}>{labelStatus(s)}</option>
                ))}
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={creditStatus} onChange={(e) => { setCreditStatus(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2cOrderMgmt.filters.allCredit')}</option>
                <option value="credit_used">{t('admin:b2cOrderMgmt.filters.creditUsed')}</option>
                <option value="khata">{t('admin:b2cOrderMgmt.filters.khata')}</option>
                <option value="lender">{t('admin:b2cOrderMgmt.filters.lender')}</option>
                <option value="no_credit">{t('admin:b2cOrderMgmt.filters.noCredit')}</option>
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={shopId} onChange={(e) => { setShopId(e.target.value); setPage(1); }}>
                <option value="">{t('admin:b2cOrderMgmt.filters.allRetailers')}</option>
                {(statsQ.data?.retailers || []).map((s: { _id: string; name: string }) => (
                  <option key={s._id} value={s._id}>{s.name}</option>
                ))}
              </select>
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={deliveryStatus} onChange={(e) => { setDeliveryStatus(e.target.value); setPage(1); }}>
                <option value="all">{t('admin:b2cOrderMgmt.filters.allDelivery')}</option>
                {['unassigned', 'assigned', 'accepted', 'picked_up', 'in_transit', 'delivered', 'failed'].map((s) => (
                  <option key={s} value={s}>{labelStatus(s)}</option>
                ))}
              </select>
              <input type="date" className="rounded-xl border border-slate-200 px-2.5 py-2" value={fromDate} onChange={(e) => { setFromDate(e.target.value); setPage(1); }} />
              <input type="date" className="rounded-xl border border-slate-200 px-2.5 py-2" value={toDate} onChange={(e) => { setToDate(e.target.value); setPage(1); }} />
              <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={`${sortBy}:${sortDir}`} onChange={(e) => { const [sb, sd] = e.target.value.split(':'); setSortBy(sb as 'createdAt' | 'totalPaise' | 'status'); setSortDir(sd as 'asc' | 'desc'); }}>
                <option value="createdAt:desc">{t('admin:b2cOrderMgmt.filters.sortDate')} ({t('admin:b2cOrderMgmt.filters.desc')})</option>
                <option value="createdAt:asc">{t('admin:b2cOrderMgmt.filters.sortDate')} ({t('admin:b2cOrderMgmt.filters.asc')})</option>
                <option value="totalPaise:desc">{t('admin:b2cOrderMgmt.filters.sortAmount')} ({t('admin:b2cOrderMgmt.filters.desc')})</option>
                <option value="totalPaise:asc">{t('admin:b2cOrderMgmt.filters.sortAmount')} ({t('admin:b2cOrderMgmt.filters.asc')})</option>
                <option value="status:asc">{t('admin:b2cOrderMgmt.filters.sortStatus')}</option>
              </select>
            </>
          )}

          {(isReturns || isRefunds || isDisputes) && (
            <select className="rounded-xl border border-slate-200 px-2.5 py-2" value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
              <option value="all">{t('admin:b2cOrderMgmt.filters.allStatus')}</option>
              {(isReturns
                ? ['requested', 'under_review', 'approved', 'rejected', 'pickup_scheduled', 'received', 'completed']
                : isRefunds
                ? ['requested', 'under_review', 'approved', 'processing', 'successful', 'failed', 'rejected']
                : ['open', 'under_review', 'awaiting_customer_response', 'awaiting_retailer_response', 'escalated', 'resolved', 'rejected', 'closed']
              ).map((s) => (
                <option key={s} value={s}>{labelStatus(s)}</option>
              ))}
            </select>
          )}
        </div>
      </Card>

      {/* Error State */}
      {activeQuery.isError && (
        <Card className="p-6 text-center space-y-2 border-rose-200 bg-rose-50/40">
          <p className="text-sm font-bold text-rose-700">{t('admin:b2cOrderMgmt.loadError')}</p>
          <p className="text-xs text-rose-600">{getApiError(activeQuery.error)}</p>
          <Button size="sm" onClick={() => activeQuery.refetch()}>{t('admin:b2cOrderMgmt.retry')}</Button>
        </Card>
      )}

      {/* DIRECTORY TABLE */}
      {isDirectory && !activeQuery.isError && (
        <Card className="p-4">
          {activeQuery.isLoading ? (
            <p className="py-10 text-center text-xs text-slate-500">Loading...</p>
          ) : (ordersQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2cOrderMgmt.emptyOrders')}</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderId')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.customerName')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.mobile')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.retailer')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.pincode')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.amount')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.commission')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.paymentMethod')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.paymentStatus')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.creditStatus')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderDate')}</th>
                      <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.deliveryStatus')}</th>
                      <th className="py-2 text-right">{t('admin:b2cOrderMgmt.columns.action')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(ordersQ.data?.items || []).map((o: {
                      _id: string;
                      orderNumber: string;
                      customerName: string;
                      customerMobile: string;
                      shopName: string;
                      pincode: string;
                      totalPaise: number;
                      platformFeePaise: number;
                      paymentMode: string;
                      paymentStatus: string;
                      creditStatus: string;
                      isCreditUsed: boolean;
                      status: string;
                      deliveryStatus: string;
                      createdAt: string;
                    }) => (
                      <tr key={o._id} className="border-b border-slate-100 hover:bg-slate-50/70">
                        <td className="py-2.5 pr-3">
                          <button onClick={() => openOrderDetail(o._id)} className="font-mono font-bold text-blue-700 hover:underline">
                            {o.orderNumber}
                          </button>
                          <div className="mt-0.5"><Badge tone={statusTone(o.status)}>{labelStatus(o.status)}</Badge></div>
                        </td>
                        <td className="py-2.5 pr-3 font-semibold">{o.customerName}</td>
                        <td className="py-2.5 pr-3 font-mono">{o.customerMobile || '—'}</td>
                        <td className="py-2.5 pr-3">{o.shopName}</td>
                        <td className="py-2.5 pr-3 font-mono">{o.pincode || '—'}</td>
                        <td className="py-2.5 pr-3 font-black">{formatINR(o.totalPaise || 0)}</td>
                        <td className="py-2.5 pr-3 font-bold text-indigo-700">{formatINR(o.platformFeePaise || 0)}</td>
                        <td className="py-2.5 pr-3">{translatePaymentMode(o.paymentMode, t)}</td>
                        <td className="py-2.5 pr-3"><Badge tone={statusTone(o.paymentStatus)}>{labelStatus(o.paymentStatus)}</Badge></td>
                        <td className="py-2.5 pr-3"><Badge tone={o.isCreditUsed ? 'amber' : 'slate'}>{o.creditStatus}</Badge></td>
                        <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{formatDateIST(o.createdAt)}</td>
                        <td className="py-2.5 pr-3"><Badge tone={statusTone(o.deliveryStatus)}><Truck className="w-3 h-3 inline mr-1" />{labelStatus(o.deliveryStatus)}</Badge></td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                          <Button size="sm" variant="outline" onClick={() => openOrderDetail(o._id)}>
                            <Eye className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.actions.viewOrder')}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <AdminPagination
                page={page}
                totalPages={Math.max(1, Math.ceil((ordersQ.data?.total || 0) / 20))}
                total={ordersQ.data?.total || 0}
                onPageChange={setPage}
              />
            </>
          )}
        </Card>
      )}

      {/* CANCELLATION REVIEW SECTION WHEN ON CANCELLED TAB */}
      {isCancelled && (cancellationsQ.data?.items || []).length > 0 && (
        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold text-slate-900">Cancellation Audit & Review Queue</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderId')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.customerName')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.retailer')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.reason')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.requestedBy')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.statusAtCancel')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.refundEligible')}</th>
                  <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.stockRestored')}</th>
                  <th className="py-2 text-right">{t('admin:b2cOrderMgmt.columns.action')}</th>
                </tr>
              </thead>
              <tbody>
                {(cancellationsQ.data?.items || []).map((c: { _id: string; orderNumber: string; customerName: string; shopName: string; cancellationReason: string; requestedBy: string; statusAtCancellation: string; refundEligible: boolean; stockRestored: boolean; cancellationStatus: string }) => (
                  <tr key={c._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold"><button onClick={() => openOrderDetail(c._id)} className="text-blue-700 hover:underline">{c.orderNumber}</button></td>
                    <td className="py-2 pr-3">{c.customerName}</td>
                    <td className="py-2 pr-3">{c.shopName}</td>
                    <td className="py-2 pr-3">{c.cancellationReason}</td>
                    <td className="py-2 pr-3">{c.requestedBy}</td>
                    <td className="py-2 pr-3"><Badge tone="slate">{c.statusAtCancellation}</Badge></td>
                    <td className="py-2 pr-3"><Badge tone={c.refundEligible ? 'amber' : 'slate'}>{c.refundEligible ? 'Yes' : 'No'}</Badge></td>
                    <td className="py-2 pr-3"><Badge tone={c.stockRestored ? 'green' : 'slate'}>{c.stockRestored ? 'Restored' : 'Pending'}</Badge></td>
                    <td className="py-2 text-right space-x-1">
                      {can.cancel && c.cancellationStatus === 'pending' && (
                        <>
                          <Button size="sm" onClick={() => setCancelReviewModal({ orderId: c._id, orderNumber: c.orderNumber, decision: 'approve' })}>{t('admin:b2cOrderMgmt.actions.approve')}</Button>
                          <Button size="sm" variant="outline" onClick={() => setCancelReviewModal({ orderId: c._id, orderNumber: c.orderNumber, decision: 'reject' })}>{t('admin:b2cOrderMgmt.actions.reject')}</Button>
                        </>
                      )}
                      <Button size="sm" variant="outline" onClick={() => openOrderDetail(c._id)}>{t('admin:b2cOrderMgmt.actions.viewOrder')}</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* RETURNS MANAGEMENT VIEW */}
      {isReturns && !returnsQ.isError && (
        <Card className="p-4">
          {(returnsQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2cOrderMgmt.emptyReturns')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.returnRef')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderId')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.customerName')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.retailer')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.products')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.reason')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.stockRestored')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.returnStatus')}</th>
                    <th className="py-2 text-right">{t('admin:b2cOrderMgmt.columns.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(returnsQ.data?.items || []).map((r: { _id: string; returnRef: string; orderId: string; orderNumber: string; customerName: string; shopName: string; items: Array<{ productId: string; name: string; quantity: number }>; reason: string; stockRestored: boolean; status: string }) => (
                    <tr key={r._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><RotateCcw className="w-3.5 h-3.5 inline mr-1 text-amber-600" />{r.returnRef}</td>
                      <td className="py-2.5 pr-3 font-mono"><button onClick={() => openOrderDetail(r.orderId)} className="text-blue-700 hover:underline">{r.orderNumber}</button></td>
                      <td className="py-2.5 pr-3">{r.customerName}</td>
                      <td className="py-2.5 pr-3">{r.shopName}</td>
                      <td className="py-2.5 pr-3">{(r.items || []).map((it) => `${it.name} ×${it.quantity}`).join(', ')}</td>
                      <td className="py-2.5 pr-3">{r.reason}</td>
                      <td className="py-2.5 pr-3"><Badge tone={r.stockRestored ? 'green' : 'slate'}>{r.stockRestored ? 'Yes' : 'No'}</Badge></td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(r.status)}>{labelStatus(r.status)}</Badge></td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        {can.returns && ['requested', 'under_review'].includes(r.status) && (
                          <>
                            <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnRef: r.returnRef, action: 'approve', items: r.items })}>{t('admin:b2cOrderMgmt.actions.approve')}</Button>
                            <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnRef: r.returnRef, action: 'reject' })}>{t('admin:b2cOrderMgmt.actions.reject')}</Button>
                          </>
                        )}
                        {can.returns && r.status === 'approved' && (
                          <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnRef: r.returnRef, action: 'schedule_pickup' })}>{t('admin:b2cOrderMgmt.actions.schedulePickup')}</Button>
                        )}
                        {can.returns && ['approved', 'pickup_scheduled'].includes(r.status) && (
                          <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnRef: r.returnRef, action: 'mark_received', items: r.items })}>{t('admin:b2cOrderMgmt.actions.verifyReceipt')}</Button>
                        )}
                        {can.returns && ['approved', 'received'].includes(r.status) && (
                          <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnRef: r.returnRef, action: 'initiate_refund' })}>{t('admin:b2cOrderMgmt.actions.initiateRefund')}</Button>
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

      {/* REFUNDS MANAGEMENT VIEW */}
      {isRefunds && !refundsQ.isError && (
        <Card className="p-4 space-y-3">
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">{t('admin:b2cOrderMgmt.banners.refundRule')}</p>
          {(refundsQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2cOrderMgmt.emptyRefunds')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.refundRef')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderId')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.customerName')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.paymentMethod')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.origTxn')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.refundAmount')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.reason')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.refundStatus')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.gwRef')}</th>
                    <th className="py-2 text-right">{t('admin:b2cOrderMgmt.columns.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(refundsQ.data?.items || []).map((r: { _id: string; refundRef: string; orderId: { _id?: string } | string; orderNumber: string; customerName: string; paymentMethod: string; originalTransactionRef: string; amountPaise: number; reason: string; status: string; isManualMode?: boolean; gatewayRefundId?: string }) => {
                    const oid = typeof r.orderId === 'string' ? r.orderId : r.orderId?._id || '';
                    return (
                      <tr key={r._id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3 font-mono font-bold">{r.refundRef}</td>
                        <td className="py-2.5 pr-3 font-mono"><button onClick={() => openOrderDetail(oid)} className="text-blue-700 hover:underline">{r.orderNumber}</button></td>
                        <td className="py-2.5 pr-3">{r.customerName}</td>
                        <td className="py-2.5 pr-3">{translatePaymentMode(r.paymentMethod, t)}</td>
                        <td className="py-2.5 pr-3 font-mono">{r.originalTransactionRef}</td>
                        <td className="py-2.5 pr-3 font-black text-rose-700">{formatINR(r.amountPaise)}</td>
                        <td className="py-2.5 pr-3">{r.reason}</td>
                        <td className="py-2.5 pr-3"><Badge tone={statusTone(r.status)}>{labelStatus(r.status)}</Badge></td>
                        <td className="py-2.5 pr-3 font-mono">{r.gatewayRefundId || '—'}</td>
                        <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                          {can.refunds && ['requested', 'under_review'].includes(r.status) && (
                            <>
                              <Button size="sm" onClick={() => setRefundModal({ refundId: r._id, refundRef: r.refundRef, action: 'approve' })}>{t('admin:b2cOrderMgmt.actions.approve')}</Button>
                              <Button size="sm" variant="outline" onClick={() => setRefundModal({ refundId: r._id, refundRef: r.refundRef, action: 'reject' })}>{t('admin:b2cOrderMgmt.actions.reject')}</Button>
                            </>
                          )}
                          {can.refunds && r.status === 'approved' && !r.isManualMode && (
                            <Button size="sm" onClick={() => setRefundModal({ refundId: r._id, refundRef: r.refundRef, action: 'process_gateway' })}>{t('admin:b2cOrderMgmt.actions.processGateway')}</Button>
                          )}
                          {can.refunds && r.status === 'approved' && r.isManualMode && (
                            <Button size="sm" onClick={() => setRefundModal({ refundId: r._id, refundRef: r.refundRef, action: 'confirm_manual' })}>{t('admin:b2cOrderMgmt.actions.confirmManual')}</Button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* DISPUTES MANAGEMENT VIEW */}
      {isDisputes && !disputesQ.isError && (
        <Card className="p-4 space-y-3">
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">{t('admin:b2cOrderMgmt.banners.disputeRule')}</p>
          {(disputesQ.data?.items || []).length === 0 ? (
            <p className="py-10 text-center text-xs text-slate-500">{t('admin:b2cOrderMgmt.emptyDisputes')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.disputeRef')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.orderId')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.customerName')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.retailer')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.category')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.description')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.disputeStatus')}</th>
                    <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.columns.assignedAdmin')}</th>
                    <th className="py-2 text-right">{t('admin:b2cOrderMgmt.columns.action')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(disputesQ.data?.items || []).map((d: { _id: string; disputeRef: string; orderId: string; orderNumber: string; customerName: string; shopName: string; category: string; description: string; status: string; assignedAdminName?: string }) => (
                    <tr key={d._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><AlertTriangle className="w-3.5 h-3.5 inline mr-1 text-rose-600" />{d.disputeRef}</td>
                      <td className="py-2.5 pr-3 font-mono"><button onClick={() => openOrderDetail(d.orderId)} className="text-blue-700 hover:underline">{d.orderNumber}</button></td>
                      <td className="py-2.5 pr-3">{d.customerName}</td>
                      <td className="py-2.5 pr-3">{d.shopName}</td>
                      <td className="py-2.5 pr-3">{d.category}</td>
                      <td className="py-2.5 pr-3 max-w-xs truncate">{d.description}</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(d.status)}>{labelStatus(d.status)}</Badge></td>
                      <td className="py-2.5 pr-3">{d.assignedAdminName || 'Unassigned'}</td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        {can.disputes && (
                          <Button size="sm" onClick={() => { setDisputeModal({ disputeId: d._id, disputeRef: d.disputeRef, currentStatus: d.status }); setDisputeStatus(d.status); }}>
                            <ShieldAlert className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.actions.manageDispute')}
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

      {/* MODALS */}
      {returnModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{returnModal.returnRef} — {returnModal.action}</h3>
            {returnModal.action === 'mark_received' && (
              <div className="space-y-2 text-xs">
                <label className="font-semibold block">{t('admin:b2cOrderMgmt.detail.conditionLabel')}</label>
                <select className="w-full rounded-xl border border-slate-200 p-2" value={returnCondition} onChange={(e) => setReturnCondition(e.target.value as 'sealed_good' | 'opened_good' | 'damaged' | 'expired')}>
                  <option value="sealed_good">Sealed / Resalable</option>
                  <option value="opened_good">Opened / Good</option>
                  <option value="damaged">Damaged (Do Not Restock)</option>
                  <option value="expired">Expired (Do Not Restock)</option>
                </select>
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={returnRestock} onChange={(e) => setReturnRestock(e.target.checked)} />
                  <span>{t('admin:b2cOrderMgmt.detail.restockLabel')}</span>
                </label>
              </div>
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={returnReason} onChange={(e) => setReturnReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReturnModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitReturnAction}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {refundModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{refundModal.refundRef} — {refundModal.action}</h3>
            {refundModal.action === 'confirm_manual' && (
              <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:b2cOrderMgmt.detail.manualRefLabel')} value={manualRef} onChange={(e) => setManualRef(e.target.value)} />
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={refundReason} onChange={(e) => setRefundReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRefundModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitRefundAction}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {disputeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{disputeModal.disputeRef} — {t('admin:b2cOrderMgmt.actions.manageDispute')}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={disputeStatus} onChange={(e) => setDisputeStatus(e.target.value)}>
              {['open', 'under_review', 'awaiting_customer_response', 'awaiting_retailer_response', 'escalated', 'resolved', 'rejected', 'closed'].map((s) => (
                <option key={s} value={s}>{labelStatus(s)}</option>
              ))}
            </select>
            <select className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={disputeAssignee} onChange={(e) => setDisputeAssignee(e.target.value)}>
              <option value="">{t('admin:b2cOrderMgmt.detail.assignAdminLabel')}</option>
              {(disputesQ.data?.staffAdmins || []).map((a: { _id: string; fullName: string; role: string }) => (
                <option key={a._id} value={a._id}>{a.fullName} ({a.role})</option>
              ))}
            </select>
            <input className="w-full rounded-xl border border-slate-200 p-2 text-xs" placeholder={t('admin:b2cOrderMgmt.detail.notePlaceholder')} value={disputeInternalNote} onChange={(e) => setDisputeInternalNote(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.detail.resolutionNotesLabel')} value={disputeNotes} onChange={(e) => setDisputeNotes(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDisputeModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitDisputeAction}><CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {cancelReviewModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{t('admin:b2cOrderMgmt.actions.reviewCancel')} — {cancelReviewModal.orderNumber}</h3>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={cancelReviewReason} onChange={(e) => setCancelReviewReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCancelReviewModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || cancelReviewReason.trim().length < 4} onClick={submitCancelReview}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
