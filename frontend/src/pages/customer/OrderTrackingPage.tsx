import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Clock,
  CreditCard,
  History,
  MapPin,
  Package,
  Phone,
  Printer,
  RefreshCw,
  ShieldCheck,
  Store,
  Truck,
  UserCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState, StatusPill } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateRole, translateStatus } from '../../i18n/helpers';
import { useRealtimeEvents } from '../../hooks/useRealtimeEvents';

interface TrackingMilestone {
  key: string;
  labelEn: string;
  labelHi: string;
  description: string;
  descriptionHi: string;
  completed: boolean;
  isCurrent: boolean;
  timestamp?: string;
  actorName?: string;
  actorRole?: string;
}

export function OrderTrackingPage() {
  const { id } = useParams();
  const { isHindi, t } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user } = useAppStore();
  const { status: wsStatus } = useRealtimeEvents();
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showInvoiceModal, setShowInvoiceModal] = useState(false);

  // Re-fetch authoritative order state automatically after WebSocket reconnect
  useEffect(() => {
    if (wsStatus === 'connected') {
      if (id) {
        qc.invalidateQueries({ queryKey: ['order-track-detail', id] });
      } else {
        qc.invalidateQueries({ queryKey: ['my-orders-track'] });
      }
    }
  }, [wsStatus, id, qc]);

  const listQ = useQuery({
    queryKey: ['my-orders-track', statusFilter, searchTerm, dateFrom, dateTo],
    queryFn: async () => {
      const mappedStatus =
        statusFilter === 'active'
          ? 'pending,confirmed,accepted,processing,packed,ready_for_pickup,dispatched,out_for_delivery'
          : statusFilter === 'cancelled'
            ? 'cancelled,rejected'
            : statusFilter;
      return (
        await api.get('/orders/my', {
          params: {
            orderType: 'b2c',
            limit: 30,
            ...(statusFilter !== 'all' ? { status: mappedStatus } : {}),
            ...(searchTerm.trim() ? { search: searchTerm.trim() } : {}),
            ...(dateFrom ? { from: dateFrom } : {}),
            ...(dateTo ? { to: dateTo } : {}),
          },
        })
      ).data.data;
    },
    enabled: Boolean(user) && !id,
  });

  const detailQ = useQuery({
    queryKey: ['order-track-detail', id],
    queryFn: async () => (await api.get(`/orders/${id}`)).data.data,
    enabled: Boolean(user) && Boolean(id),
    refetchInterval: wsStatus === 'connected' ? 45_000 : 12_000,
  });

  const invoiceQ = useQuery({
    queryKey: ['order-track-invoice', id],
    queryFn: async () => (await api.get(`/orders/${id}/invoice`)).data.data,
    enabled: Boolean(user) && Boolean(id) && showInvoiceModal,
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
    const listFilters = [
      'all',
      'active',
      'confirmed',
      'processing',
      'packed',
      'dispatched',
      'out_for_delivery',
      'delivered',
      'cancelled',
    ];

    return (
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-black text-slate-900">
              {isHindi ? 'लाइव ऑर्डर ट्रैकिंग' : 'Live Order Tracking'}
            </h1>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'वास्तविक समय स्थिति देखने के लिए कोई ऑर्डर चुनें'
                : 'Select any order to inspect live retailer & delivery status'}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge tone={wsStatus === 'connected' ? 'green' : 'amber'}>
              {wsStatus === 'connected' ? (
                <span className="inline-flex items-center gap-1"><Wifi className="w-3 h-3" /> Live</span>
              ) : (
                <span className="inline-flex items-center gap-1"><WifiOff className="w-3 h-3" /> Syncing</span>
              )}
            </Badge>
            <Link to="/dashboard/customer?tab=tracking" className="text-xs font-bold text-blue-600 hover:underline">
              {isHindi ? 'डैशबोर्ड पर जाएँ →' : 'Customer Dashboard →'}
            </Link>
          </div>
        </div>

        <Card className="p-3.5 grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
          <input
            placeholder={isHindi ? 'ऑर्डर ID खोजें...' : 'Search by Order ID...'}
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="px-3 py-2 border rounded-xl"
          />
          <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="px-3 py-2 border rounded-xl" />
          <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="px-3 py-2 border rounded-xl" />
        </Card>

        <div className="flex flex-wrap gap-1.5">
          {listFilters.map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1 rounded-full text-xs font-bold border transition ${
                statusFilter === st ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {st === 'all'
                ? isHindi ? 'सभी ऑर्डर' : 'All Orders'
                : st === 'active'
                  ? isHindi ? 'सक्रिय ऑर्डर' : 'Active Orders'
                  : translateStatus(st, t)}
            </button>
          ))}
        </div>

        {listQ.isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((k) => (
              <Card key={k} className="p-5 animate-pulse space-y-2">
                <div className="h-4 w-48 bg-slate-200 rounded" />
                <div className="h-3 w-72 bg-slate-100 rounded" />
              </Card>
            ))}
          </div>
        ) : listQ.isError ? (
          <Card className="p-6 text-center space-y-2 bg-rose-50 border-rose-200">
            <p className="text-sm font-bold text-rose-800">{isHindi ? 'ऑर्डर लोड नहीं हो सके।' : 'Could not fetch orders.'}</p>
            <Button size="sm" variant="outline" onClick={() => listQ.refetch()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
            </Button>
          </Card>
        ) : orders.length === 0 ? (
          <EmptyState
            title={isHindi ? 'अभी कोई ऑर्डर नहीं है' : 'No orders found'}
            description={isHindi ? 'ताज़ा किराना ऑर्डर करने के लिए मार्केटप्लेस देखें।' : 'No orders matched the selected tracking filters.'}
            action={<Button onClick={() => navigate('/marketplace')}>{isHindi ? 'खरीदारी करें' : 'Browse Groceries'}</Button>}
          />
        ) : (
          <div className="space-y-3">
            {orders.map((o: any) => (
              <Card key={o._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  {o.sellerLogoUrl ? (
                    <img src={o.sellerLogoUrl} alt={o.sellerName || 'Store'} className="w-10 h-10 rounded-xl object-cover border border-slate-200" />
                  ) : (
                    <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center">
                      <Store className="w-4 h-4 text-blue-600" />
                    </div>
                  )}
                  <div>
                    <div className="font-extrabold text-sm text-slate-900">
                      {o.orderNumber} <span className="text-blue-700 font-semibold ml-1">{o.sellerName || 'Local Store'}</span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {formatDateIST(o.createdAt)} • {translateStatus(o.paymentStatus, t)}
                      {o.estimatedDeliveryMins ? ` • Est. ~${o.estimatedDeliveryMins} mins` : ''}
                    </div>
                    {o.deliveryAddress?.line1 && (
                      <div className="text-[11px] text-slate-500">
                        {o.deliveryAddress.line1}, {o.deliveryAddress.city} ({o.deliveryAddress.pincode})
                      </div>
                    )}
                  </div>
                </div>
                <div className="flex items-center gap-3">
                  <StatusPill status={o.status} />
                  <span className="font-black text-sm">{formatINR(o.totalPaise)}</span>
                  <Button size="sm" onClick={() => navigate(`/orders/${o._id}`)}>
                    {isHindi ? 'ट्रैकिंग देखें' : 'View Tracking'}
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
    return (
      <div className="max-w-5xl mx-auto p-6 space-y-4">
        <Card className="p-6 animate-pulse space-y-4">
          <div className="h-6 w-56 bg-slate-200 rounded" />
          <div className="grid grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((i) => <div key={i} className="h-20 bg-slate-100 rounded-xl" />)}
          </div>
        </Card>
      </div>
    );
  }

  if (detailQ.isError) {
    return (
      <div className="max-w-3xl mx-auto p-6">
        <Card className="p-6 text-center space-y-3 border-rose-200 bg-rose-50">
          <AlertTriangle className="w-8 h-8 text-rose-600 mx-auto" />
          <p className="font-bold text-rose-900">{getApiError(detailQ.error)}</p>
          <div className="flex justify-center gap-2">
            <Button size="sm" variant="outline" onClick={() => navigate('/dashboard/customer?tab=orders')}>
              {isHindi ? 'मेरे ऑर्डर' : 'Back to My Orders'}
            </Button>
            <Button size="sm" onClick={() => detailQ.refetch()}>
              <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const order = detailQ.data?.order;
  const delivery = detailQ.data?.delivery;
  const shop = detailQ.data?.shop;
  const tracking = detailQ.data?.tracking;
  const deliveryPartner = detailQ.data?.deliveryPartner || tracking?.deliveryPartner;
  const payments = detailQ.data?.payments || tracking?.payments || [];

  if (!order) {
    return (
      <EmptyState
        title={isHindi ? 'ऑर्डर नहीं मिला' : 'Order not found'}
        description={isHindi ? 'कृपया अपने ऑर्डर इतिहास से पुनः जांचें।' : 'Please check your order history and try again.'}
      />
    );
  }

  const milestones: TrackingMilestone[] = tracking?.milestones || [];
  const isExceptionalState = Boolean(tracking?.isExceptionalState);
  const completedCount = milestones.filter((m) => m.completed).length;
  const progressPct = milestones.length > 0 ? Math.round((completedCount / milestones.length) * 100) : 0;
  const statusHistory: Array<Record<string, any>> = tracking?.statusHistory || order.statusHistory || [];
  const est = tracking?.estimatedDelivery;
  const primaryPayment = payments[0];

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Top Navigation & Real-Time Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3 text-xs font-bold">
          <button
            type="button"
            onClick={() => navigate('/dashboard/customer?tab=overview')}
            className="inline-flex items-center gap-1 text-slate-600 hover:text-blue-700"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> {isHindi ? 'डैशबोर्ड' : 'Customer Dashboard'}
          </button>
          <span className="text-slate-300">/</span>
          <button
            type="button"
            onClick={() => navigate('/dashboard/customer?tab=orders')}
            className="text-slate-600 hover:text-blue-700"
          >
            {isHindi ? 'मेरे ऑर्डर' : 'My Orders'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={wsStatus === 'connected' ? 'green' : 'amber'}>
            {wsStatus === 'connected' ? (
              <span className="inline-flex items-center gap-1"><Wifi className="w-3 h-3" /> {isHindi ? 'लाइव सिंक सक्रिय' : 'Real-Time Connected'}</span>
            ) : (
              <span className="inline-flex items-center gap-1"><WifiOff className="w-3 h-3" /> {isHindi ? 'कनेक्ट हो रहा है' : 'Reconnecting'}</span>
            )}
          </Badge>
          <Button size="sm" variant="outline" onClick={() => detailQ.refetch()}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'अपडेट जांचें' : 'Refresh'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowInvoiceModal(true)}>
            <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'इनवॉइस डाउनलोड / प्रिंट' : 'Invoice'}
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

      {/* Main Header & Visual 8-Stage Timeline */}
      <Card className="p-6 space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-4">
          <div className="flex items-start gap-3">
            {shop?.shopPhotoUrl ? (
              <img src={shop.shopPhotoUrl} alt={shop.name} className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0" />
            ) : (
              <div className="w-12 h-12 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                <Store className="w-5 h-5 text-blue-600" />
              </div>
            )}
            <div>
              <span className="text-[11px] font-bold uppercase text-blue-700">
                {order.invoiceNumber || order.orderNumber} • {shop?.name || 'Local Kirana Store'}
              </span>
              <h1 className="text-2xl font-black text-slate-900">{order.orderNumber}</h1>
              <p className="text-xs text-slate-500 mt-0.5">
                {formatDateIST(order.createdAt)} • {translatePaymentMode(order.paymentMode, t)} • {translateStatus(order.paymentStatus, t)}
              </p>
            </div>
          </div>
          <div className="text-right">
            <StatusPill status={order.status} />
            <div className="text-2xl font-black text-slate-900 mt-1">{formatINR(order.totalPaise)}</div>
          </div>
        </div>

        {/* Exceptional Order Banner (when Cancelled / Rejected / Refunded) */}
        {isExceptionalState && (
          <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 flex items-start gap-3 text-xs text-rose-900">
            <AlertTriangle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <div className="font-extrabold text-sm">
                {isHindi ? 'ऑर्डर स्थिति:' : 'Order Status:'} {translateStatus(order.status, t)}
              </div>
              {tracking?.exceptionReason && (
                <p>{isHindi ? 'कारण:' : 'Reason:'} {tracking.exceptionReason}</p>
              )}
              <p className="text-[11px] text-rose-700">
                {isHindi
                  ? 'यह ऑर्डर सामान्य डिलीवरी चरण से बाहर हो गया है; केवल वास्तविक पूर्ण चरण दिखाए गए हैं।'
                  : 'Order halted outside normal completion flow; only verified completed stages are shown below.'}
              </p>
            </div>
          </div>
        )}

        {/* Progress Bar */}
        <div className="space-y-1.5">
          <div className="flex justify-between text-xs font-bold text-slate-600">
            <span>{isHindi ? 'डिलीवरी प्रगति' : 'Fulfillment Progress'}</span>
            <span>{progressPct}%</span>
          </div>
          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
            <div
              className={`h-full transition-all duration-700 rounded-full ${isExceptionalState ? 'bg-rose-500' : 'bg-emerald-500'}`}
              style={{ width: `${Math.max(8, progressPct)}%` }}
            />
          </div>
        </div>

        {/* 8-Stage Visual Timeline */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {milestones.map((st, idx) => {
            const stateClass = st.isCurrent
              ? 'bg-blue-50 border-blue-400 ring-2 ring-blue-200 text-blue-950 shadow-sm transition-all'
              : st.completed
                ? 'bg-emerald-50/70 border-emerald-300 text-emerald-950'
                : 'bg-slate-50 border-slate-200 text-slate-400';
            return (
              <div key={st.key} className={`p-3.5 rounded-xl border space-y-1.5 ${stateClass}`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wide opacity-75">
                    {isHindi ? `चरण ${idx + 1}` : `Step ${idx + 1}`}
                  </span>
                  {st.completed && !st.isCurrent ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  ) : st.isCurrent ? (
                    <span className="relative flex h-3 w-3">
                      <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-blue-400 opacity-75" />
                      <span className="relative inline-flex rounded-full h-3 w-3 bg-blue-600" />
                    </span>
                  ) : (
                    <Clock className="w-4 h-4 text-slate-300 shrink-0" />
                  )}
                </div>
                <div className="text-xs font-extrabold leading-tight">
                  {isHindi ? st.labelHi : st.labelEn}
                </div>
                <p className="text-[11px] opacity-85 leading-snug">
                  {isHindi ? st.descriptionHi : st.description}
                </p>
                {st.timestamp && (
                  <div className="text-[10px] font-semibold pt-1 border-t border-black/5">
                    {formatDateIST(st.timestamp)}
                    {st.actorRole && (
                      <span className="block text-[9px] opacity-75">
                        {translateRole(st.actorRole, t)} {st.actorName ? `• ${st.actorName}` : ''}
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Delivery Estimate + Delivery Partner + Address + Store Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <Clock className="w-4 h-4 text-blue-600" />
              {est?.actualDeliveredAt
                ? isHindi ? 'वास्तविक डिलीवरी समय' : 'Actual Delivery Time'
                : isHindi ? 'अनुमानित डिलीवरी' : 'Estimated Delivery'}
            </div>
            {est?.actualDeliveredAt ? (
              <p className="font-bold text-emerald-700">{formatDateIST(est.actualDeliveredAt)}</p>
            ) : est?.available ? (
              <div className="space-y-0.5">
                {est.expectedAt && <p className="font-bold text-blue-800">{formatDateIST(est.expectedAt)}</p>}
                {est.windowLabel && <p className="font-semibold text-slate-800">{est.windowLabel}</p>}
              </div>
            ) : (
              <p className="text-slate-500">{isHindi ? 'अनुमान अभी उपलब्ध नहीं है' : 'Estimate unavailable'}</p>
            )}
            <p className="text-[11px] text-slate-500">{isHindi ? est?.noteHi : est?.noteEn}</p>
          </div>

          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <UserCheck className="w-4 h-4 text-blue-600" /> {isHindi ? 'डिलीवरी पार्टनर' : 'Delivery Partner'}
            </div>
            {deliveryPartner ? (
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  {deliveryPartner.profilePhotoUrl && (
                    <img src={deliveryPartner.profilePhotoUrl} alt={deliveryPartner.name} className="w-8 h-8 rounded-full object-cover border" />
                  )}
                  <div>
                    <p className="font-bold text-slate-900">{deliveryPartner.name}</p>
                    <p className="text-[11px] text-slate-500 uppercase">
                      {deliveryPartner.vehicleType || 'Vehicle'} {deliveryPartner.vehicleNumber ? `• ${deliveryPartner.vehicleNumber}` : ''}
                    </p>
                  </div>
                </div>
                <Badge tone="blue">{translateStatus(deliveryPartner.assignmentStatus, t)}</Badge>
                {deliveryPartner.dispatchedAt && (
                  <p className="text-[11px] text-slate-500">Dispatched: {formatDateIST(deliveryPartner.dispatchedAt)}</p>
                )}
                {deliveryPartner.contactPhone && (
                  <p className="text-[11px] font-bold text-blue-700 flex items-center gap-1">
                    <Phone className="w-3 h-3" /> +91 {deliveryPartner.contactPhone}
                  </p>
                )}
                <p className="text-[10px] text-slate-500 italic">
                  {isHindi ? deliveryPartner.gpsStatusMessageHi : deliveryPartner.gpsStatusMessageEn}
                </p>
              </div>
            ) : (
              <div className="space-y-1">
                <p className="font-semibold text-slate-600">
                  {isHindi ? 'अभी तक डिलीवरी पार्टनर असाइन नहीं हुआ है' : 'Delivery partner not yet assigned'}
                </p>
                <p className="text-[11px] text-slate-400">
                  Ref: {delivery?.deliveryRef || 'Pending'} ({translateStatus(delivery?.status || 'unassigned', t)})
                </p>
              </div>
            )}
          </div>

          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <MapPin className="w-4 h-4 text-blue-600" /> {isHindi ? 'डिलीवरी पता' : 'Delivery Address'}
            </div>
            <p className="font-bold text-slate-800">{order.deliveryAddress?.recipientName}</p>
            <p className="text-slate-600">
              {order.deliveryAddress?.line1}, {order.deliveryAddress?.city} ({order.deliveryAddress?.pincode})
            </p>
            {order.deliveryInstructions && (
              <p className="text-blue-700 font-semibold">{order.deliveryInstructions}</p>
            )}
          </div>

          <div className="p-4 rounded-xl bg-surface border border-slate-200/70 space-y-1.5">
            <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
              <CreditCard className="w-4 h-4 text-blue-600" /> {isHindi ? 'भुगतान व स्टोर विवरण' : 'Payment & Store'}
            </div>
            <p className="font-bold text-slate-800">{shop?.name || 'Local Kirana Store'}</p>
            {shop?.mobile && <p className="text-slate-500">+91 {shop.mobile}</p>}
            <p className="text-slate-700">
              {translatePaymentMode(order.paymentMode, t)} • <strong>{translateStatus(order.paymentStatus, t)}</strong>
            </p>
            {primaryPayment?.paymentRef && (
              <p className="text-[10px] font-mono text-slate-500">Ref: {primaryPayment.paymentRef}</p>
            )}
          </div>
        </div>

        {/* Ordered Items Table */}
        <div className="space-y-2">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Package className="w-4 h-4 text-blue-600" /> {isHindi ? 'ऑर्डर किए गए आइटम' : 'Ordered Items'}
          </h3>
          <div className="divide-y border border-slate-200 rounded-xl bg-white text-xs">
            {(order.items || []).map((it: { productId: string; name: string; unit?: string; packSize: string; quantity: number; unitPricePaise: number; taxPaise: number; lineTotalPaise: number }) => (
              <div key={it.productId} className="p-3 flex items-center justify-between gap-3">
                <div>
                  <div className="font-bold text-slate-900">{it.name}</div>
                  <div className="text-slate-500">
                    {it.packSize || it.unit || ''} • {formatINR(it.unitPricePaise)} × {it.quantity}
                  </div>
                </div>
                <div className="text-right font-extrabold text-slate-900">{formatINR(it.lineTotalPaise)}</div>
              </div>
            ))}
          </div>
        </div>

        {/* Complete Recorded Status History Log */}
        <div className="space-y-2">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <History className="w-4 h-4 text-blue-600" /> {isHindi ? 'पूर्ण स्थिति इतिहास लॉग' : 'Recorded Status History'}
          </h3>
          {statusHistory.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'अभी तक कोई अतिरिक्त स्थिति लॉग नहीं।' : 'No additional status history recorded yet.'}</p>
          ) : (
            <div className="divide-y border border-slate-200 rounded-xl bg-white text-xs">
              {[...statusHistory].reverse().map((h, i) => (
                <div key={`${h.status}-${h.timestamp}-${i}`} className="p-3 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-900 flex items-center gap-2">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                      <span>{translateStatus(h.status, t)}</span>
                      {h.previousStatus && (
                        <span className="text-[11px] font-normal text-slate-400">
                          (from {translateStatus(h.previousStatus, t)})
                        </span>
                      )}
                    </div>
                    {h.note && <p className="text-slate-600 mt-0.5">{h.note}</p>}
                  </div>
                  <div className="text-right text-[11px] text-slate-500">
                    <div>{formatDateIST(h.timestamp)}</div>
                    {(h.actorRole || h.actorName) && (
                      <div>
                        {h.actorRole ? translateRole(h.actorRole, t) : ''} {h.actorName ? `• ${h.actorName}` : ''}
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </Card>

      {/* Printable Invoice Modal */}
      {showInvoiceModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="font-extrabold text-slate-900">{isHindi ? 'टैक्स / ऑर्डर इनवॉइस' : 'Order Tax Invoice'}</h3>
                <p className="text-xs text-slate-500">{invoiceQ.data?.invoiceNumber || order.orderNumber}</p>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'प्रिंट' : 'Print'}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setShowInvoiceModal(false)}>✕</Button>
              </div>
            </div>
            {invoiceQ.isLoading ? (
              <p className="text-xs text-slate-500">{t('common:states.loading')}</p>
            ) : (
              <div className="text-xs space-y-2">
                <div className="flex justify-between">
                  <span className="text-slate-500">{isHindi ? 'विक्रेता' : 'Seller'}</span>
                  <span className="font-bold">{invoiceQ.data?.seller?.name || shop?.name || 'Local Store'}</span>
                </div>
                {invoiceQ.data?.seller?.gstin && (
                  <div className="flex justify-between">
                    <span className="text-slate-500">GSTIN</span>
                    <span className="font-mono">{invoiceQ.data.seller.gstin}</span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-slate-500">{isHindi ? 'उप-योग' : 'Subtotal'}</span>
                  <span>{formatINR(order.subtotalPaise)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{isHindi ? 'छूट' : 'Discount'}</span>
                  <span className="text-emerald-700">-{formatINR(order.discountPaise || 0)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Fee'}</span>
                  <span>{formatINR(order.deliveryFeePaise || 0)}</span>
                </div>
                <div className="flex justify-between border-t pt-2 font-black text-sm">
                  <span>{isHindi ? 'कुल देय राशि' : 'Grand Total'}</span>
                  <span>{formatINR(order.totalPaise)}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
