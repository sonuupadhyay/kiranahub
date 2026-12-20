import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  CreditCard,
  FileText,
  Landmark,
  MapPin,
  Package,
  RefreshCcw,
  RotateCcw,
  ShieldAlert,
  ShoppingBag,
  Store,
  Truck,
  User,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode } from '../../i18n/helpers';
import { useAppStore } from '../../store/useAppStore';

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'delivered':
    case 'paid':
    case 'successful':
    case 'processed':
    case 'approved':
    case 'resolved':
    case 'active':
    case 'received':
    case 'completed':
      return 'green';
    case 'cancelled':
    case 'rejected':
    case 'failed':
    case 'blocked':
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

export function AdminB2cOrderDetailPage({
  orderId,
  backTab = 'b2c-orders-all',
  onNotify,
}: {
  orderId: string;
  backTab?: string;
  onNotify: (msg: string) => void;
}) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);
  const perms = user?.adminPermissions || [];
  const isSuper = user?.activeRole === 'super_admin';

  const can = useMemo(
    () => ({
      updateStatus: isSuper || perms.includes('orders.update_status') || perms.includes('orders.manage'),
      cancel: isSuper || perms.includes('orders.cancel') || perms.includes('orders.manage'),
      returns: isSuper || perms.includes('orders.manage_returns') || perms.includes('orders.manage'),
      refunds: isSuper || perms.includes('orders.manage_refunds'),
      disputes: isSuper || perms.includes('orders.manage_disputes') || perms.includes('orders.manage'),
    }),
    [isSuper, perms]
  );

  const detailQ = useQuery({
    queryKey: ['admin-b2c-order-detail', orderId],
    queryFn: async () => (await api.get(`/admin/b2c-orders/${orderId}`)).data.data,
    staleTime: 10000,
  });

  const [statusModal, setStatusModal] = useState<{ nextStatus: string } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [proofUrl, setProofUrl] = useState('');

  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelRefundInit, setCancelRefundInit] = useState(true);

  const [refundReqModal, setRefundReqModal] = useState(false);
  const [refundReqAmt, setRefundReqAmt] = useState('');
  const [refundReqReason, setRefundReqReason] = useState('');

  const [refundActionModal, setRefundActionModal] = useState<{ refundId: string; refundRef: string; action: string; isManual?: boolean } | null>(null);
  const [refundActionReason, setRefundActionReason] = useState('');
  const [manualRef, setManualRef] = useState('');

  const [returnModal, setReturnModal] = useState<{ returnId: string; returnRef: string; action: string; items?: Array<{ productId: string; name: string }> } | null>(null);
  const [returnReason, setReturnReason] = useState('');
  const [returnCondition, setReturnCondition] = useState<'sealed_good' | 'opened_good' | 'damaged' | 'expired'>('sealed_good');
  const [returnRestock, setReturnRestock] = useState(true);

  const [disputeModal, setDisputeModal] = useState(false);
  const [disputeCategory, setDisputeCategory] = useState('missing_items');
  const [disputeDesc, setDisputeDesc] = useState('');

  const [adminNote, setAdminNote] = useState('');
  const [busy, setBusy] = useState(false);

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-b2c-order-detail', orderId] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-stats'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2c-orders-sidebar-counts'] }),
    ]);
  };

  const labelStatus = (st?: string) => {
    if (!st) return '—';
    return t(`admin:b2cOrderMgmt.statuses.${st}`, { defaultValue: st.replace(/_/g, ' ') });
  };

  const submitStatusUpdate = async () => {
    if (!statusModal || !statusReason.trim()) return;
    setBusy(true);
    try {
      await api.patch(`/admin/b2c-orders/${orderId}/status`, {
        status: statusModal.nextStatus,
        note: statusReason.trim(),
        deliveryPartnerId: partnerId || undefined,
        deliveryOtpVerified: otpVerified || undefined,
        deliveryProofUrl: proofUrl.trim() || undefined,
      });
      onNotify(`${order?.orderNumber}: ${labelStatus(statusModal.nextStatus)}`);
      setStatusModal(null);
      setStatusReason('');
      setOtpVerified(false);
      setProofUrl('');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCancel = async () => {
    if (!cancelReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2c-orders/${orderId}/cancel`, {
        decision: 'approve',
        reason: cancelReason.trim(),
        initiateRefund: cancelRefundInit,
      });
      onNotify(isHindi ? 'ऑर्डर रद्द कर दिया गया और स्टॉक बहाल किया गया' : 'Order cancelled & reserved stock released');
      setCancelModal(false);
      setCancelReason('');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitNote = async () => {
    if (!adminNote.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2c-orders/${orderId}/notes`, { note: adminNote.trim() });
      setAdminNote('');
      onNotify(isHindi ? 'आंतरिक टिप्पणी दर्ज की गई' : 'Internal admin note saved');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitRefundCreate = async () => {
    const amountPaise = toPaiseInput(Number(refundReqAmt || 0));
    if (amountPaise <= 0 || !refundReqReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2c-orders/${orderId}/refunds`, {
        amountPaise,
        reason: refundReqReason.trim(),
        idempotencyKey: `adm_${orderId}_${Date.now()}`,
      });
      setRefundReqModal(false);
      setRefundReqAmt('');
      setRefundReqReason('');
      onNotify(isHindi ? 'रिफंड अनुरोध बनाया गया' : 'Refund request created');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitRefundAction = async () => {
    if (!refundActionModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/b2c-orders/refunds/${refundActionModal.refundId}/action`, {
        action: refundActionModal.action,
        reason: refundActionReason.trim() || undefined,
        notes: refundActionReason.trim() || undefined,
        manualReference: manualRef.trim() || undefined,
      });
      setRefundActionModal(null);
      setRefundActionReason('');
      setManualRef('');
      onNotify(isHindi ? 'रिफंड स्थिति अपडेट हुई' : 'Refund action executed');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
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
      onNotify(isHindi ? 'रिटर्न स्थिति अपडेट हुई' : 'Return request updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDisputeCreate = async () => {
    if (!disputeDesc.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2c-orders/${orderId}/disputes`, {
        category: disputeCategory,
        description: disputeDesc.trim(),
      });
      setDisputeModal(false);
      setDisputeDesc('');
      onNotify(isHindi ? 'विवाद टिकट दर्ज किया गया' : 'Order dispute logged');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return (
      <Card className="p-8 text-center text-xs text-slate-500">
        {isHindi ? 'ऑर्डर विवरण लोड हो रहा है...' : 'Loading complete B2C order record...'}
      </Card>
    );
  }

  if (detailQ.isError || !detailQ.data) {
    return (
      <Card className="p-6 text-center space-y-3 border-rose-200 bg-rose-50/40">
        <p className="text-sm font-bold text-rose-700">{t('admin:b2cOrderMgmt.loadError')}</p>
        <p className="text-xs text-rose-600">{getApiError(detailQ.error)}</p>
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate(`/admin?tab=${backTab}`)}>
            <ArrowLeft className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.actions.backToList')}
          </Button>
          <Button size="sm" onClick={() => detailQ.refetch()}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.retry')}
          </Button>
        </div>
      </Card>
    );
  }

  const d = detailQ.data;
  const order = d.order;
  const customer = d.customer;
  const retailer = d.retailer;
  const items = d.items || [];
  const fin = d.financial || {};
  const pay = d.payment || {};
  const credit = d.credit || {};
  const delivery = d.delivery;
  const allowedNext: string[] = d.allowedNextStatuses || [];

  return (
    <div className="space-y-4">
      {/* Header Bar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate(`/admin?tab=${backTab}`)}>
            <ArrowLeft className="w-4 h-4 mr-1" /> {t('admin:b2cOrderMgmt.actions.backToList')}
          </Button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black font-mono text-slate-900">{order.orderNumber}</h2>
              <Badge tone={statusTone(order.status)}>{labelStatus(order.status)}</Badge>
              <Badge tone={statusTone(order.paymentStatus)}>{labelStatus(order.paymentStatus)}</Badge>
              <Badge tone="slate">{order.orderSource || 'web'}</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatDateIST(order.createdAt)} • {t('admin:b2cOrderMgmt.detail.expectedDelivery')}:{' '}
              {formatDateIST(order.expectedDeliveryAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => detailQ.refetch()}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.refresh')}
          </Button>
          {can.disputes && (
            <Button variant="outline" size="sm" onClick={() => setDisputeModal(true)}>
              <ShieldAlert className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.actions.openDispute')}
            </Button>
          )}
          {can.cancel && !['dispatched', 'out_for_delivery', 'delivered', 'cancelled', 'refunded'].includes(order.status) && (
            <Button variant="outline" size="sm" className="text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => setCancelModal(true)}>
              <Ban className="w-3.5 h-3.5 mr-1" /> {t('admin:b2cOrderMgmt.actions.cancelOrder')}
            </Button>
          )}
        </div>
      </Card>

      {/* Administrative Action Panel */}
      {can.updateStatus && allowedNext.length > 0 && (
        <Card className="p-4 border-blue-200 bg-gradient-to-r from-blue-50/70 via-white to-white space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 text-blue-600" /> {t('admin:b2cOrderMgmt.sections.actionPanel')}
            </h3>
            <p className="text-[11px] text-slate-600">{t('admin:b2cOrderMgmt.banners.deliveryRule')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {allowedNext
              .filter((st) => st !== 'cancelled' && st !== 'rejected' && st !== 'refund_requested' && st !== 'refunded')
              .map((st) => (
                <Button key={st} size="sm" onClick={() => setStatusModal({ nextStatus: st })}>
                  → {labelStatus(st)}
                </Button>
              ))}
          </div>
        </Card>
      )}

      {/* Sections A, B, C Grid */}
      <div className="grid lg:grid-cols-3 gap-4">
        {/* A. Order Information & Timeline */}
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-blue-600" /> {t('admin:b2cOrderMgmt.sections.orderInfo')}
          </h3>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.columns.orderId')}:</span> <p className="font-mono font-bold">{order.orderNumber}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.orderSource')}:</span> <p className="font-semibold">{order.orderSource || 'web'}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.expectedDelivery')}:</span> <p className="font-semibold">{formatDateIST(order.expectedDeliveryAt)}</p></div>
            <div><span className="text-slate-500">Fulfillment:</span> <p className="font-semibold">{order.fulfillmentType}</p></div>
          </div>
          <div className="border-t border-slate-100 pt-2 space-y-1.5 max-h-52 overflow-y-auto">
            {(order.statusHistory || []).map((h: { status: string; timestamp: string; actorName?: string; note?: string }, idx: number) => (
              <div key={idx} className="text-[11px] bg-slate-50 rounded-lg p-2 border border-slate-100">
                <div className="flex items-center justify-between gap-2">
                  <Badge tone={statusTone(h.status)}>{labelStatus(h.status)}</Badge>
                  <span className="text-slate-400">{formatDateIST(h.timestamp)}</span>
                </div>
                {h.note && <p className="text-slate-700 mt-1">{h.note}</p>}
                {h.actorName && <p className="text-slate-400 text-[10px]">By: {h.actorName}</p>}
              </div>
            ))}
          </div>
        </Card>

        {/* B. Customer Information */}
        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <User className="w-4 h-4 text-emerald-600" /> {t('admin:b2cOrderMgmt.sections.customerInfo')}
          </h3>
          <div className="space-y-1.5">
            <p className="font-bold text-sm">
              <button onClick={() => navigate(`/admin/customers/${customer._id}?from=${backTab}`)} className="text-blue-700 hover:underline">
                {customer.fullName}
              </button>
            </p>
            <p><span className="text-slate-500">{t('admin:b2cOrderMgmt.columns.mobile')}:</span> <span className="font-mono font-semibold">{customer.mobile || 'N/A'}</span></p>
            <p><span className="text-slate-500">Email:</span> <span className="font-mono">{customer.email || 'N/A'}</span></p>
            <p><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.accountStatus')}:</span> <Badge tone={statusTone(customer.accountStatus)}>{customer.accountStatus}</Badge></p>
            <div className="pt-2 border-t border-slate-100">
              <p className="text-slate-500 font-semibold flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {t('admin:b2cOrderMgmt.detail.deliveryAddress')}</p>
              <p className="mt-0.5 text-slate-800">{customer.deliveryAddress?.line1 || 'N/A'}</p>
              <p className="text-slate-600">{customer.deliveryAddress?.city}, {customer.deliveryAddress?.state} — <strong className="font-mono">{customer.deliveryAddress?.pincode}</strong></p>
            </div>
          </div>
        </Card>

        {/* C. Retailer Information */}
        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Store className="w-4 h-4 text-indigo-600" /> {t('admin:b2cOrderMgmt.sections.retailerInfo')}
          </h3>
          {retailer ? (
            <div className="space-y-1.5">
              <p className="font-bold text-sm">
                <button onClick={() => navigate(`/admin/retailers/${retailer._id}?from=${backTab}`)} className="text-blue-700 hover:underline">
                  {retailer.name}
                </button>
              </p>
              <p><span className="text-slate-500">ID:</span> <span className="font-mono">{String(retailer._id).slice(-8).toUpperCase()}</span></p>
              <p><span className="text-slate-500">Contact:</span> <span className="font-mono">{retailer.mobile || 'N/A'}</span> ({retailer.ownerName})</p>
              <p><span className="text-slate-500">Email:</span> <span className="font-mono">{retailer.email || 'N/A'}</span></p>
              <p><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.storeAddress')}:</span> {retailer.address}, {retailer.city}, {retailer.state} — <strong className="font-mono">{retailer.pincode}</strong></p>
              <div className="flex gap-1.5 pt-1">
                <Badge tone={statusTone(retailer.approvalStatus)}>{retailer.approvalStatus}</Badge>
                <Badge tone={statusTone(retailer.accountStatus)}>{retailer.accountStatus}</Badge>
              </div>
            </div>
          ) : (
            <p className="text-slate-500">N/A</p>
          )}
        </Card>
      </div>

      {/* D. Product Information */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-extrabold flex items-center gap-2">
          <Package className="w-4 h-4 text-blue-600" /> {t('admin:b2cOrderMgmt.sections.productInfo')}
        </h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left">
                <th className="py-2 pr-3">Product</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.sku')}</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.qty')}</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.unitPrice')}</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.discount')}</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.tax')}</th>
                <th className="py-2 pr-3">{t('admin:b2cOrderMgmt.detail.subtotal')}</th>
                <th className="py-2 text-right">{t('admin:b2cOrderMgmt.detail.lineTotal')}</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it: { productId: string; name: string; imageUrl?: string; sku?: string; packSize?: string; unit?: string; quantity: number; unitPricePaise: number; discountPaise?: number; taxPaise?: number; subtotalPaise?: number; lineTotalPaise: number }, idx: number) => (
                <tr key={`${it.productId}-${idx}`} className="border-b border-slate-100">
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2.5">
                      {it.imageUrl ? (
                        <img src={it.imageUrl} alt={it.name} className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0" />
                      ) : (
                        <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center text-slate-400 shrink-0"><Package className="w-4 h-4" /></div>
                      )}
                      <div>
                        <p className="font-bold text-slate-900">{it.name}</p>
                        <p className="text-[11px] text-slate-500">{it.packSize || it.unit}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono">{it.sku || '—'}</td>
                  <td className="py-2.5 pr-3 font-bold">{it.quantity}</td>
                  <td className="py-2.5 pr-3">{formatINR(it.unitPricePaise || 0)}</td>
                  <td className="py-2.5 pr-3 text-emerald-700">{formatINR(it.discountPaise || 0)}</td>
                  <td className="py-2.5 pr-3">{formatINR(it.taxPaise || 0)}</td>
                  <td className="py-2.5 pr-3">{formatINR(it.subtotalPaise || 0)}</td>
                  <td className="py-2.5 text-right font-black">{formatINR(it.lineTotalPaise || 0)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* E. Financial + F. Payment + G. Credit */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <FileText className="w-4 h-4 text-indigo-600" /> {t('admin:b2cOrderMgmt.sections.financialInfo')}
          </h3>
          <div className="grid grid-cols-2 gap-2">
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.subtotal')}</span><p className="font-bold text-sm">{formatINR(fin.subtotalPaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.discount')}</span><p className="font-bold text-sm text-emerald-700">-{formatINR(fin.discountPaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.deliveryFee')}</span><p className="font-bold text-sm">{formatINR(fin.deliveryFeePaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.tax')}</span><p className="font-bold text-sm">{formatINR(fin.taxPaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-indigo-50/70"><span className="text-indigo-700">{t('admin:b2cOrderMgmt.detail.platformCommission')}</span><p className="font-black text-sm text-indigo-800">{formatINR(fin.platformFeePaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-emerald-50/70"><span className="text-emerald-700">{t('admin:b2cOrderMgmt.detail.retailerPayable')}</span><p className="font-black text-sm text-emerald-800">{formatINR(fin.sellerPayablePaise || 0)}</p></div>
          </div>
          <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-between">
            <span className="font-bold text-blue-900">{t('admin:b2cOrderMgmt.detail.grandTotal')}</span>
            <span className="text-base font-black text-blue-900">{formatINR(fin.totalPaise || 0)}</span>
          </div>
          {(fin.commissionLogs || []).length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1">
              <p className="font-bold text-slate-600">Commission Rule Snapshots:</p>
              {fin.commissionLogs.map((cl: { _id: string; ruleCode?: string; ruleVersion?: number; feeMode?: string; calculatedFeePaise: number; taxOnFeePaise?: number }) => (
                <div key={cl._id} className="text-[11px] flex justify-between text-slate-600">
                  <span>{cl.ruleCode || 'STANDARD'} v{cl.ruleVersion || 1} ({cl.feeMode})</span>
                  <span className="font-bold">{formatINR(cl.calculatedFeePaise)} (Tax: {formatINR(cl.taxOnFeePaise || 0)})</span>
                </div>
              ))}
            </div>
          )}
        </Card>

        <Card className="p-4 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-emerald-600" /> {t('admin:b2cOrderMgmt.sections.paymentInfo')}
            </h3>
            {can.refunds && pay.refundableRemainingPaise > 0 && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setRefundReqAmt(String((pay.refundableRemainingPaise / 100).toFixed(2)));
                  setRefundReqModal(true);
                }}
              >
                {t('admin:b2cOrderMgmt.detail.createRefund')}
              </Button>
            )}
          </div>
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">{t('admin:b2cOrderMgmt.banners.refundRule')}</p>
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.columns.paymentMethod')}:</span> <p className="font-bold">{translatePaymentMode(pay.paymentMode || order.paymentMode, t)}</p></div>
            <div><span className="text-slate-500">Txn / Payment Ref:</span> <p className="font-mono font-bold">{pay.paymentRef || '—'}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.columns.gwRef')}:</span> <p className="font-mono">{pay.gatewayPaymentId || pay.gatewayOrderId || '—'}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.columns.paymentStatus')}:</span> <p><Badge tone={statusTone(pay.paymentStatus)}>{labelStatus(pay.paymentStatus)}</Badge></p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.amountPaid')}:</span> <p className="font-bold text-emerald-700">{formatINR(pay.amountPaidPaise || 0)}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.outstanding')}:</span> <p className="font-bold text-rose-700">{formatINR(pay.outstandingAmountPaise || 0)}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.refundedAmount')}:</span> <p className="font-bold">{formatINR(pay.refundAmountPaise || 0)}</p></div>
            <div><span className="text-slate-500">{t('admin:b2cOrderMgmt.detail.remainingRefundable')}:</span> <p className="font-bold">{formatINR(pay.refundableRemainingPaise || 0)}</p></div>
          </div>

          {(pay.refunds || []).length > 0 && (
            <div className="pt-2 border-t border-slate-100 space-y-1.5">
              <p className="font-bold text-slate-700">Refunds:</p>
              {pay.refunds.map((r: { _id: string; refundRef: string; amountPaise: number; status: string; isManualMode?: boolean; gatewayRefundId?: string; reason: string }) => (
                <div key={r._id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold mr-2">{r.refundRef}</span>
                    <span className="font-black text-rose-700 mr-2">{formatINR(r.amountPaise)}</span>
                    <Badge tone={statusTone(r.status)}>{labelStatus(r.status)}</Badge>
                    {r.gatewayRefundId && <span className="ml-2 text-[10px] font-mono text-slate-500">{r.gatewayRefundId}</span>}
                  </div>
                  {can.refunds && !['successful', 'processed', 'rejected'].includes(r.status) && (
                    <div className="flex gap-1">
                      {['requested', 'under_review'].includes(r.status) && (
                        <>
                          <Button size="sm" onClick={() => setRefundActionModal({ refundId: r._id, refundRef: r.refundRef, action: 'approve', isManual: r.isManualMode })}>
                            {t('admin:b2cOrderMgmt.actions.approve')}
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => setRefundActionModal({ refundId: r._id, refundRef: r.refundRef, action: 'reject' })}>
                            {t('admin:b2cOrderMgmt.actions.reject')}
                          </Button>
                        </>
                      )}
                      {r.status === 'approved' && !r.isManualMode && (
                        <Button size="sm" onClick={() => setRefundActionModal({ refundId: r._id, refundRef: r.refundRef, action: 'process_gateway' })}>
                          {t('admin:b2cOrderMgmt.actions.processGateway')}
                        </Button>
                      )}
                      {r.status === 'approved' && r.isManualMode && (
                        <Button size="sm" onClick={() => setRefundActionModal({ refundId: r._id, refundRef: r.refundRef, action: 'confirm_manual', isManual: true })}>
                          {t('admin:b2cOrderMgmt.actions.confirmManual')}
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {/* G. Strictly Isolated Credit + Delivery Progress */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-3 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Landmark className="w-4 h-4 text-amber-600" /> {t('admin:b2cOrderMgmt.sections.creditInfo')}
          </h3>
          <p className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2">{t('admin:b2cOrderMgmt.banners.creditIsolation')}</p>
          <div className="grid sm:grid-cols-2 gap-2.5">
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <p className="font-bold text-slate-900">{t('admin:b2cOrderMgmt.detail.khataLabel')}</p>
              {credit.shopkeeperKhata ? (
                <>
                  <p>Status: <Badge tone={statusTone(credit.shopkeeperKhata.status)}>{credit.shopkeeperKhata.status}</Badge></p>
                  <p>Limit: <strong>{formatINR(credit.shopkeeperKhata.creditLimitPaise)}</strong></p>
                  <p>Outstanding: <strong className="text-rose-700">{formatINR(credit.shopkeeperKhata.outstandingPaise)}</strong></p>
                  <p>Repayment: <strong>{credit.shopkeeperKhata.repaymentStatus}</strong></p>
                </>
              ) : (
                <p className="text-slate-500">{t('admin:b2cOrderMgmt.detail.noKhata')}</p>
              )}
            </div>
            <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/70 space-y-1">
              <p className="font-bold text-slate-900">{t('admin:b2cOrderMgmt.detail.lenderLabel')}</p>
              {credit.lenderLoan ? (
                <>
                  <p>App #: <span className="font-mono font-bold">{credit.lenderLoan.applicationNumber}</span></p>
                  <p>Status: <Badge tone={statusTone(credit.lenderLoan.approvalStatus)}>{credit.lenderLoan.approvalStatus}</Badge></p>
                  <p>Approved Limit: <strong>{formatINR(credit.lenderLoan.approvedLimitPaise)}</strong></p>
                  <p>Outstanding: <strong className="text-rose-700">{formatINR(credit.lenderLoan.outstandingPaise)}</strong></p>
                </>
              ) : (
                <p className="text-slate-500">{t('admin:b2cOrderMgmt.detail.noLender')}</p>
              )}
            </div>
          </div>
        </Card>

        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <Truck className="w-4 h-4 text-blue-600" /> {t('admin:b2cOrderMgmt.sections.deliveryPanel')}
          </h3>
          {delivery ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-mono font-bold">{delivery.deliveryRef}</span>
                <Badge tone={statusTone(delivery.status)}>{labelStatus(delivery.status)}</Badge>
              </div>
              <p><span className="text-slate-500">Pickup:</span> {delivery.pickupAddress}</p>
              <p><span className="text-slate-500">Drop:</span> {delivery.dropAddress}</p>
              {delivery.deliveryPartnerId?.userId && (
                <p><span className="text-slate-500">Delivery Partner:</span> <strong>{delivery.deliveryPartnerId.userId.fullName}</strong></p>
              )}
              {delivery.proofUrl && (
                <p><span className="text-slate-500">Delivery Proof:</span> <a href={delivery.proofUrl} target="_blank" rel="noreferrer" className="text-blue-600 underline">View Proof</a></p>
              )}
            </div>
          ) : (
            <p className="text-slate-500">No delivery record created yet.</p>
          )}
        </Card>
      </div>

      {/* Returns & Disputes */}
      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-amber-600" /> {t('admin:b2cOrderMgmt.sections.returnsReturns')} ({(d.returns || []).length})
          </h3>
          {(d.returns || []).length === 0 ? (
            <p className="text-slate-500">{t('admin:b2cOrderMgmt.emptyReturns')}</p>
          ) : (
            (d.returns || []).map((ret: { _id: string; returnRef: string; status: string; reason: string; stockRestored: boolean; items: Array<{ productId: string; name: string; quantity: number }> }) => (
              <div key={ret._id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono font-bold">{ret.returnRef}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={ret.stockRestored ? 'green' : 'slate'}>Restocked: {ret.stockRestored ? 'Yes' : 'No'}</Badge>
                    <Badge tone={statusTone(ret.status)}>{labelStatus(ret.status)}</Badge>
                  </div>
                </div>
                <p className="text-slate-700">{ret.reason}</p>
                {can.returns && (
                  <div className="flex flex-wrap gap-1.5">
                    {['requested', 'under_review'].includes(ret.status) && (
                      <>
                        <Button size="sm" onClick={() => setReturnModal({ returnId: ret._id, returnRef: ret.returnRef, action: 'approve', items: ret.items })}>{t('admin:b2cOrderMgmt.actions.approve')}</Button>
                        <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: ret._id, returnRef: ret.returnRef, action: 'reject' })}>{t('admin:b2cOrderMgmt.actions.reject')}</Button>
                      </>
                    )}
                    {ret.status === 'approved' && (
                      <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: ret._id, returnRef: ret.returnRef, action: 'schedule_pickup' })}>{t('admin:b2cOrderMgmt.actions.schedulePickup')}</Button>
                    )}
                    {['approved', 'pickup_scheduled'].includes(ret.status) && (
                      <Button size="sm" onClick={() => setReturnModal({ returnId: ret._id, returnRef: ret.returnRef, action: 'mark_received', items: ret.items })}>{t('admin:b2cOrderMgmt.actions.verifyReceipt')}</Button>
                    )}
                    {['approved', 'received'].includes(ret.status) && (
                      <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: ret._id, returnRef: ret.returnRef, action: 'initiate_refund' })}>{t('admin:b2cOrderMgmt.actions.initiateRefund')}</Button>
                    )}
                  </div>
                )}
              </div>
            ))
          )}
        </Card>

        <Card className="p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-rose-600" /> {t('admin:b2cOrderMgmt.sections.disputesPanel')} ({(d.disputes || []).length})
          </h3>
          {(d.disputes || []).length === 0 ? (
            <p className="text-slate-500">{t('admin:b2cOrderMgmt.emptyDisputes')}</p>
          ) : (
            (d.disputes || []).map((disp: { _id: string; disputeRef: string; category: string; status: string; description: string; resolutionNotes?: string }) => (
              <div key={disp._id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-mono font-bold">{disp.disputeRef} ({disp.category})</span>
                  <Badge tone={statusTone(disp.status)}>{labelStatus(disp.status)}</Badge>
                </div>
                <p className="text-slate-700">{disp.description}</p>
                {disp.resolutionNotes && <p className="text-emerald-700 font-semibold">Resolution: {disp.resolutionNotes}</p>}
              </div>
            ))
          )}
        </Card>
      </div>

      {/* Internal Notes & Audit Logs */}
      <Card className="p-4 space-y-3 text-xs">
        <h3 className="text-sm font-extrabold flex items-center gap-2">
          <Clock className="w-4 h-4 text-slate-600" /> {t('admin:b2cOrderMgmt.sections.notesAudit')}
        </h3>
        <div className="flex gap-2">
          <input
            className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs"
            placeholder={t('admin:b2cOrderMgmt.detail.notePlaceholder')}
            value={adminNote}
            onChange={(e) => setAdminNote(e.target.value)}
          />
          <Button size="sm" disabled={busy || !adminNote.trim()} onClick={submitNote}>
            {t('admin:b2cOrderMgmt.actions.addNote')}
          </Button>
        </div>
        <div className="grid lg:grid-cols-2 gap-3">
          <div className="space-y-1.5">
            {(order.adminNotes || []).map((n: { note: string; authorName?: string; createdAt: string }, i: number) => (
              <div key={i} className="p-2 rounded-lg bg-amber-50/70 border border-amber-200">
                <p className="text-slate-800">{n.note}</p>
                <p className="text-[10px] text-slate-500 mt-0.5">{n.authorName || 'Admin'} • {formatDateIST(n.createdAt)}</p>
              </div>
            ))}
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto">
            {(d.auditLogs || []).map((a: { _id: string; action: string; actorRole?: string; createdAt: string }) => (
              <div key={a._id} className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between">
                <span className="font-mono font-bold text-slate-700">{a.action}</span>
                <span className="text-slate-400">{formatDateIST(a.createdAt)}</span>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* MODALS */}
      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{t('admin:b2cOrderMgmt.modals.confirmTitle')}</h3>
            <p className="text-xs text-slate-600">{t('admin:b2cOrderMgmt.modals.orderLabel')}: <strong className="font-mono">{order.orderNumber}</strong> • → <strong>{labelStatus(statusModal.nextStatus)}</strong></p>
            {(statusModal.nextStatus === 'ready_for_pickup' || statusModal.nextStatus === 'out_for_delivery' || statusModal.nextStatus === 'delivered') && (
              <select className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                <option value="">{t('admin:b2cOrderMgmt.detail.assignPartner')}</option>
                {(d.deliveryPartners || []).map((dp: { _id: string; name: string; vehicleNumber: string }) => (
                  <option key={dp._id} value={dp._id}>{dp.name} ({dp.vehicleNumber})</option>
                ))}
              </select>
            )}
            {statusModal.nextStatus === 'delivered' && (
              <div className="space-y-2 p-2.5 rounded-xl bg-blue-50 border border-blue-100 text-xs">
                <label className="flex items-center gap-2 font-semibold">
                  <input type="checkbox" checked={otpVerified} onChange={(e) => setOtpVerified(e.target.checked)} />
                  <span>{t('admin:b2cOrderMgmt.detail.deliveryOtpConfirm')}</span>
                </label>
                <input className="w-full rounded-lg border border-slate-200 p-2 text-xs bg-white" placeholder={t('admin:b2cOrderMgmt.detail.deliveryProofLabel')} value={proofUrl} onChange={(e) => setProofUrl(e.target.value)} />
              </div>
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !statusReason.trim()} onClick={submitStatusUpdate}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {cancelModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm text-rose-700">{t('admin:b2cOrderMgmt.actions.cancelOrder')} — {order.orderNumber}</h3>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
            <label className="flex items-center gap-2 text-xs font-semibold">
              <input type="checkbox" checked={cancelRefundInit} onChange={(e) => setCancelRefundInit(e.target.checked)} />
              <span>{t('admin:b2cOrderMgmt.actions.initiateRefund')}</span>
            </label>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setCancelModal(false)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || cancelReason.trim().length < 4} onClick={submitCancel}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {refundReqModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{t('admin:b2cOrderMgmt.detail.createRefund')}</h3>
            <input type="number" step="0.01" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={refundReqAmt} onChange={(e) => setRefundReqAmt(e.target.value)} placeholder="INR" />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={refundReqReason} onChange={(e) => setRefundReqReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRefundReqModal(false)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !refundReqReason.trim()} onClick={submitRefundCreate}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {refundActionModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{refundActionModal.refundRef} — {refundActionModal.action}</h3>
            {refundActionModal.action === 'confirm_manual' && (
              <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:b2cOrderMgmt.detail.manualRefLabel')} value={manualRef} onChange={(e) => setManualRef(e.target.value)} />
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2cOrderMgmt.modals.reasonLabel')} value={refundActionReason} onChange={(e) => setRefundActionReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setRefundActionModal(null)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitRefundAction}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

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

      {disputeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm">{t('admin:b2cOrderMgmt.actions.openDispute')} — {order.orderNumber}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={disputeCategory} onChange={(e) => setDisputeCategory(e.target.value)}>
              <option value="missing_items">Missing Items</option>
              <option value="damaged_goods">Damaged Goods</option>
              <option value="wrong_item">Wrong Item</option>
              <option value="delivery_delay">Delivery Delay</option>
              <option value="payment_discrepancy">Payment Discrepancy</option>
              <option value="quality_issue">Quality Issue</option>
              <option value="other">Other</option>
            </select>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:b2cOrderMgmt.detail.disputeDesc')} value={disputeDesc} onChange={(e) => setDisputeDesc(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDisputeModal(false)}>{t('admin:b2cOrderMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || disputeDesc.trim().length < 5} onClick={submitDisputeCreate}>{t('admin:b2cOrderMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
