import React from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CheckCircle2, Clock, MapPin, Package, Printer, Store, Truck } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState, StatusPill } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatus } from '../../i18n/helpers';

const TRACK_STAGES = [
  { key: 'pending', labelEn: 'Order Placed', labelHi: 'ऑर्डर दर्ज' },
  { key: 'confirmed', labelEn: 'Confirmed', labelHi: 'पुष्टि हुई' },
  { key: 'accepted', labelEn: 'Accepted', labelHi: 'स्वीकृत' },
  { key: 'processing', labelEn: 'Processing', labelHi: 'प्रोसेसिंग' },
  { key: 'packed', labelEn: 'Packed', labelHi: 'पैक किया गया' },
  { key: 'dispatched', labelEn: 'Dispatched', labelHi: 'डिस्पैच' },
  { key: 'out_for_delivery', labelEn: 'Out for Delivery', labelHi: 'डिलीवरी हेतु निकला' },
  { key: 'delivered', labelEn: 'Delivered', labelHi: 'डिलीवर हुआ' },
];

export function OrderTrackingPage() {
  const { id } = useParams();
  const { isHindi, t } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAppStore();

  const listQ = useQuery({
    queryKey: ['my-orders-track'],
    queryFn: async () => (await api.get('/orders/my?orderType=b2c')).data.data,
    enabled: Boolean(user) && !id,
  });

  const detailQ = useQuery({
    queryKey: ['order-track-detail', id],
    queryFn: async () => (await api.get(`/orders/${id}`)).data.data,
    enabled: Boolean(user) && Boolean(id),
    refetchInterval: 15_000,
  });

  if (!user) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12 text-center">
        <Card className="p-8 space-y-3">
          <Truck className="w-10 h-10 text-blue-600 mx-auto" />
          <h1 className="text-xl font-extrabold text-slate-900">
            {isHindi ? 'ऑर्डर ट्रैक करने के लिए साइन इन करें' : 'Sign in to track your orders'}
          </h1>
          <Button onClick={() => navigate('/login')}>{t('common:nav.login')}</Button>
        </Card>
      </div>
    );
  }

  if (!id) {
    const orders = listQ.data?.items || [];
    return (
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-black text-slate-900">
              {isHindi ? 'लाइव ऑर्डर ट्रैकिंग' : 'Live Order Tracking'}
            </h1>
            <p className="text-xs text-slate-500">
              {isHindi ? 'वास्तविक समय स्थिति देखने के लिए कोई ऑर्डर चुनें' : 'Select any order to view live retailer & delivery progress'}
            </p>
          </div>
          <Link to="/dashboard/customer?tab=orders" className="text-xs font-bold text-blue-600 hover:underline">
            {isHindi ? 'सभी ऑर्डर देखें →' : 'View All Orders →'}
          </Link>
        </div>

        {orders.length === 0 ? (
          <EmptyState
            title={isHindi ? 'अभी कोई ऑर्डर नहीं है' : 'No orders to track yet'}
            description={isHindi ? 'ताज़ा किराना ऑर्डर करने के लिए मार्केटप्लेस देखें।' : 'Browse local Kirana stores to place your first order.'}
            action={<Button onClick={() => navigate('/marketplace')}>{isHindi ? 'खरीदारी करें' : 'Browse Groceries'}</Button>}
          />
        ) : (
          <div className="space-y-3">
            {orders.map((o: { _id: string; orderNumber: string; status: string; totalPaise: number; createdAt: string; items: Array<{ name: string; quantity: number }> }) => (
              <Card key={o._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-extrabold text-sm text-slate-900">{o.orderNumber}</div>
                  <div className="text-xs text-slate-500">
                    {formatDateIST(o.createdAt)} • {o.items?.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusPill status={o.status} />
                  <span className="font-black text-sm">{formatINR(o.totalPaise)}</span>
                  <Button size="sm" onClick={() => navigate(`/orders/${o._id}`)}>
                    {isHindi ? 'ट्रैक करें' : 'Track'}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (detailQ.isLoading) {
    return <div className="max-w-5xl mx-auto p-8 text-sm">{t('common:states.loading')}</div>;
  }

  const order = detailQ.data?.order;
  const delivery = detailQ.data?.delivery;
  const shop = detailQ.data?.shop;

  if (!order) {
    return (
      <EmptyState
        title={isHindi ? 'ऑर्डर नहीं मिला' : 'Order not found'}
        description={isHindi ? 'कृपया अपने ऑर्डर इतिहास से पुनः जांचें।' : 'Please check your order history and try again.'}
      />
    );
  }

  const historyMap = new Map<string, { timestamp: string; note?: string }>(
    (order.statusHistory || []).map((h: { status: string; timestamp: string; note?: string }) => [h.status, h])
  );
  const currentStageIdx = TRACK_STAGES.findIndex((s) => s.key === order.status);
  const isTerminalIssue = ['cancelled', 'rejected', 'refund_requested', 'refunded'].includes(order.status);

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => navigate('/dashboard/customer?tab=orders')}
          className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 hover:text-blue-700"
        >
          <ArrowLeft className="w-4 h-4" /> {isHindi ? 'मेरे ऑर्डर पर वापस जाएँ' : 'Back to My Orders'}
        </button>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'इनवॉइस प्रिंट करें' : 'Print Invoice'}
          </Button>
          {order.status === 'delivered' && (
            <Button
              size="sm"
              variant="secondary"
              onClick={async () => {
                const reason = window.prompt(isHindi ? 'रिफंड / रिटर्न कारण लिखें:' : 'Reason for return/refund request:');
                if (!reason || reason.trim().length < 5) return;
                try {
                  await api.post(`/orders/${order._id}/return-request`, { reason });
                  await qc.invalidateQueries({ queryKey: ['order-track-detail', id] });
                } catch (e) {
                  alert(getApiError(e));
                }
              }}
            >
              {isHindi ? 'रिटर्न / रिफंड अनुरोध' : 'Request Return / Refund'}
            </Button>
          )}
        </div>
      </div>

      <Card className="p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div>
            <span className="text-[11px] font-bold uppercase text-blue-700">
              {order.invoiceNumber || order.orderNumber}
            </span>
            <h1 className="text-2xl font-black text-slate-900">{order.orderNumber}</h1>
            <p className="text-xs text-slate-500 mt-0.5">
              {formatDateIST(order.createdAt)} • {translatePaymentMode(order.paymentMode, t)} • {translateStatus(order.paymentStatus, t)}
              {order.deliverySlot ? ` • Slot: ${order.deliverySlot}` : ''}
            </p>
          </div>
          <div className="text-right">
            <StatusPill status={order.status} />
            <div className="text-2xl font-black text-slate-900 mt-1">{formatINR(order.totalPaise)}</div>
          </div>
        </div>

        {/* 8-Stage Visual Order Timeline */}
        {isTerminalIssue ? (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-900 font-bold">
            {isHindi ? 'ऑर्डर स्थिति:' : 'Order Status:'} {translateStatus(order.status, t)}{' '}
            {order.cancellationReason ? `— ${order.cancellationReason}` : ''}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {TRACK_STAGES.map((st, idx) => {
              const hist = historyMap.get(st.key);
              const reached = Boolean(hist) || (currentStageIdx >= 0 && idx <= currentStageIdx);
              return (
                <div
                  key={st.key}
                  className={`p-3 rounded-xl border text-center space-y-1 ${
                    reached ? 'bg-blue-50 border-blue-300 text-blue-950' : 'bg-slate-50 border-slate-200 text-slate-400'
                  }`}
                >
                  <div className="flex justify-center">
                    {reached ? (
                      <CheckCircle2 className="w-4 h-4 text-blue-600" />
                    ) : (
                      <Clock className="w-4 h-4 text-slate-300" />
                    )}
                  </div>
                  <div className="text-[11px] font-extrabold leading-tight">{isHindi ? st.labelHi : st.labelEn}</div>
                  {hist?.timestamp && (
                    <div className="text-[9px] text-slate-500">{formatDateIST(hist.timestamp)}</div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <Store className="w-4 h-4 text-blue-600" /> {isHindi ? 'किराना स्टोर' : 'Retailer'}
            </div>
            <p className="font-bold text-slate-800">{shop?.name || 'Local Kirana Store'}</p>
            <p className="text-slate-500">{shop?.address}</p>
            {shop?.mobile && <p className="text-slate-500">+91 {shop.mobile}</p>}
          </div>

          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-blue-600" /> {isHindi ? 'डिलीवरी पता' : 'Delivery Address'}
            </div>
            <p className="font-bold text-slate-800">{order.deliveryAddress?.recipientName}</p>
            <p className="text-slate-500">
              {order.deliveryAddress?.line1}, {order.deliveryAddress?.city} ({order.deliveryAddress?.pincode})
            </p>
            {order.deliveryInstructions && (
              <p className="text-blue-700 font-semibold">{order.deliveryInstructions}</p>
            )}
          </div>

          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <Truck className="w-4 h-4 text-blue-600" /> {isHindi ? 'डिलीवरी स्थिति' : 'Delivery & Dispatch'}
            </div>
            <p className="text-slate-700">
              Ref: <strong>{delivery?.deliveryRef || 'Pending assignment'}</strong>
            </p>
            <Badge tone="blue">{delivery?.status || order.fulfillmentType}</Badge>
          </div>
        </div>

        <div className="space-y-2">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Package className="w-4 h-4 text-blue-600" /> {isHindi ? 'ऑर्डर आइटम' : 'Ordered Items'}
          </h3>
          <div className="divide-y border border-slate-200 rounded-xl bg-white text-xs">
            {(order.items || []).map((it: { productId: string; name: string; packSize: string; quantity: number; unitPricePaise: number; taxPaise: number; lineTotalPaise: number }) => (
              <div key={it.productId} className="p-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900">{it.name}</div>
                  <div className="text-slate-500">{it.packSize} • {formatINR(it.unitPricePaise)} × {it.quantity}</div>
                </div>
                <div className="text-right font-extrabold text-slate-900">{formatINR(it.lineTotalPaise)}</div>
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
