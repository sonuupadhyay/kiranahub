import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock, CreditCard, MapPin, ShieldCheck, Store, Tag, Wallet } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

type UiPaymentOption =
  | 'upi'
  | 'debit_card'
  | 'credit_card'
  | 'netbanking'
  | 'cash'
  | 'shopkeeper_credit'
  | 'lender_financing';

export function CheckoutPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();

  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [selectedShopCheckoutId, setSelectedShopCheckoutId] = useState<string>('');
  const [deliverySlot, setDeliverySlot] = useState('express_18m');
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<UiPaymentOption>('upi');
  const [fulfillmentType, setFulfillmentType] = useState<'shop_delivery' | 'platform_delivery' | 'store_pickup'>('shop_delivery');
  const [substitutionPreference, setSubstitutionPreference] = useState<'accept_similar' | 'contact_before_replace' | 'cancel_item'>('contact_before_replace');
  const [couponInput, setCouponInput] = useState('');
  const [appliedCouponCode, setAppliedCouponCode] = useState('');
  const [lenderApplicationId, setLenderApplicationId] = useState('');
  const [reviewConfirmed, setReviewConfirmed] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pendingPaymentActions, setPendingPaymentActions] = useState<
    Array<{ orderId: string; orderNumber: string; paymentRef: string; gateway: { gatewayOrderId: string } }>
  >([]);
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
    queryKey: ['cart', 'b2c', Boolean(user), activeCheckoutPincode, appliedCouponCode],
    queryFn: async () =>
      (
        await api.get(
          `/carts?mode=b2c&pincode=${activeCheckoutPincode}${appliedCouponCode ? `&couponCode=${encodeURIComponent(appliedCouponCode)}` : ''}`
        )
      ).data.data,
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

  const backendPaymentMode: 'upi' | 'card' | 'netbanking' | 'cash' | 'shopkeeper_credit' | 'lender_financing' =
    paymentChoice === 'debit_card' || paymentChoice === 'credit_card' ? 'card' : paymentChoice;

  const verifyPendingPayments = async (
    actions: Array<{ orderId: string; orderNumber: string; paymentRef: string; gateway: { gatewayOrderId: string } }>,
    ordersList: Array<{ _id: string; orderNumber: string; totalPaise: number; paymentStatus: string }>,
    simulateSuccess: boolean
  ) => {
    setBusy(true);
    setError('');
    try {
      for (const pa of actions) {
        await api.post('/payments/verify', {
          paymentRef: pa.paymentRef,
          gatewayOrderId: pa.gateway.gatewayOrderId,
          gatewayPaymentId: `gw_pay_${Date.now()}`,
          sandboxSimulateSuccess: simulateSuccess,
        });
      }
      if (simulateSuccess) {
        setPendingPaymentActions([]);
        setResultOrders(ordersList);
        await qc.invalidateQueries({ queryKey: ['cart'] });
        await qc.invalidateQueries({ queryKey: ['my-orders'] });
      } else {
        setError(
          isHindi
            ? 'भुगतान विफल रहा। आपका ऑर्डर लंबित है — आप नीचे पुनः भुगतान प्रयास कर सकते हैं या ग्राहक डैशबोर्ड में देख सकते हैं।'
            : 'Payment failed at gateway. Your order is saved as pending — retry verification below or complete payment from My Orders.'
        );
      }
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async () => {
    if (!activeAddressId) return setError(isHindi ? 'कृपया पहले डिलीवरी पता चुनें।' : 'Please select or add a delivery address first.');
    if (!reviewConfirmed) return setError(isHindi ? 'कृपया ऑर्डर समीक्षा की पुष्टि करें।' : 'Please confirm the order review checkbox.');
    setBusy(true);
    setError('');
    try {
      const effectiveCoupon = appliedCouponCode || cart?.couponCode || undefined;
      const res = await api.post('/orders/b2c/checkout', {
        addressId: activeAddressId,
        shopId: selectedShopCheckoutId || undefined,
        paymentMode: backendPaymentMode,
        fulfillmentType,
        substitutionPreference,
        deliverySlot,
        deliveryInstructions: deliveryInstructions.trim() || undefined,
        couponCode: effectiveCoupon,
        redeemLoyaltyPoints: cart?.loyaltyPointsRedeemed || undefined,
        lenderApplicationId: backendPaymentMode === 'lender_financing' ? lenderApplicationId : undefined,
        idempotencyKey: `b2c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      });
      const { orders, paymentActions } = res.data.data;

      if (paymentActions && paymentActions.length > 0) {
        setPendingPaymentActions(paymentActions);
        await verifyPendingPayments(paymentActions, orders, true);
        return;
      }

      setResultOrders(orders);
      await qc.invalidateQueries({ queryKey: ['cart'] });
      await qc.invalidateQueries({ queryKey: ['my-orders'] });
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
          <p className="font-bold text-slate-800">
            {isHindi ? 'चेकआउट आगे बढ़ाने के लिए कृपया साइन इन करें' : 'Please sign in to proceed with checkout'}
          </p>
          <Button className="mt-4" onClick={() => navigate('/login')}>
            {t('common:nav.login')}
          </Button>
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
            {resultOrders.length > 1
              ? isHindi
                ? `${resultOrders.length} स्टोर ऑर्डर की पुष्टि हुई!`
                : `${resultOrders.length} Shop Orders Confirmed!`
              : t('customer:checkout.orderConfirmed')}
          </h1>
          <p className="text-sm text-slate-600">
            {isHindi
              ? 'आपके ऑर्डर संबंधित भोपाल किराना स्टोर पर सुरक्षित रूप से दर्ज और भेज दिए गए हैं।'
              : 'Your orders have been atomically reserved and dispatched to the respective Bhopal Kirana stores.'}
          </p>
          <div className="space-y-2 text-left">
            {resultOrders.map((o) => (
              <div key={o._id} className="p-3 rounded-xl bg-surface flex items-center justify-between text-sm">
                <div>
                  <span className="font-bold text-slate-900">{o.orderNumber}</span>
                  <button
                    type="button"
                    onClick={() => navigate(`/orders/${o._id}`)}
                    className="ml-2 text-xs text-blue-700 font-bold underline"
                  >
                    {isHindi ? 'लाइव ट्रैक करें' : 'Track Live'}
                  </button>
                </div>
                <span className="font-extrabold text-blue-700">{formatINR(o.totalPaise)}</span>
              </div>
            ))}
          </div>
          <div className="flex gap-3 justify-center pt-2">
            <Button onClick={() => navigate('/dashboard/customer?tab=orders')}>{t('customer:checkout.trackOrder')}</Button>
            <Button variant="outline" onClick={() => navigate('/marketplace')}>
              {isHindi ? 'खरीदारी जारी रखें' : 'Continue Shopping'}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const groups = cart?.shopGroups || [];
  const activeGroups = selectedShopCheckoutId
    ? groups.filter((g: { sellerId: string }) => g.sellerId === selectedShopCheckoutId)
    : groups;
  const stepLabels = isHindi
    ? ['1. पता', '2. स्टोर', '3. स्लॉट', '4. निर्देश', '5. कूपन', '6. भुगतान', '7. समीक्षा', '8. पुष्टि']
    : ['1. Address', '2. Retailer', '3. Slot', '4. Notes', '5. Coupon', '6. Payment', '7. Review', '8. Confirm'];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      <div className="space-y-3">
        <h1 className="text-2xl font-extrabold text-slate-900">{t('customer:checkout.title')}</h1>
        <div className="grid grid-cols-4 sm:grid-cols-8 gap-1.5 text-[11px]">
          {stepLabels.map((lbl, i) => (
            <div key={lbl} className="px-2 py-1.5 rounded-xl bg-blue-50 border border-blue-200/80 text-blue-900 font-bold text-center truncate">
              {lbl}{i < 7 ? '' : ' ✓'}
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-8 space-y-5">
          {/* Step 1: Delivery Address */}
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <MapPin className="w-4 h-4 text-blue-600" /> 1. {t('customer:checkout.stepAddress')}
              </h2>
              <Button size="sm" variant="ghost" onClick={() => navigate('/dashboard/customer?tab=addresses')}>
                + {isHindi ? 'पता जोड़ें / बदलें' : 'Manage Addresses'}
              </Button>
            </div>
            {addresses.length === 0 ? (
              <p className="text-xs text-rose-600 font-semibold">
                {isHindi ? 'कोई पता सहेजा नहीं गया है। कृपया डैशबोर्ड से पता जोड़ें।' : 'No saved addresses yet. Add a delivery address first.'}
              </p>
            ) : (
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
            )}
          </Card>

          {/* Step 2: Confirm Retailer */}
          <Card className="p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Store className="w-4 h-4 text-blue-600" /> 2. {isHindi ? 'किराना स्टोर की पुष्टि करें' : 'Confirm Retailer'}
            </h2>
            {groups.length > 1 && (
              <select
                value={selectedShopCheckoutId}
                onChange={(e) => setSelectedShopCheckoutId(e.target.value)}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
              >
                <option value="">{isHindi ? `सभी ${groups.length} स्टोर एक साथ ऑर्डर करें (अलग-अलग ऑर्डर)` : `Checkout all ${groups.length} stores (independent split orders)`}</option>
                {groups.map((g: { sellerId: string; sellerName: string; subtotalPaise: number }) => (
                  <option key={g.sellerId} value={g.sellerId}>
                    {g.sellerName} ({formatINR(g.subtotalPaise)})
                  </option>
                ))}
              </select>
            )}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {activeGroups.map((g: { sellerId: string; sellerName: string; estimatedDeliveryMins?: number; minOrderPaise: number; subtotalPaise: number }) => (
                <div key={g.sellerId} className="p-3 rounded-xl bg-surface border border-slate-200/80">
                  <div className="font-extrabold text-slate-900">{g.sellerName}</div>
                  <div className="text-slate-500 mt-0.5">
                    {isHindi ? 'अनुमानित डिलीवरी:' : 'ETA:'} {g.estimatedDeliveryMins || 20} mins • {isHindi ? 'न्यूनतम:' : 'Min:'} {formatINR(g.minOrderPaise || 0)}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* Step 3 & Step 4: Delivery Slot, Fulfillment & Instructions */}
          <Card className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-extrabold text-slate-800 mb-1.5">
                <Clock className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                3. {isHindi ? 'डिलीवरी स्लॉट चुनें' : 'Select Delivery Slot'}
              </label>
              <select
                value={deliverySlot}
                onChange={(e) => setDeliverySlot(e.target.value)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
              >
                <option value="express_18m">{isHindi ? 'एक्सप्रेस 18–25 मिनट' : 'Express Delivery (18–25 mins)'}</option>
                <option value="morning_9_12">{isHindi ? 'सुबह 9:00 – 12:00' : 'Morning Slot (9:00 AM – 12:00 PM)'}</option>
                <option value="afternoon_12_4">{isHindi ? 'दोपहर 12:00 – 4:00' : 'Afternoon Slot (12:00 PM – 4:00 PM)'}</option>
                <option value="evening_4_9">{isHindi ? 'शाम 4:00 – 9:00' : 'Evening Slot (4:00 PM – 9:00 PM)'}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-800 mb-1.5">
                {isHindi ? 'डिलीवरी / पिकअप विकल्प' : 'Fulfillment Option'}
              </label>
              <select
                value={fulfillmentType}
                onChange={(e) => setFulfillmentType(e.target.value as typeof fulfillmentType)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
              >
                <option value="shop_delivery">{isHindi ? 'किराना स्टोर द्वारा डिलीवरी' : 'Kirana Shop Delivery'}</option>
                <option value="platform_delivery">{isHindi ? 'प्लेटफ़ॉर्म डिलीवरी पार्टनर' : 'Platform Delivery Partner'}</option>
                <option value="store_pickup">{isHindi ? 'स्वयं स्टोर से पिकअप (मुफ़्त)' : 'Self Store Pickup (Free)'}</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-800 mb-1.5">
                4. {isHindi ? 'डिलीवरी निर्देश' : '4. Delivery Instructions'}
              </label>
              <input
                value={deliveryInstructions}
                onChange={(e) => setDeliveryInstructions(e.target.value)}
                placeholder={isHindi ? 'जैसे: गेट पर कॉल करें, घंटी न बजाएँ' : 'e.g. Call at gate, leave with security'}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-extrabold text-slate-800 mb-1.5">
                {isHindi ? 'यदि कोई आइटम अनुपलब्ध हो' : 'If an item is unavailable'}
              </label>
              <select
                value={substitutionPreference}
                onChange={(e) => setSubstitutionPreference(e.target.value as typeof substitutionPreference)}
                className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
              >
                <option value="contact_before_replace">{isHindi ? 'विकल्प से पहले मुझे संपर्क करें' : 'Contact me before replacement'}</option>
                <option value="accept_similar">{isHindi ? 'समान ब्रांड / पैक स्वीकार करें' : 'Accept similar brand/pack'}</option>
                <option value="cancel_item">{isHindi ? 'अनुपलब्ध आइटम रद्द करें' : 'Cancel unavailable item'}</option>
              </select>
            </div>
          </Card>

          {/* Step 6: Payment Method */}
          <Card className="p-5 space-y-3">
            <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-blue-600" /> 6. {t('customer:checkout.stepPayment')}
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {(isHindi
                ? [
                    ['upi', 'UPI (सत्यापित)', 'तुरंत सर्वर-सत्यापित भुगतान'],
                    ['debit_card', 'डेबिट कार्ड', 'RuPay / Visa / Mastercard'],
                    ['credit_card', 'क्रेडिट कार्ड', 'सुरक्षित 3DS गेटवे'],
                    ['netbanking', 'नेट बैंकिंग', 'सभी प्रमुख भारतीय बैंक'],
                    ['cash', 'कैश ऑन डिलीवरी (COD)', 'डिलीवरी पर नकद भुगतान'],
                    ['shopkeeper_credit', 'दुकानदार डिजिटल खाता', 'सक्रिय दुकान स्वीकृति आवश्यक'],
                    ['lender_financing', 'पार्टनर ऋणदाता क्रेडिट', 'RBI KFS अनुपालित ऋण'],
                  ]
                : [
                    ['upi', 'UPI (Verified)', 'Instant server-verified UPI'],
                    ['debit_card', 'Debit Card', 'RuPay / Visa / Mastercard'],
                    ['credit_card', 'Credit Card', 'Verified gateway flow'],
                    ['netbanking', 'Net Banking', 'All major Indian banks'],
                    ['cash', 'Cash on Delivery', 'Pay at doorstep'],
                    ['shopkeeper_credit', 'Retailer Digital Khata', 'Active shop credit approval required'],
                    ['lender_financing', 'Third-Party Lender Credit', 'RBI-compliant KFS lender flow'],
                  ]
              ).map(([val, title, sub]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setPaymentChoice(val as UiPaymentOption)}
                  className={`text-left p-3 rounded-xl border transition-all ${
                    paymentChoice === val ? 'border-blue-600 bg-blue-50' : 'border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div className="text-xs font-extrabold text-slate-900">{title}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{sub}</div>
                </button>
              ))}
            </div>

            {paymentChoice === 'lender_financing' && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-2">
                <p className="font-bold text-amber-900">
                  {isHindi ? 'स्वीकृत ऋणदाता आवेदन चुनें:' : 'Select an Approved Partner Lender Application:'}
                </p>
                <select
                  value={lenderApplicationId}
                  onChange={(e) => setLenderApplicationId(e.target.value)}
                  className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-white"
                >
                  <option value="">{isHindi ? '-- स्वीकृत आवेदन चुनें --' : '-- Choose Approved Application --'}</option>
                  {approvedLoans.map((l: { _id: string; applicationNumber: string; approvedLimitPaise: number }) => (
                    <option key={l._id} value={l._id}>
                      {l.applicationNumber} — {isHindi ? 'स्वीकृत सीमा' : 'Approved Limit'} {formatINR(l.approvedLimitPaise)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {pendingPaymentActions.length > 0 && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                <p className="font-bold text-amber-950">
                  {isHindi ? 'ऑर्डर भुगतान सत्यापन लंबित है' : 'Pending Payment Verification Actions'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    onClick={() => verifyPendingPayments(pendingPaymentActions, resultOrders, true)}
                  >
                    {isHindi ? 'सत्यापित भुगतान पूर्ण करें' : 'Complete Verified Payment'}
                  </Button>
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => verifyPendingPayments(pendingPaymentActions, resultOrders, false)}
                  >
                    {isHindi ? 'भुगतान विफल स्थिति जांचें' : 'Simulate Failed Payment'}
                  </Button>
                </div>
              </div>
            )}
          </Card>
        </div>

        {/* Step 5, 7 & 8: Coupon, Review & Confirm */}
        <div className="lg:col-span-4 space-y-4">
          <Card className="p-5 space-y-4 sticky top-24">
            <h2 className="text-base font-extrabold text-slate-900">7. {t('customer:checkout.stepSummary')}</h2>
            {cart?.hasUnavailableItems && fulfillmentType !== 'store_pickup' && (
              <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 space-y-2">
                <div>
                  {isHindi
                    ? `कार्ट के कुछ आइटम पिनकोड ${activeCheckoutPincode} पर अनुपलब्ध या स्टॉक से बाहर हैं।`
                    : `One or more items in your cart are unavailable for pincode ${activeCheckoutPincode} or out of stock.`}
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
                  {isHindi ? 'अनुपलब्ध आइटम हटाएँ' : 'Remove Unavailable Items'}
                </Button>
              </div>
            )}

            {activeGroups.map(
              (g: {
                sellerId: string;
                sellerName: string;
                isServiceableForPincode?: boolean;
                subtotalPaise: number;
                items: Array<{ productId: string; name: string; quantity: number; lineTotalPaise: number }>;
              }) => (
                <div key={g.sellerId} className="p-3 rounded-xl bg-surface space-y-1.5 text-xs">
                  <div className="font-extrabold text-blue-700 flex justify-between">
                    <span>{g.sellerName}</span>
                    <span>{formatINR(g.subtotalPaise)}</span>
                  </div>
                  {g.items.map((i) => (
                    <div key={i.productId} className="flex justify-between text-slate-600">
                      <span>{i.name} × {i.quantity}</span>
                      <span>{formatINR(i.lineTotalPaise)}</span>
                    </div>
                  ))}
                </div>
              )
            )}

            {/* Step 5: Apply Coupon */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-600">
                <Tag className="w-3.5 h-3.5 inline mr-1 text-blue-600" />
                5. {t('customer:checkout.couponPlaceholder')}
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={couponInput}
                  onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                  placeholder="BHOPAL50 / KIRANA10"
                  className="flex-1 px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold uppercase"
                />
                <Button size="sm" variant="outline" onClick={() => setAppliedCouponCode(couponInput.trim())}>
                  {isHindi ? 'लागू' : 'Apply'}
                </Button>
              </div>
              {cart?.appliedCoupon && (
                <div className="flex items-center justify-between text-xs text-emerald-700 font-bold">
                  <span>{cart.appliedCoupon.code} (-{formatINR(cart.appliedCoupon.discountPaise)})</span>
                  <button type="button" onClick={() => { setAppliedCouponCode(''); setCouponInput(''); }} className="text-rose-600 underline">
                    {isHindi ? 'हटाएँ' : 'Remove'}
                  </button>
                </div>
              )}
            </div>

            <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
              <div className="flex justify-between text-slate-600">
                <span>{t('customer:cart.subtotal')}</span>
                <span className="font-bold">{formatINR(cart?.subtotalPaise || 0)}</span>
              </div>
              {(cart?.flashSaleDiscountPaise || 0) > 0 && (
                <div className="flex justify-between text-amber-700">
                  <span>{isHindi ? 'फ़्लैश सेल बचत' : 'Flash Sale Savings'}</span>
                  <span className="font-bold">-{formatINR(cart.flashSaleDiscountPaise)}</span>
                </div>
              )}
              {(cart?.rulesDiscountPaise || 0) > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>{isHindi ? 'ऑटोमैटिक प्रमोशन नियम' : 'Auto Promotion Rules'}</span>
                  <span className="font-bold">-{formatINR(cart.rulesDiscountPaise)}</span>
                </div>
              )}
              {(cart?.couponDiscountPaise || 0) > 0 && (
                <div className="flex justify-between text-emerald-700">
                  <span>{isHindi ? 'कूपन छूट' : 'Coupon Discount'}</span>
                  <span className="font-bold">-{formatINR(cart.couponDiscountPaise)}</span>
                </div>
              )}
              {(cart?.loyaltyDiscountPaise || 0) > 0 && (
                <div className="flex justify-between text-blue-700">
                  <span>{isHindi ? 'लॉयल्टी पॉइंट्स छूट' : 'Loyalty Points Redeemed'}</span>
                  <span className="font-bold">-{formatINR(cart.loyaltyDiscountPaise)}</span>
                </div>
              )}
              <div className="flex justify-between text-slate-600">
                <span>{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Fee'}</span>
                <span className="font-bold">
                  {fulfillmentType === 'store_pickup' || !cart?.deliveryFeePaise ? (isHindi ? 'मुफ़्त' : 'FREE') : formatINR(cart.deliveryFeePaise)}
                </span>
              </div>
              <div className="flex justify-between text-slate-600">
                <span>{isHindi ? 'कर (GST)' : 'Taxes (GST)'}</span>
                <span className="font-bold">{formatINR(cart?.taxPaise || 0)}</span>
              </div>
              <div className="flex justify-between items-center pt-2 border-t border-slate-200">
                <span className="text-sm font-extrabold text-slate-900">{isHindi ? 'कुल देय' : 'Total Payable'}</span>
                <span className="text-xl font-black text-slate-900">{formatINR(cart?.grandTotalPaise || cart?.subtotalPaise || 0)}</span>
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
              <input type="checkbox" checked={reviewConfirmed} onChange={(e) => setReviewConfirmed(e.target.checked)} className="mt-0.5" />
              <span>{isHindi ? 'मैंने पता, स्टोर, स्लॉट और कुल राशि की समीक्षा कर ली है।' : 'I have reviewed delivery address, retailer, slot & payable total.'}</span>
            </label>

            {error && <p className="text-xs font-bold text-rose-600 bg-rose-50 p-2.5 rounded-xl">{error}</p>}

            <Button
              size="lg"
              className="w-full"
              loading={busy}
              disabled={activeGroups.length === 0 || (Boolean(cart?.hasUnavailableItems) && fulfillmentType !== 'store_pickup')}
              onClick={handleCheckout}
            >
              <CreditCard className="w-4 h-4" /> 8. {t('customer:checkout.placeOrder')}
            </Button>
            <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
              <ShieldCheck className="w-3.5 h-3.5 text-blue-600" />{' '}
              {isHindi ? 'सर्वर-सत्यापित कुल राशि, स्टॉक व भुगतान' : 'Server-verified totals, stock & payments'}
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}
