import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, CreditCard, MapPin, ShieldCheck, Wallet } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';

export function CheckoutPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();

  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [paymentMode, setPaymentMode] = useState<
    'upi' | 'card' | 'netbanking' | 'cash' | 'shopkeeper_credit' | 'lender_financing'
  >('upi');
  const [fulfillmentType, setFulfillmentType] = useState<'shop_delivery' | 'platform_delivery' | 'store_pickup'>('shop_delivery');
  const [substitutionPreference, setSubstitutionPreference] = useState<'accept_similar' | 'contact_before_replace' | 'cancel_item'>('contact_before_replace');
  const [couponCode, setCouponCode] = useState('');
  const [lenderApplicationId, setLenderApplicationId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [resultOrders, setResultOrders] = useState<Array<{ _id: string; orderNumber: string; totalPaise: number; paymentStatus: string }>>([]);

  const { data: addresses = [] } = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => (await api.get('/addresses')).data.data,
    enabled: Boolean(user),
  });

  const activeAddressId = selectedAddressId || addresses[0]?._id || '';
  const activeAddressObj = addresses.find((a: { _id: string }) => a._id === activeAddressId);
  const activeCheckoutPincode = activeAddressObj?.pincode || pincode;

  const { data: cart } = useQuery({
    queryKey: ['cart', 'b2c', Boolean(user), activeCheckoutPincode],
    queryFn: async () => (await api.get(`/carts?mode=b2c&pincode=${activeCheckoutPincode}`)).data.data,
    enabled: Boolean(user),
  });

  const { data: lenderData } = useQuery({
    queryKey: ['my-lender-apps'],
    queryFn: async () => (await api.get('/lender-applications/my')).data.data,
    enabled: Boolean(user),
  });
  const approvedLoans = (lenderData?.applications || []).filter((l: { status: string }) =>
    ['approved', 'agreement_pending', 'disbursed'].includes(l.status)
  );

  const handleCheckout = async () => {
    if (!activeAddressId) return setError('Please select or add a delivery address first.');
    setBusy(true);
    setError('');
    try {
      const res = await api.post('/orders/b2c/checkout', {
        addressId: activeAddressId,
        paymentMode,
        fulfillmentType,
        substitutionPreference,
        couponCode: couponCode.trim() || undefined,
        lenderApplicationId: paymentMode === 'lender_financing' ? lenderApplicationId : undefined,
        idempotencyKey: `b2c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      });
      const { orders, paymentActions } = res.data.data;

      // For online sandbox gateway payment, execute explicit server-side verification
      if (paymentActions && paymentActions.length > 0) {
        for (const pa of paymentActions) {
          await api.post('/payments/verify', {
            paymentRef: pa.paymentRef,
            gatewayOrderId: pa.gateway.gatewayOrderId,
            gatewayPaymentId: `gw_pay_${Date.now()}`,
            sandboxSimulateSuccess: true,
          });
        }
      }

      setResultOrders(orders);
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto p-8 text-center">
        <Card className="p-6">
          <p className="font-bold text-slate-800">Please sign in to proceed with checkout</p>
          <Button className="mt-4" onClick={() => navigate('/login')}>Login</Button>
        </Card>
      </div>
    );
  }

  if (resultOrders.length > 0) {
    return (
      <div className="max-w-2xl mx-auto px-4 py-12">
        <Card className="p-8 text-center space-y-4">
          <CheckCircle2 className="w-14 h-14 text-blue-600 mx-auto" />
          <h1 className="text-2xl font-extrabold text-slate-900">
            {resultOrders.length > 1 ? `${resultOrders.length} Shop Orders Confirmed!` : 'Order Confirmed!'}
          </h1>
          <p className="text-sm text-slate-600">
            Your orders have been atomically reserved and dispatched to the respective Bhopal Kirana stores.
          </p>
          <div className="space-y-2 text-left">
            {resultOrders.map((o) => (
              <div key={o._id} className="p-3 rounded-xl bg-surface flex items-center justify-between text-sm">
                <span className="font-bold text-slate-900">{o.orderNumber}</span>
                <span className="font-extrabold text-blue-700">{formatINR(o.totalPaise)}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-3 justify-center pt-2">
            <Button onClick={() => navigate('/dashboard/customer')}>Track in Customer Dashboard</Button>
            <Button variant="outline" onClick={() => navigate('/marketplace')}>Continue Shopping</Button>
          </div>
        </Card>
      </div>
    );
  }

  const groups = cart?.shopGroups || [];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 grid grid-cols-1 lg:grid-cols-12 gap-6">
      <div className="lg:col-span-8 space-y-5">
        <h1 className="text-2xl font-extrabold text-slate-900">B2C Grocery Checkout</h1>

        {/* Delivery Address */}
        <Card className="p-5 space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-600" /> Delivery Address
            </h2>
            <Button size="sm" variant="ghost" onClick={() => navigate('/dashboard/customer?tab=addresses')}>
              Manage Addresses
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {addresses.map((a: { _id: string; label: string; recipientName: string; line1: string; pincode: string; city: string }) => (
              <button
                key={a._id}
                type="button"
                onClick={() => setSelectedAddressId(a._id)}
                className={`text-left p-3.5 rounded-xl border transition-all ${
                  activeAddressId === a._id ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="text-xs font-extrabold text-blue-700">{a.label} • {a.pincode}</div>
                <div className="text-sm font-bold text-slate-900 mt-0.5">{a.recipientName}</div>
                <div className="text-xs text-slate-600">{a.line1}, {a.city}</div>
              </button>
            ))}
          </div>
        </Card>

        {/* Fulfillment & Substitution */}
        <Card className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">Delivery / Pickup Option</label>
            <select
              value={fulfillmentType}
              onChange={(e) => setFulfillmentType(e.target.value as typeof fulfillmentType)}
              className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-white"
            >
              <option value="shop_delivery">Kirana Shop Delivery</option>
              <option value="platform_delivery">Platform Delivery Partner</option>
              <option value="store_pickup">Self Store Pickup (Zero Delivery Fee)</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-700 mb-1.5">If an item is unavailable</label>
            <select
              value={substitutionPreference}
              onChange={(e) => setSubstitutionPreference(e.target.value as typeof substitutionPreference)}
              className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-sm bg-white"
            >
              <option value="contact_before_replace">Contact me before replacement</option>
              <option value="accept_similar">Accept similar brand/pack</option>
              <option value="cancel_item">Cancel unavailable item</option>
            </select>
          </div>
        </Card>

        {/* Payment Method */}
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Wallet className="w-4 h-4 text-blue-600" /> Payment Mode
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {[
              ['upi', 'UPI (Sandbox Verified)', 'Instant server-verified payment'],
              ['card', 'Credit / Debit Card (Sandbox)', 'Verified gateway flow'],
              ['cash', 'Cash on Delivery', 'Pay at doorstep where supported'],
              ['shopkeeper_credit', 'Shopkeeper Digital Khata', 'Requires active shop approval'],
              ['lender_financing', 'Partner Lender Financing (Mock)', 'RBI-compliant KFS test loan'],
            ].map(([val, title, sub]) => (
              <button
                key={val}
                type="button"
                onClick={() => setPaymentMode(val as typeof paymentMode)}
                className={`text-left p-3 rounded-xl border ${
                  paymentMode === val ? 'border-blue-600 bg-blue-50' : 'border-slate-200'
                }`}
              >
                <div className="text-sm font-bold text-slate-900">{title}</div>
                <div className="text-[11px] text-slate-500">{sub}</div>
              </button>
            ))}
          </div>

          {paymentMode === 'lender_financing' && (
            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-2">
              <p className="font-bold text-amber-900">Select an Approved Mock Lender Application (TEST DATA):</p>
              <select
                value={lenderApplicationId}
                onChange={(e) => setLenderApplicationId(e.target.value)}
                className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-white"
              >
                <option value="">-- Choose Approved Application --</option>
                {approvedLoans.map((l: { _id: string; applicationNumber: string; approvedLimitPaise: number }) => (
                  <option key={l._id} value={l._id}>
                    {l.applicationNumber} — Approved Limit {formatINR(l.approvedLimitPaise)} (TEST DATA)
                  </option>
                ))}
              </select>
            </div>
          )}
        </Card>
      </div>

      {/* Order Summary */}
      <div className="lg:col-span-4 space-y-4">
        <Card className="p-5 space-y-4 sticky top-24">
          <h2 className="text-base font-extrabold text-slate-900">Order Summary</h2>
          {cart?.hasUnavailableItems && fulfillmentType !== 'store_pickup' && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 space-y-2">
              <div>
                One or more sellers in your cart do not deliver to pincode {activeCheckoutPincode}. Remove unavailable
                items or select a different delivery address.
              </div>
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  const unavailableGroups = groups.filter(
                    (g: { isServiceableForPincode?: boolean }) => g.isServiceableForPincode === false
                  );
                  for (const ug of unavailableGroups) {
                    for (const it of ug.items) {
                      await api.patch(`/carts/items/${it.productId}`, { mode: 'b2c', quantity: 0 });
                    }
                  }
                  await qc.invalidateQueries({ queryKey: ['cart'] });
                }}
              >
                Remove Unavailable Items
              </Button>
            </div>
          )}
          {groups.map(
            (g: {
              sellerId: string;
              sellerName: string;
              isServiceableForPincode?: boolean;
              subtotalPaise: number;
              items: Array<{ productId: string; name: string; quantity: number; lineTotalPaise: number }>;
            }) => (
              <div
                key={g.sellerId}
                className={`p-3 rounded-xl space-y-1.5 text-xs ${
                  g.isServiceableForPincode === false && fulfillmentType !== 'store_pickup'
                    ? 'bg-rose-50 border border-rose-200'
                    : 'bg-surface'
                }`}
              >
                <div className="font-extrabold text-blue-700 flex justify-between">
                  <span>{g.sellerName}</span>
                  <span>{formatINR(g.subtotalPaise)}</span>
                </div>
                {g.isServiceableForPincode === false && fulfillmentType !== 'store_pickup' && (
                  <div className="text-[11px] font-bold text-rose-700">
                    Unavailable for pincode {activeCheckoutPincode}
                  </div>
                )}
                {g.items.map((i) => (
                  <div key={i.productId} className="flex justify-between text-slate-600">
                    <span>{i.name} × {i.quantity}</span>
                    <span>{formatINR(i.lineTotalPaise)}</span>
                  </div>
                ))}
              </div>
            )
          )}

          <div>
            <label className="block text-xs font-bold text-slate-600 mb-1">Coupon Code (Try BHOPAL50)</label>
            <input
              type="text"
              value={couponCode}
              onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
              placeholder="BHOPAL50 or KIRANA10"
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-sm font-bold uppercase"
            />
          </div>

          <div className="pt-2 border-t border-slate-100 flex justify-between items-center">
            <span className="text-sm font-bold text-slate-700">Estimated Subtotal</span>
            <span className="text-xl font-black text-slate-900">{formatINR(cart?.subtotalPaise)}</span>
          </div>

          {error && <p className="text-xs font-bold text-rose-600 bg-rose-50 p-2.5 rounded-xl">{error}</p>}

          <Button
            size="lg"
            className="w-full"
            loading={busy}
            disabled={groups.length === 0 || (Boolean(cart?.hasUnavailableItems) && fulfillmentType !== 'store_pickup')}
            onClick={handleCheckout}
          >
            <CreditCard className="w-4 h-4" /> Confirm & Place Order
          </Button>
          <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-600" /> Server-verified totals, stock & payments
          </p>
        </Card>
      </div>
    </div>
  );
}
