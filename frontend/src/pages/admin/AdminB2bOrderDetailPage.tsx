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
  Package,
  RefreshCcw,
  RotateCcw,
  ShieldAlert,
  Store,
  Truck,
  Warehouse,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode } from '../../i18n/helpers';
import { useAppStore } from '../../store/useAppStore';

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
    case 'awaiting_retailer_response':
    case 'awaiting_wholesaler_response':
      return 'amber';
    case 'processing':
    case 'packed':
    case 'dispatched':
    case 'out_for_delivery':
    case 'pickup_scheduled':
    case 'in_transit':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminB2bOrderDetailPage({
  orderId,
  backTab = 'b2b-orders-all',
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
      updateStatus: isSuper || perms.includes('b2b_orders.update_status') || perms.includes('b2b_orders.manage'),
      cancel: isSuper || perms.includes('b2b_orders.cancel') || perms.includes('b2b_orders.manage'),
      returns: isSuper || perms.includes('b2b_orders.manage_returns') || perms.includes('b2b_orders.manage'),
      disputes: isSuper || perms.includes('b2b_orders.manage_disputes') || perms.includes('b2b_orders.manage'),
    }),
    [isSuper, perms]
  );

  const detailQ = useQuery({
    queryKey: ['admin-b2b-order-detail', orderId],
    queryFn: async () => (await api.get(`/admin/b2b-orders/${orderId}`)).data.data,
    staleTime: 10000,
  });

  const [acceptModal, setAcceptModal] = useState(false);
  const [acceptDecision, setAcceptDecision] = useState<'accepted' | 'rejected'>('accepted');
  const [wholesalerConfirmed, setWholesalerConfirmed] = useState(true);
  const [acceptRemarks, setAcceptRemarks] = useState('');
  const [expectedDispatch, setExpectedDispatch] = useState('');
  const [partialQtyMap, setPartialQtyMap] = useState<Record<string, number>>({});

  const [statusModal, setStatusModal] = useState<{ nextStatus: string } | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [pkgCount, setPkgCount] = useState('1');
  const [pkgWeight, setPkgWeight] = useState('');
  const [pkgDims, setPkgDims] = useState('');
  const [shipProvider, setShipProvider] = useState('');
  const [trackingNo, setTrackingNo] = useState('');
  const [partnerId, setPartnerId] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [proofUrl, setProofUrl] = useState('');
  const [delivQtyMap, setDelivQtyMap] = useState<Record<string, number>>({});

  const [cancelModal, setCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  const [returnModal, setReturnModal] = useState<{ returnId: string; returnNumber: string; action: string; items?: Array<{ productId: string; name?: string }> } | null>(null);
  const [returnNotes, setReturnNotes] = useState('');
  const [returnCond, setReturnCond] = useState<'sealed_good' | 'opened_good' | 'damaged' | 'expired'>('sealed_good');
  const [returnRestock, setReturnRestock] = useState(true);

  const [disputeModal, setDisputeModal] = useState(false);
  const [disputeCat, setDisputeCat] = useState('short_supply');
  const [disputeDesc, setDisputeDesc] = useState('');

  const [adminNote, setAdminNote] = useState('');
  const [busy, setBusy] = useState(false);

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['admin-b2b-order-detail', orderId] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-stats'] }),
      qc.invalidateQueries({ queryKey: ['admin-b2b-orders-sidebar-counts'] }),
    ]);
  };

  const labelStatus = (st?: string) => {
    if (!st) return '—';
    return t(`admin:b2bOrderMgmt.statuses.${st}`, { defaultValue: st.replace(/_/g, ' ') });
  };

  const submitAcceptance = async () => {
    if (acceptRemarks.trim().length < 3) return;
    setBusy(true);
    try {
      const acceptedItems = items.map((it: { productId: string; quantity: number }) => ({
        productId: String(it.productId),
        acceptedQty: partialQtyMap[String(it.productId)] ?? it.quantity,
      }));
      await api.post(`/admin/b2b-orders/${orderId}/accept`, {
        decision: acceptDecision,
        wholesalerConfirmed,
        remarks: acceptRemarks.trim(),
        expectedDispatchAt: expectedDispatch || undefined,
        acceptedItems,
      });
      setAcceptModal(false);
      setAcceptRemarks('');
      onNotify(isHindi ? 'स्वीकृति निर्णय सहेजा गया' : `Purchase order ${acceptDecision}`);
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async () => {
    if (!statusModal || !statusNote.trim()) return;
    setBusy(true);
    try {
      const deliveredItems =
        statusModal.nextStatus === 'delivered' || statusModal.nextStatus === 'partially_delivered'
          ? items.map((it: { productId: string; quantity: number; acceptedQty?: number; deliveredQty?: number }) => {
              const remaining = Math.max(0, (it.acceptedQty ?? it.quantity) - (it.deliveredQty ?? 0));
              return {
                productId: String(it.productId),
                deliveredQty: delivQtyMap[String(it.productId)] ?? remaining,
              };
            })
          : undefined;
      await api.patch(`/admin/b2b-orders/${orderId}/status`, {
        status: statusModal.nextStatus,
        note: statusNote.trim(),
        packageCount: pkgCount ? Number(pkgCount) : undefined,
        totalWeightKg: pkgWeight ? Number(pkgWeight) : undefined,
        dimensionsCm: pkgDims.trim() || undefined,
        shippingProvider: shipProvider.trim() || undefined,
        trackingNumber: trackingNo.trim() || undefined,
        deliveryPartnerId: partnerId || undefined,
        deliveryOtpVerified: otpVerified || undefined,
        deliveryProofUrl: proofUrl.trim() || undefined,
        deliveredItems,
      });
      setStatusModal(null);
      setStatusNote('');
      setOtpVerified(false);
      setProofUrl('');
      onNotify(`${order.orderNumber}: ${labelStatus(statusModal.nextStatus)}`);
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitCancel = async () => {
    if (cancelReason.trim().length < 4) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2b-orders/${orderId}/cancel`, { decision: 'approve', reason: cancelReason.trim() });
      setCancelModal(false);
      setCancelReason('');
      onNotify(isHindi ? 'परचेज़ ऑर्डर रद्द किया गया' : 'B2B order cancelled & stock released');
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
      onNotify(isHindi ? 'रिटर्न स्थिति अपडेट हुई' : 'B2B return updated');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDisputeCreate = async () => {
    if (disputeDesc.trim().length < 5) return;
    setBusy(true);
    try {
      await api.post(`/admin/b2b-orders/${orderId}/disputes`, { category: disputeCat, description: disputeDesc.trim() });
      setDisputeModal(false);
      setDisputeDesc('');
      onNotify(isHindi ? 'B2B विवाद दर्ज किया गया' : 'B2B dispute opened');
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
      await api.post(`/admin/b2b-orders/${orderId}/notes`, { note: adminNote.trim() });
      setAdminNote('');
      onNotify(isHindi ? 'आंतरिक टिप्पणी सहेजी गई' : 'Internal note saved');
      await refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'परचेज़ ऑर्डर लोड हो रहा है...' : 'Loading B2B purchase order...'}</Card>;
  }

  if (detailQ.isError || !detailQ.data) {
    return (
      <Card className="p-6 text-center space-y-3 border-rose-200 bg-rose-50/40">
        <p className="text-sm font-bold text-rose-700">{t('admin:b2bOrderMgmt.loadError')}</p>
        <p className="text-xs text-rose-600">{getApiError(detailQ.error)}</p>
        <div className="flex justify-center gap-2">
          <Button variant="outline" size="sm" onClick={() => navigate(`/admin?tab=${backTab}`)}>
            <ArrowLeft className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.actions.backToList')}
          </Button>
          <Button size="sm" onClick={() => detailQ.refetch()}>{t('admin:b2bOrderMgmt.retry')}</Button>
        </div>
      </Card>
    );
  }

  const d = detailQ.data;
  const order = d.order;
  const retailer = d.retailer;
  const wholesaler = d.wholesaler;
  const items = d.items || [];
  const fin = d.financial || {};
  const pay = d.payment || {};
  const credit = d.credit || {};
  const fulfillment = order.b2bFulfillment || {};
  const allowedNext: string[] = (d.allowedNextStatuses || []).filter((s: string) => !['cancelled', 'rejected', 'refund_requested', 'refunded'].includes(s));

  return (
    <div className="space-y-4">
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Button variant="outline" size="sm" onClick={() => navigate(`/admin?tab=${backTab}`)}>
            <ArrowLeft className="w-4 h-4 mr-1" /> {t('admin:b2bOrderMgmt.actions.backToList')}
          </Button>
          <div>
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-lg font-black font-mono text-slate-900">{order.poNumber || order.orderNumber}</h2>
              {order.poNumber && order.poNumber !== order.orderNumber && <Badge tone="slate">{order.orderNumber}</Badge>}
              <Badge tone={statusTone(order.status)}>{labelStatus(order.status)}</Badge>
              <Badge tone={statusTone(order.paymentStatus)}>{order.paymentStatus}</Badge>
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatDateIST(order.createdAt)} • {t('admin:b2bOrderMgmt.detail.expectedDelivery')}: {formatDateIST(order.expectedDeliveryAt)}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => detailQ.refetch()}><RefreshCcw className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.refresh')}</Button>
          {can.disputes && <Button variant="outline" size="sm" onClick={() => setDisputeModal(true)}><ShieldAlert className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.actions.openDispute')}</Button>}
          {can.cancel && !['dispatched', 'out_for_delivery', 'partially_delivered', 'delivered', 'cancelled', 'refunded'].includes(order.status) && (
            <Button variant="outline" size="sm" className="text-rose-700 border-rose-200 hover:bg-rose-50" onClick={() => setCancelModal(true)}>
              <Ban className="w-3.5 h-3.5 mr-1" /> {t('admin:b2bOrderMgmt.actions.cancelOrder')}
            </Button>
          )}
        </div>
      </Card>

      {/* Action Panel */}
      {can.updateStatus && (['pending', 'pending_acceptance'].includes(order.status) || allowedNext.length > 0) && (
        <Card className="p-4 border-blue-200 bg-gradient-to-r from-blue-50/70 via-white to-white space-y-2">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <h3 className="text-sm font-extrabold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-blue-600" /> {t('admin:b2bOrderMgmt.sections.actionPanel')}</h3>
            <p className="text-[11px] text-slate-600">{t('admin:b2bOrderMgmt.banners.acceptanceRule')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {['pending', 'pending_acceptance'].includes(order.status) && (
              <Button size="sm" onClick={() => setAcceptModal(true)}>{t('admin:b2bOrderMgmt.actions.recordAcceptance')}</Button>
            )}
            {allowedNext.filter((s) => s !== 'accepted').map((st) => (
              <Button key={st} size="sm" variant={st === 'partially_delivered' ? 'outline' : 'primary'} onClick={() => setStatusModal({ nextStatus: st })}>
                → {labelStatus(st)}
              </Button>
            ))}
          </div>
        </Card>
      )}

      {/* A, B, C Grid */}
      <div className="grid lg:grid-cols-3 gap-4 text-xs">
        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><FileText className="w-4 h-4 text-blue-600" /> {t('admin:b2bOrderMgmt.sections.poInfo')}</h3>
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-slate-500">PO / Order:</span> <p className="font-mono font-bold">{order.orderNumber}</p></div>
            <div><span className="text-slate-500">Source:</span> <p className="font-semibold">{order.orderSource || 'web'}</p></div>
            <div><span className="text-slate-500">{t('admin:b2bOrderMgmt.detail.expectedDispatch')}:</span> <p>{fulfillment.expectedDispatchAt ? formatDateIST(fulfillment.expectedDispatchAt) : '—'}</p></div>
            <div><span className="text-slate-500">{t('admin:b2bOrderMgmt.detail.expectedDelivery')}:</span> <p>{formatDateIST(order.expectedDeliveryAt)}</p></div>
          </div>
          {fulfillment.wholesalerRemarks && <p className="p-2 rounded-lg bg-blue-50 text-blue-900"><strong>Wholesaler Remarks:</strong> {fulfillment.wholesalerRemarks}</p>}
          <div className="border-t border-slate-100 pt-2 space-y-1.5 max-h-48 overflow-y-auto">
            {(order.statusHistory || []).map((h: { status: string; timestamp: string; actorName?: string; note?: string }, i: number) => (
              <div key={i} className="p-2 rounded-lg bg-slate-50 border border-slate-100">
                <div className="flex justify-between"><Badge tone={statusTone(h.status)}>{labelStatus(h.status)}</Badge><span className="text-slate-400">{formatDateIST(h.timestamp)}</span></div>
                {h.note && <p className="mt-1 text-slate-700">{h.note}</p>}
              </div>
            ))}
          </div>
        </Card>

        <Card className="p-4 space-y-2">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><Store className="w-4 h-4 text-emerald-600" /> {t('admin:b2bOrderMgmt.sections.retailerInfo')}</h3>
          <p className="font-bold text-sm">
            {retailer.shopId ? (
              <button onClick={() => navigate(`/admin/retailers/${retailer.shopId}?from=${backTab}`)} className="text-blue-700 hover:underline">{retailer.name}</button>
            ) : (
              retailer.name
            )}
          </p>
          <p><span className="text-slate-500">Store:</span> {retailer.storeName}</p>
          <p><span className="text-slate-500">Mobile:</span> <span className="font-mono font-semibold">{retailer.mobile || 'N/A'}</span></p>
          <p><span className="text-slate-500">Email:</span> <span className="font-mono">{retailer.email || 'N/A'}</span></p>
          <p><span className="text-slate-500">Address:</span> {retailer.address}, {retailer.city}, {retailer.state} — <strong className="font-mono">{retailer.pincode}</strong></p>
          <p><span className="text-slate-500">Status:</span> <Badge tone={statusTone(retailer.accountStatus)}>{retailer.accountStatus}</Badge></p>
        </Card>

        <Card className="p-4 space-y-2">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><Warehouse className="w-4 h-4 text-indigo-600" /> {t('admin:b2bOrderMgmt.sections.wholesalerInfo')}</h3>
          {wholesaler ? (
            <>
              <p className="font-bold text-sm">
                <button onClick={() => navigate(`/admin/wholesalers/${wholesaler._id}?from=${backTab}`)} className="text-blue-700 hover:underline">{wholesaler.companyName}</button>
              </p>
              <p><span className="text-slate-500">Wholesaler ID:</span> <span className="font-mono font-bold">{wholesaler.wholesalerCode}</span></p>
              <p><span className="text-slate-500">Business:</span> {wholesaler.businessName}</p>
              <p><span className="text-slate-500">Mobile:</span> <span className="font-mono font-semibold">{wholesaler.mobile || 'N/A'}</span></p>
              <p><span className="text-slate-500">Warehouse:</span> {wholesaler.warehouseAddress}, {wholesaler.city}, {wholesaler.state} — <strong className="font-mono">{wholesaler.pincode}</strong></p>
              <p><span className="text-slate-500">Status:</span> <Badge tone={statusTone(wholesaler.accountStatus)}>{wholesaler.accountStatus}</Badge></p>
            </>
          ) : (
            <p className="text-slate-500">N/A</p>
          )}
        </Card>
      </div>

      {/* D. Product Details */}
      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-extrabold flex items-center gap-2"><Package className="w-4 h-4 text-blue-600" /> {t('admin:b2bOrderMgmt.sections.productInfo')}</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500 text-left">
                <th className="py-2 pr-3">Product / Brand / Category</th>
                <th className="py-2 pr-3">IDs / SKU</th>
                <th className="py-2 pr-3">Ord / Acc / Pck / Dsp / Del / Ret</th>
                <th className="py-2 pr-3">Wholesale Price</th>
                <th className="py-2 pr-3">GST ({fin.isInterState ? 'IGST' : 'CGST+SGST'})</th>
                <th className="py-2 pr-3">Commission</th>
                <th className="py-2 text-right">Line Total</th>
              </tr>
            </thead>
            <tbody>
              {items.map((it: { productId: string; masterProductId?: string; name: string; brand?: string; categoryName?: string; sku?: string; imageUrl?: string; unit?: string; quantity: number; acceptedQty?: number; packedQty?: number; dispatchedQty?: number; deliveredQty?: number; returnedQty?: number; unitPricePaise: number; gstBps?: number; taxPaise: number; cgstPaise?: number; sgstPaise?: number; igstPaise?: number; commissionPaise?: number; lineTotalPaise: number }, idx: number) => (
                <tr key={`${it.productId}-${idx}`} className="border-b border-slate-100">
                  <td className="py-2.5 pr-3">
                    <div className="flex items-center gap-2">
                      {it.imageUrl ? <img src={it.imageUrl} alt={it.name} className="w-9 h-9 rounded-lg object-cover border border-slate-200 shrink-0" /> : <div className="w-9 h-9 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><Package className="w-4 h-4 text-slate-400" /></div>}
                      <div>
                        <p className="font-bold">{it.name}</p>
                        <p className="text-[11px] text-slate-500">{it.brand} • {it.categoryName} ({it.unit})</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono text-[11px]">
                    <p>SKU: {it.sku}</p>
                    <p className="text-slate-500">SellerProd: {String(it.productId).slice(-6)}</p>
                    {it.masterProductId && <p className="text-indigo-700">Master: {String(it.masterProductId).slice(-6)}</p>}
                  </td>
                  <td className="py-2.5 pr-3 font-mono font-semibold">
                    {it.quantity} / {it.acceptedQty ?? it.quantity} / {it.packedQty ?? 0} / {it.dispatchedQty ?? 0} / <span className="text-emerald-700">{it.deliveredQty ?? 0}</span> / <span className="text-rose-700">{it.returnedQty ?? 0}</span>
                  </td>
                  <td className="py-2.5 pr-3 font-semibold">{formatINR(it.unitPricePaise)}</td>
                  <td className="py-2.5 pr-3">
                    <p className="font-semibold">{((it.gstBps || 0) / 100).toFixed(1)}% ({formatINR(it.taxPaise)})</p>
                    <p className="text-[10px] text-slate-500">{fin.isInterState ? `IGST: ${formatINR(it.igstPaise || 0)}` : `CGST ${formatINR(it.cgstPaise || 0)} + SGST ${formatINR(it.sgstPaise || 0)}`}</p>
                  </td>
                  <td className="py-2.5 pr-3 text-indigo-700 font-bold">{formatINR(it.commissionPaise || 0)}</td>
                  <td className="py-2.5 text-right font-black">{formatINR(it.lineTotalPaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* E. Financial + F. Payment & Credit */}
      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><FileText className="w-4 h-4 text-indigo-600" /> {t('admin:b2bOrderMgmt.sections.financialInfo')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">Subtotal</span><p className="font-bold text-sm">{formatINR(fin.subtotalPaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">Discounts</span><p className="font-bold text-sm text-emerald-700">-{formatINR(fin.discountPaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">Delivery Charges</span><p className="font-bold text-sm">{formatINR(fin.deliveryFeePaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-slate-50"><span className="text-slate-500">{fin.isInterState ? 'IGST (Inter-State)' : 'CGST + SGST (Intra-State)'}</span><p className="font-bold text-sm">{fin.isInterState ? formatINR(fin.igstPaise || 0) : `${formatINR(fin.cgstPaise || 0)} + ${formatINR(fin.sgstPaise || 0)}`}</p></div>
            <div className="p-2 rounded-lg bg-indigo-50/70"><span className="text-indigo-700">Commission</span><p className="font-black text-sm text-indigo-800">{formatINR(fin.platformFeePaise || 0)}</p></div>
            <div className="p-2 rounded-lg bg-emerald-50/70"><span className="text-emerald-700">Wholesaler Payable</span><p className="font-black text-sm text-emerald-800">{formatINR(fin.sellerPayablePaise || 0)}</p></div>
          </div>
          <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-100 flex justify-between font-black text-blue-900 text-sm">
            <span>Grand Total</span><span>{formatINR(fin.totalPaise || 0)}</span>
          </div>
        </Card>

        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><CreditCard className="w-4 h-4 text-emerald-600" /> {t('admin:b2bOrderMgmt.sections.paymentCreditInfo')}</h3>
          <div className="grid grid-cols-2 gap-2">
            <div><span className="text-slate-500">Payment Mode:</span> <p className="font-bold">{translatePaymentMode(pay.paymentMode, t)}</p></div>
            <div><span className="text-slate-500">Status:</span> <p><Badge tone={statusTone(pay.paymentStatus)}>{pay.paymentStatus}</Badge></p></div>
            <div><span className="text-slate-500">Paid:</span> <p className="font-bold text-emerald-700">{formatINR(pay.amountPaidPaise || 0)}</p></div>
            <div><span className="text-slate-500">Outstanding:</span> <p className="font-bold text-rose-700">{formatINR(pay.outstandingAmountPaise || 0)}</p></div>
          </div>
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/60 space-y-1">
            <p className="font-bold text-amber-900 flex items-center gap-1"><Landmark className="w-3.5 h-3.5" /> {t('admin:b2bOrderMgmt.detail.supplierCreditLabel')}</p>
            {credit.supplierCredit ? (
              <p className="text-slate-700">Limit: <strong>{formatINR(credit.supplierCredit.creditLimitPaise)}</strong> • Outstanding: <strong className="text-rose-700">{formatINR(credit.supplierCredit.outstandingPaise)}</strong> ({credit.supplierCredit.status})</p>
            ) : (
              <p className="text-slate-500">{t('admin:b2bOrderMgmt.detail.noSupplierCredit')}</p>
            )}
          </div>
        </Card>
      </div>

      {/* Packing, Multi-Batch Dispatches, Delivery + Returns + Disputes */}
      <div className="grid lg:grid-cols-2 gap-4 text-xs">
        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><Truck className="w-4 h-4 text-blue-600" /> {t('admin:b2bOrderMgmt.sections.logisticsInfo')}</h3>
          {fulfillment.packing && (
            <p className="p-2 rounded-lg bg-slate-50 border border-slate-100"><strong>Packing:</strong> {fulfillment.packing.packageCount} pkg(s){fulfillment.packing.totalWeightKg ? `, ${fulfillment.packing.totalWeightKg} kg` : ''}{fulfillment.packing.dimensionsCm ? ` (${fulfillment.packing.dimensionsCm})` : ''}</p>
          )}
          {(fulfillment.dispatches || []).map((dp: { dispatchId: string; trackingNumber?: string; shippingProvider?: string; dispatchedAt: string; status: string }, idx: number) => (
            <div key={idx} className="p-2 rounded-lg bg-blue-50/60 border border-blue-100 flex justify-between">
              <span className="font-mono font-bold">{dp.dispatchId} ({dp.shippingProvider}) • {dp.trackingNumber}</span>
              <Badge tone="blue">{dp.status}</Badge>
            </div>
          ))}
          {d.delivery && (
            <p><span className="text-slate-500">Delivery Ref:</span> <span className="font-mono font-bold">{d.delivery.deliveryRef}</span> • <Badge tone={statusTone(d.delivery.status)}>{d.delivery.status}</Badge></p>
          )}
        </Card>

        <Card className="p-4 space-y-2.5">
          <h3 className="text-sm font-extrabold flex items-center gap-2"><RotateCcw className="w-4 h-4 text-amber-600" /> {t('admin:b2bOrderMgmt.sections.returnsDisputes')}</h3>
          {(d.returns || []).map((r: { _id: string; returnNumber: string; status: string; notes: string; stockRestored?: boolean; items?: Array<{ productId: string; name?: string }> }) => (
            <div key={r._id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 space-y-1.5">
              <div className="flex justify-between"><span className="font-mono font-bold">{r.returnNumber}</span><div className="flex gap-1"><Badge tone={r.stockRestored ? 'green' : 'slate'}>Restocked: {r.stockRestored ? 'Yes' : 'No'}</Badge><Badge tone={statusTone(r.status)}>{labelStatus(r.status)}</Badge></div></div>
              <p>{r.notes}</p>
              {can.returns && (
                <div className="flex flex-wrap gap-1">
                  {['requested', 'under_review'].includes(r.status) && <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'approve', items: r.items })}>{t('admin:b2bOrderMgmt.actions.approve')}</Button>}
                  {r.status === 'approved' && <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'schedule_pickup' })}>{t('admin:b2bOrderMgmt.actions.schedulePickup')}</Button>}
                  {['approved', 'pickup_scheduled'].includes(r.status) && <Button size="sm" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'mark_received', items: r.items })}>{t('admin:b2bOrderMgmt.actions.verifyReceipt')}</Button>}
                  {['approved', 'received'].includes(r.status) && <Button size="sm" variant="outline" onClick={() => setReturnModal({ returnId: r._id, returnNumber: r.returnNumber, action: 'initiate_settlement' })}>{t('admin:b2bOrderMgmt.actions.settleReturn')}</Button>}
                </div>
              )}
            </div>
          ))}
          {(d.disputes || []).map((disp: { _id: string; disputeRef: string; status: string; description: string }) => (
            <div key={disp._id} className="p-2 rounded-lg bg-rose-50/50 border border-rose-200 flex justify-between">
              <span><AlertTriangle className="w-3.5 h-3.5 inline mr-1 text-rose-600" /><strong className="font-mono">{disp.disputeRef}</strong>: {disp.description}</span>
              <Badge tone={statusTone(disp.status)}>{labelStatus(disp.status)}</Badge>
            </div>
          ))}
        </Card>
      </div>

      {/* Admin Notes & Audit */}
      <Card className="p-4 space-y-2.5 text-xs">
        <h3 className="text-sm font-extrabold flex items-center gap-2"><Clock className="w-4 h-4 text-slate-600" /> {t('admin:b2bOrderMgmt.sections.notesAudit')}</h3>
        <div className="flex gap-2">
          <input className="flex-1 rounded-xl border border-slate-200 px-3 py-2 text-xs" placeholder={t('admin:b2bOrderMgmt.detail.notePlaceholder')} value={adminNote} onChange={(e) => setAdminNote(e.target.value)} />
          <Button size="sm" disabled={busy || !adminNote.trim()} onClick={submitNote}>{t('admin:b2bOrderMgmt.actions.addNote')}</Button>
        </div>
        {(order.adminNotes || []).map((n: { note: string; authorName?: string; createdAt: string }, i: number) => (
          <div key={i} className="p-2 rounded-lg bg-amber-50/70 border border-amber-200"><p>{n.note}</p><p className="text-[10px] text-slate-500">{n.authorName} • {formatDateIST(n.createdAt)}</p></div>
        ))}
      </Card>

      {/* MODALS */}
      {acceptModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <h3 className="font-extrabold text-sm">{t('admin:b2bOrderMgmt.actions.recordAcceptance')} — {order.orderNumber}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={acceptDecision} onChange={(e) => setAcceptDecision(e.target.value as 'accepted' | 'rejected')}>
              <option value="accepted">Accept (Full or Partial Quantities)</option>
              <option value="rejected">Reject Purchase Order</option>
            </select>
            {acceptDecision === 'accepted' && (
              <div className="space-y-2 text-xs">
                <label className="flex items-center gap-2 font-semibold bg-blue-50 p-2 rounded-lg">
                  <input type="checkbox" checked={wholesalerConfirmed} onChange={(e) => setWholesalerConfirmed(e.target.checked)} />
                  <span>{t('admin:b2bOrderMgmt.detail.wholesalerConfirmCheck')}</span>
                </label>
                {items.map((it: { productId: string; name: string; quantity: number }) => (
                  <div key={it.productId} className="flex items-center justify-between gap-2">
                    <span className="truncate">{it.name} (Ordered: {it.quantity})</span>
                    <input type="number" min={0} max={it.quantity} className="w-24 rounded-lg border border-slate-200 p-1.5 text-xs" value={partialQtyMap[String(it.productId)] ?? it.quantity} onChange={(e) => setPartialQtyMap((p) => ({ ...p, [String(it.productId)]: Number(e.target.value) }))} />
                  </div>
                ))}
                <input type="date" className="w-full rounded-xl border border-slate-200 p-2 text-xs" value={expectedDispatch} onChange={(e) => setExpectedDispatch(e.target.value)} />
              </div>
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2bOrderMgmt.modals.reasonLabel')} value={acceptRemarks} onChange={(e) => setAcceptRemarks(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setAcceptModal(false)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy || acceptRemarks.trim().length < 3} onClick={submitAcceptance}>{t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}

      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <h3 className="font-extrabold text-sm">{order.orderNumber} → {labelStatus(statusModal.nextStatus)}</h3>
            {statusModal.nextStatus === 'packed' && (
              <div className="grid grid-cols-3 gap-2 text-xs">
                <input className="rounded-lg border p-2" type="number" placeholder="Packages" value={pkgCount} onChange={(e) => setPkgCount(e.target.value)} />
                <input className="rounded-lg border p-2" type="number" placeholder="Weight (kg)" value={pkgWeight} onChange={(e) => setPkgWeight(e.target.value)} />
                <input className="rounded-lg border p-2" placeholder="Dimensions" value={pkgDims} onChange={(e) => setPkgDims(e.target.value)} />
              </div>
            )}
            {statusModal.nextStatus === 'dispatched' && (
              <div className="space-y-2 text-xs">
                <input className="w-full rounded-lg border p-2" placeholder="Shipping Provider / Transport" value={shipProvider} onChange={(e) => setShipProvider(e.target.value)} />
                <input className="w-full rounded-lg border p-2" placeholder="Tracking Number" value={trackingNo} onChange={(e) => setTrackingNo(e.target.value)} />
                <select className="w-full rounded-lg border p-2" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
                  <option value="">Assign Delivery Partner (Optional)</option>
                  {(d.deliveryPartners || []).map((dp: { _id: string; name: string; vehicleNumber: string }) => <option key={dp._id} value={dp._id}>{dp.name} ({dp.vehicleNumber})</option>)}
                </select>
              </div>
            )}
            {(statusModal.nextStatus === 'delivered' || statusModal.nextStatus === 'partially_delivered') && (
              <div className="space-y-2 text-xs bg-blue-50 p-3 rounded-xl border border-blue-100">
                <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={otpVerified} onChange={(e) => setOtpVerified(e.target.checked)} /><span>{t('admin:b2bOrderMgmt.detail.deliveryOtpConfirm')}</span></label>
                <input className="w-full rounded-lg border p-2 bg-white" placeholder="Delivery Proof URL" value={proofUrl} onChange={(e) => setProofUrl(e.target.value)} />
                {items.map((it: { productId: string; name: string; quantity: number; acceptedQty?: number; deliveredQty?: number }) => {
                  const remaining = Math.max(0, (it.acceptedQty ?? it.quantity) - (it.deliveredQty ?? 0));
                  return (
                    <div key={it.productId} className="flex items-center justify-between gap-2">
                      <span className="truncate">{it.name} (Remaining: {remaining})</span>
                      <input type="number" min={0} max={remaining} className="w-24 rounded-lg border p-1.5 bg-white" value={delivQtyMap[String(it.productId)] ?? remaining} onChange={(e) => setDelivQtyMap((p) => ({ ...p, [String(it.productId)]: Number(e.target.value) }))} />
                    </div>
                  );
                })}
              </div>
            )}
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:b2bOrderMgmt.modals.reasonLabel')} value={statusNote} onChange={(e) => setStatusNote(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy || !statusNote.trim()} onClick={submitStatus}>{t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}

      {cancelModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-sm text-rose-700">{t('admin:b2bOrderMgmt.actions.cancelOrder')} — {order.orderNumber}</h3>
            <textarea className="w-full rounded-xl border p-2.5 text-xs" rows={3} placeholder={t('admin:b2bOrderMgmt.modals.reasonLabel')} value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setCancelModal(false)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy || cancelReason.trim().length < 4} onClick={submitCancel}>{t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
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
            <h3 className="font-extrabold text-sm">{t('admin:b2bOrderMgmt.actions.openDispute')} — {order.orderNumber}</h3>
            <select className="w-full rounded-xl border p-2 text-xs" value={disputeCat} onChange={(e) => setDisputeCat(e.target.value)}>
              <option value="short_supply">Short Supply</option>
              <option value="damaged_goods">Damaged Goods</option>
              <option value="wrong_item">Wrong Item</option>
              <option value="pricing_gst_discrepancy">Pricing / GST Discrepancy</option>
              <option value="delivery_delay">Delivery Delay</option>
              <option value="payment_credit_dispute">Payment / Credit Dispute</option>
              <option value="quality_issue">Quality Issue</option>
            </select>
            <textarea className="w-full rounded-xl border p-2.5 text-xs" rows={3} placeholder="Dispute description..." value={disputeDesc} onChange={(e) => setDisputeDesc(e.target.value)} />
            <div className="flex justify-end gap-2"><Button variant="outline" size="sm" onClick={() => setDisputeModal(false)}>{t('admin:b2bOrderMgmt.modals.cancel')}</Button><Button size="sm" disabled={busy || disputeDesc.trim().length < 5} onClick={submitDisputeCreate}>{t('admin:b2bOrderMgmt.modals.submit')}</Button></div>
          </Card>
        </div>
      )}
    </div>
  );
}
