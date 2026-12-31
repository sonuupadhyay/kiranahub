import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  CreditCard,
  Edit2,
  FileText,
  Landmark,
  LocateFixed,
  Lock,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Store,
  Tag,
  Trash2,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatINR, getProductArt } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

type UiPaymentOption =
  | 'upi'
  | 'debit_card'
  | 'credit_card'
  | 'netbanking'
  | 'cash'
  | 'shopkeeper_credit'
  | 'lender_financing';

interface SavedAddress {
  _id: string;
  label: string;
  addressType?: 'home' | 'office' | 'other' | 'business' | 'warehouse';
  recipientName: string;
  mobile: string;
  line1: string;
  line2?: string;
  landmark?: string;
  pincode: string;
  city: string;
  state: string;
  isDefault?: boolean;
}

interface DynamicSlot {
  slotKey: string;
  date: string;
  dateLabel: 'Today' | 'Tomorrow';
  dateLabelHi: 'आज' | 'कल';
  windowLabel: string;
  windowLabelHi: string;
  startTime: string;
  endTime: string;
  isExpress: boolean;
  available: boolean;
  capacity: number;
  bookedCount: number;
  remainingCapacity: number;
  reason?: string;
}

interface PaymentMethodEligibility {
  mode: 'upi' | 'card' | 'netbanking' | 'cash' | 'shopkeeper_credit' | 'lender_financing';
  label: string;
  labelHi: string;
  available: boolean;
  isSandbox: boolean;
  feePaise: number;
  disabledReason?: string;
  details: Record<string, unknown>;
}

const MAX_INSTRUCTIONS_LEN = 300;

export function CheckoutPage() {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, setLocation } = useAppStore();

  const [currentStep, setCurrentStep] = useState<number>(1);
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [selectedShopCheckoutId, setSelectedShopCheckoutId] = useState<string>('');
  const [fulfillmentType, setFulfillmentType] = useState<'shop_delivery' | 'platform_delivery' | 'store_pickup'>('shop_delivery');
  const [slotDateTab, setSlotDateTab] = useState<'Today' | 'Tomorrow'>('Today');
  const [deliverySlot, setDeliverySlot] = useState('express_18m');
  const [slotReservationId, setSlotReservationId] = useState<string | null>(null);
  const [slotReservedUntil, setSlotReservedUntil] = useState<string | null>(null);
  const [deliveryInstructions, setDeliveryInstructions] = useState('');
  const [substitutionPreference, setSubstitutionPreference] = useState<'accept_similar' | 'contact_before_replace' | 'cancel_item'>('contact_before_replace');
  const [couponInput, setCouponInput] = useState('');
  const [loyaltyInput, setLoyaltyInput] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<UiPaymentOption>('upi');
  const [lenderApplicationId, setLenderApplicationId] = useState('');
  const [lenderFacilityId, setLenderFacilityId] = useState('');
  const [reviewConfirmed, setReviewConfirmed] = useState(true);
  const [mobileSummaryOpen, setMobileSummaryOpen] = useState(false);

  // Address CRUD modal state
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    addressType: 'home' as 'home' | 'office' | 'other',
    recipientName: user?.fullName || '',
    mobile: user?.mobile || '',
    line1: '',
    landmark: '',
    pincode: pincode || '462001',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    isDefault: false,
  });

  // Lender inline application state
  const [showLenderApply, setShowLenderApply] = useState(false);
  const [lenderTenure, setLenderTenure] = useState(30);
  const [lenderConsent, setLenderConsent] = useState(false);
  const [lenderKycConfirm, setLenderKycConfirm] = useState(false);

  const [busy, setBusy] = useState(false);
  const [slotBusy, setSlotBusy] = useState(false);
  const [infoMsg, setInfoMsg] = useState('');
  const [error, setError] = useState('');
  const [priceChangesAcknowledged, setPriceChangesAcknowledged] = useState(false);
  const [pendingPriceChanges, setPendingPriceChanges] = useState<
    Array<{ productId: string; name: string; previousPricePaise: number; currentPricePaise: number; diffPaise: number }>
  >([]);

  const [pendingPaymentActions, setPendingPaymentActions] = useState<
    Array<{ orderId: string; orderNumber: string; paymentRef: string; gateway: { gatewayOrderId: string; isSandbox?: boolean } }>
  >([]);
  const [pendingOrdersSnapshot, setPendingOrdersSnapshot] = useState<
    Array<{
      _id: string;
      orderNumber: string;
      sellerName?: string;
      totalMrpPaise?: number;
      productDiscountPaise?: number;
      subtotalPaise?: number;
      discountPaise?: number;
      deliveryFeePaise?: number;
      taxPaise?: number;
      otherChargesPaise?: number;
      totalPaise: number;
      paymentStatus: string;
      paymentMode: string;
      status: string;
      createdAt?: string;
      deliverySlot?: string;
      deliverySlotWindow?: string;
      deliverySlotDate?: string;
      deliveryZoneSnapshot?: { estimatedDeliveryMins?: number };
      deliveryAddress?: SavedAddress;
      items?: Array<{ name: string; quantity: number; lineTotalPaise: number; packSize?: string; unitPricePaise?: number }>;
    }>
  >([]);
  const [resultOrders, setResultOrders] = useState<typeof pendingOrdersSnapshot>([]);
  const [deliverySlotsByShopSelection, setDeliverySlotsByShopSelection] = useState<Record<string, string>>({});
  const [slotReservationsByShop, setSlotReservationsByShop] = useState<Record<string, string>>({});

  // Stable idempotency key per checkout attempt to prevent duplicate orders on double clicks
  const attemptIdempotencyRef = useRef<string>(`b2c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);

  const backendPaymentMode =
    paymentChoice === 'debit_card' || paymentChoice === 'credit_card' ? 'card' : paymentChoice;

  const { data: session, isLoading: sessionLoading } = useQuery({
    queryKey: ['checkout-session', Boolean(user), selectedAddressId, selectedShopCheckoutId, fulfillmentType],
    queryFn: async () => {
      const qs = new URLSearchParams();
      if (selectedAddressId) qs.set('addressId', selectedAddressId);
      if (selectedShopCheckoutId) qs.set('shopId', selectedShopCheckoutId);
      if (fulfillmentType) qs.set('fulfillmentType', fulfillmentType);
      return (await api.get(`/checkout/session?${qs.toString()}`)).data.data;
    },
    enabled: Boolean(user),
  });

  const addresses: SavedAddress[] = session?.addresses || [];
  const activeAddressId = selectedAddressId || session?.selectedAddress?._id || addresses[0]?._id || '';
  const activeAddress = addresses.find((a) => a._id === activeAddressId) || session?.selectedAddress || null;
  const activeCheckoutPincode = activeAddress?.pincode || session?.activePincode || pincode;

  const cart = session?.cart;
  const groups = cart?.shopGroups || [];
  const activeGroups = selectedShopCheckoutId
    ? groups.filter((g: { sellerId: string }) => g.sellerId === selectedShopCheckoutId)
    : groups;
  const primaryGroup = activeGroups[0];
  const primaryShopId = selectedShopCheckoutId || primaryGroup?.sellerId || session?.retailer?._id || '';

  const { data: slotsResponse, refetch: refetchSlots } = useQuery({
    queryKey: ['checkout-slots', Boolean(user), primaryShopId, activeCheckoutPincode, fulfillmentType],
    queryFn: async () =>
      (
        await api.get(
          `/checkout/slots?shopId=${encodeURIComponent(primaryShopId)}&pincode=${encodeURIComponent(activeCheckoutPincode)}&fulfillmentType=${fulfillmentType}`
        )
      ).data.data,
    enabled: Boolean(user && primaryShopId && /^\d{6}$/.test(activeCheckoutPincode)),
  });

  const { data: eligiblePromos } = useQuery({
    queryKey: ['customer-eligible-promos', Boolean(user), activeCheckoutPincode],
    queryFn: async () => (await api.get(`/promotions/customer-eligible?pincode=${activeCheckoutPincode}`)).data.data,
    enabled: Boolean(user && activeCheckoutPincode),
  });

  const { data: reviewData, refetch: refetchReview } = useQuery({
    queryKey: [
      'checkout-review',
      Boolean(user),
      activeAddressId,
      selectedShopCheckoutId,
      fulfillmentType,
      backendPaymentMode,
      slotReservationId,
      cart?.couponCode,
      cart?.loyaltyPointsRedeemed,
    ],
    queryFn: async () =>
      (
        await api.post('/checkout/review', {
          addressId: activeAddressId,
          shopId: selectedShopCheckoutId || undefined,
          fulfillmentType,
          paymentMode: backendPaymentMode,
          couponCode: cart?.couponCode || undefined,
          redeemLoyaltyPoints: cart?.loyaltyPointsRedeemed || 0,
          slotReservationId: slotReservationId || undefined,
          deliverySlotKey: deliverySlot,
        })
      ).data.data,
    enabled: Boolean(user && activeAddressId && currentStep >= 7 && groups.length > 0),
  });

  // Restore saved checkout draft once when session loads
  const hydratedDraftRef = useRef(false);
  useEffect(() => {
    if (!session?.checkoutDraft || hydratedDraftRef.current) return;
    hydratedDraftRef.current = true;
    const d = session.checkoutDraft;
    if (d.addressId && !selectedAddressId) setSelectedAddressId(String(d.addressId));
    if (d.fulfillmentType) setFulfillmentType(d.fulfillmentType);
    if (d.deliverySlotKey) setDeliverySlot(d.deliverySlotKey);
    if (d.slotReservationId) setSlotReservationId(String(d.slotReservationId));
    if (d.deliveryInstructions) setDeliveryInstructions(d.deliveryInstructions);
    if (d.substitutionPreference) setSubstitutionPreference(d.substitutionPreference);
    if (d.paymentMode) {
      setPaymentChoice(d.paymentMode === 'card' ? 'debit_card' : d.paymentMode);
    }
  }, [session?.checkoutDraft, selectedAddressId]);

  // Hydrate reservation expiry if activeReservation is returned
  useEffect(() => {
    if (session?.activeReservation) {
      setSlotReservationId(String(session.activeReservation._id));
      setSlotReservedUntil(session.activeReservation.expiresAt || null);
      if (session.activeReservation.slotKey) {
        setDeliverySlot(session.activeReservation.slotKey);
      }
    }
  }, [session?.activeReservation]);

  const saveDraft = async (patch: Record<string, unknown>) => {
    try {
      await api.patch('/checkout/draft', patch);
    } catch {
      /* non-fatal draft save */
    }
  };

  const handleSelectAddress = async (addr: SavedAddress) => {
    setError('');
    setInfoMsg('');
    setSelectedAddressId(addr._id);
    // Reset slot reservation when address changes because delivery area/fees/slots may differ
    if (slotReservationId) {
      try {
        await api.delete(`/checkout/slots/reserve/${slotReservationId}`);
      } catch {
        /* ignore */
      }
      setSlotReservationId(null);
      setSlotReservedUntil(null);
    }
    try {
      const val = await api.post('/checkout/validate-address', {
        addressId: addr._id,
        shopId: primaryShopId || undefined,
        fulfillmentType,
      });
      if (!val.data?.data?.valid && val.data?.data?.reason) {
        setError(val.data.data.reason);
      } else {
        setLocation(addr.pincode, addr.city || 'Bhopal');
        setInfoMsg(
          isHindi
            ? `पिनकोड ${addr.pincode} के लिए सेवा उपलब्धता व स्लॉट ताज़ा किए गए`
            : `Delivery serviceability & slots updated for pincode ${addr.pincode}`
        );
      }
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
      await qc.invalidateQueries({ queryKey: ['checkout-slots'] });
    } catch (e) {
      setError(getApiError(e));
    }
  };

  const handleDetectLocation = () => {
    if (!navigator.geolocation) {
      setError(isHindi ? 'आपका ब्राउज़र GPS लोकेशन का समर्थन नहीं करता।' : 'Geolocation is not supported in this browser.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await api.post('/shops/discover-location-coords', {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          }).catch(() => null);
          const detectedPin = res?.data?.data?.pincode;
          if (detectedPin && /^\d{6}$/.test(detectedPin)) {
            setAddrForm((f) => ({ ...f, pincode: detectedPin }));
            const matching = addresses.find((a) => a.pincode === detectedPin);
            if (matching) {
              await handleSelectAddress(matching);
            } else {
              setEditingAddrId(null);
              setShowAddrForm(true);
            }
          } else {
            setEditingAddrId(null);
            setShowAddrForm(true);
            setInfoMsg(
              isHindi
                ? 'GPS निर्देशांक प्राप्त हुए — कृपया अपना 6-अंकों का पिनकोड दर्ज करें।'
                : 'Location coordinates detected — please confirm your 6-digit pincode in the address form.'
            );
          }
        } catch {
          setShowAddrForm(true);
        }
      },
      () => {
        setError(isHindi ? 'लोकेशन अनुमति अस्वीकृत या अनुपलब्ध।' : 'Location permission denied or unavailable.');
      },
      { timeout: 6000 }
    );
  };

  const handleSaveAddressForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      let saved: SavedAddress;
      if (editingAddrId) {
        saved = (await api.patch(`/addresses/${editingAddrId}`, addrForm)).data.data;
      } else {
        saved = (await api.post('/addresses', addrForm)).data.data;
      }
      setShowAddrForm(false);
      setEditingAddrId(null);
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
      await handleSelectAddress(saved);
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteAddress = async (addrId: string) => {
    setError('');
    try {
      await api.delete(`/addresses/${addrId}`);
      if (selectedAddressId === addrId) setSelectedAddressId('');
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleSetDefaultAddress = async (addrId: string) => {
    setError('');
    try {
      await api.patch(`/addresses/${addrId}`, { isDefault: true });
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleReserveSlot = async (slot: DynamicSlot) => {
    if (!slot.available) return;
    setSlotBusy(true);
    setError('');
    setInfoMsg('');
    try {
      const res = await api.post('/checkout/slots/reserve', {
        shopId: primaryShopId || undefined,
        pincode: activeCheckoutPincode,
        slotKey: slot.slotKey,
        fulfillmentType,
      });
      const rData = res.data.data;
      setDeliverySlot(slot.slotKey);
      setSlotReservationId(String(rData.reservation._id));
      setSlotReservedUntil(rData.reservation.expiresAt);
      setInfoMsg(
        isHindi
          ? `स्लॉट "${slot.windowLabelHi}" 15 मिनट के लिए सुरक्षित किया गया।`
          : `Reserved slot "${slot.windowLabel}" for 15 minutes.`
      );
      await Promise.all([
        refetchSlots(),
        qc.invalidateQueries({ queryKey: ['checkout-session'] }),
      ]);
    } catch (err) {
      setError(getApiError(err));
      await refetchSlots();
    } finally {
      setSlotBusy(false);
    }
  };

  const handleApplyCoupon = async (rawCode: string) => {
    setError('');
    setInfoMsg('');
    const clean = rawCode.trim().toUpperCase();
    if (!clean) return;
    try {
      const res = await api.post('/carts/coupon', { code: clean, mode: 'b2c', pincode: activeCheckoutPincode });
      setInfoMsg(res.data.message || t('customer:checkout.couponApplied', { code: clean }));
      setCouponInput('');
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleRemoveCoupon = async () => {
    setError('');
    try {
      await api.delete('/carts/coupon?mode=b2c');
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleApplyLoyalty = async (pts: number) => {
    setError('');
    try {
      const res = await api.post('/carts/loyalty', { points: pts, pincode: activeCheckoutPincode });
      setInfoMsg(res.data.message || 'Loyalty points updated');
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
      await qc.invalidateQueries({ queryKey: ['cart'] });
    } catch (err) {
      setError(getApiError(err));
    }
  };

  const handleApplyLender = async () => {
    setError('');
    setBusy(true);
    try {
      const reqAmt = Math.max(10000, reviewData?.financialSummary?.finalPayablePaise || session?.activeTotals?.grandTotalPaise || cart?.grandTotalPaise || 10000);
      const currentMethods: PaymentMethodEligibility[] = session?.paymentMethods || [];
      const lenders: Array<{ code: string }> =
        (currentMethods.find((m) => m.mode === 'lender_financing')?.details?.availableLenders as Array<{ code: string }>) || [];
      const lenderCode = lenders[0]?.code || 'MOCK_NBFC_01';
      const applyRes = await api.post('/lender-applications', {
        lenderCode,
        lendingType: 'b2c_personal',
        requestedAmountPaise: reqAmt,
        tenureDays: lenderTenure,
        consentAccepted: true,
        kycConfirmed: true,
      });
      const app = applyRes.data.data;
      if (app.status === 'agreement_pending') {
        const acceptRes = await api.post(`/lender-applications/${app._id}/accept-agreement`);
        setLenderApplicationId(String(acceptRes.data.data._id));
        setInfoMsg(
          isHindi
            ? `ऋणदाता आवेदन ${app.applicationNumber} स्वीकृत व सक्रिय किया गया।`
            : `Lender credit ${app.applicationNumber} authorized.`
        );
      } else if (app.status === 'approved' || app.status === 'disbursed') {
        setLenderApplicationId(String(app._id));
      } else {
        setError(app.rejectionReason || `Lender status: ${app.status}`);
      }
      setShowLenderApply(false);
      await qc.invalidateQueries({ queryKey: ['checkout-session'] });
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const verifyPendingPayments = async (
    actions: typeof pendingPaymentActions,
    ordersList: typeof pendingOrdersSnapshot,
    simulateSuccess: boolean
  ) => {
    setBusy(true);
    setError('');
    try {
      if (simulateSuccess) {
        for (const pa of actions) {
          await api.post('/payments/verify', {
            paymentRef: pa.paymentRef,
            gatewayOrderId: pa.gateway.gatewayOrderId,
            gatewayPaymentId: `gw_pay_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            sandboxSimulateSuccess: true,
          });
        }
        setPendingPaymentActions([]);
        const updatedOrders = ordersList.map((o) => ({ ...o, paymentStatus: 'paid', status: 'confirmed' }));
        setResultOrders(updatedOrders);
        await Promise.all([
          qc.invalidateQueries({ queryKey: ['cart'] }),
          qc.invalidateQueries({ queryKey: ['checkout-session'] }),
          qc.invalidateQueries({ queryKey: ['my-orders'] }),
          qc.invalidateQueries({ queryKey: ['my-orders-track'] }),
          qc.invalidateQueries({ queryKey: ['customer-overview'] }),
        ]);
      } else {
        for (const pa of actions) {
          await api.post(`/payments/${pa.paymentRef}/fail`, {
            reason: 'Customer cancelled or payment declined at gateway',
          });
        }
        setPendingOrdersSnapshot((prev) => prev.map((o) => ({ ...o, paymentStatus: 'failed' })));
        setError(
          isHindi
            ? 'भुगतान विफल रहा। आपका ऑर्डर सहेजा गया है — नीचे "भुगतान पुनः प्रयास करें" पर क्लिक करें (कोई डुप्लिकेट ऑर्डर नहीं बनेगा)।'
            : 'Payment failed or was cancelled. Your order is saved safely without marking it paid — click Retry Payment below to re-open a verified gateway session.'
        );
      }
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRetryPayment = async () => {
    setBusy(true);
    setError('');
    try {
      const nextActions: typeof pendingPaymentActions = [];
      for (const pa of pendingPaymentActions) {
        const res = await api.post(`/payments/${pa.paymentRef}/retry`);
        const d = res.data.data;
        if (d.alreadyVerified) continue;
        nextActions.push({
          orderId: d.orderId,
          orderNumber: d.orderNumber,
          paymentRef: d.paymentRef,
          gateway: d.gateway,
        });
      }
      if (nextActions.length === 0) {
        setPendingPaymentActions([]);
        setResultOrders(pendingOrdersSnapshot.map((o) => ({ ...o, paymentStatus: 'paid', status: 'confirmed' })));
      } else {
        setPendingPaymentActions(nextActions);
        setPendingOrdersSnapshot((prev) => prev.map((o) => ({ ...o, paymentStatus: 'pending' })));
        setInfoMsg(
          isHindi
            ? 'नया भुगतान सत्र तैयार है — भुगतान पूर्ण करने के लिए नीचे "सत्यापित भुगतान पूर्ण करें" पर क्लिक करें।'
            : 'Fresh gateway session initiated — click "Complete Verified Payment" below to confirm.'
        );
      }
    } catch (err) {
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async () => {
    if (!activeAddressId) {
      setCurrentStep(1);
      return setError(isHindi ? 'कृपया पहले डिलीवरी पता चुनें।' : 'Please select or add a delivery address first.');
    }
    if (!reviewConfirmed) {
      setCurrentStep(7);
      return setError(isHindi ? 'कृपया ऑर्डर समीक्षा चेकबॉक्स की पुष्टि करें।' : 'Please confirm the order review checkbox.');
    }
    setBusy(true);
    setError('');
    try {
      const effectiveCoupon = cart?.couponCode || undefined;
      if (!priceChangesAcknowledged) {
        const valRes = await api.post('/carts/validate', {
          mode: 'b2c',
          pincode: activeCheckoutPincode,
          couponCode: effectiveCoupon,
        });
        const vData = valRes.data?.data;
        if (vData?.hasPriceChanges) {
          setPendingPriceChanges(vData.priceChanges || []);
          setBusy(false);
          return;
        }
        if (vData?.blockingIssues?.length > 0 && fulfillmentType !== 'store_pickup') {
          setError(vData.blockingIssues[0].message);
          setBusy(false);
          return;
        }
      }

      const res = await api.post('/orders/b2c/checkout', {
        addressId: activeAddressId,
        shopId: selectedShopCheckoutId || undefined,
        paymentMode: backendPaymentMode,
        fulfillmentType,
        substitutionPreference,
        deliverySlot,
        deliverySlotsByShop:
          Object.keys(deliverySlotsByShopSelection).length > 0 ? deliverySlotsByShopSelection : undefined,
        slotReservationId: slotReservationId || undefined,
        slotReservationIdsByShop:
          Object.keys(slotReservationsByShop).length > 0 ? slotReservationsByShop : undefined,
        deliveryInstructions: deliveryInstructions.trim() || undefined,
        couponCode: effectiveCoupon,
        redeemLoyaltyPoints: cart?.loyaltyPointsRedeemed || undefined,
        lenderApplicationId: backendPaymentMode === 'lender_financing' && lenderApplicationId ? lenderApplicationId : undefined,
        lenderFacilityId: backendPaymentMode === 'lender_financing' && lenderFacilityId ? lenderFacilityId : undefined,
        acknowledgedPriceChanges: priceChangesAcknowledged || undefined,
        idempotencyKey: attemptIdempotencyRef.current,
      });

      const { orders, paymentActions } = res.data.data;

      if (paymentActions && paymentActions.length > 0) {
        setPendingPaymentActions(paymentActions);
        setPendingOrdersSnapshot(orders);
        setCurrentStep(8);
        setBusy(false);
        return;
      }

      setResultOrders(orders);
      attemptIdempotencyRef.current = `b2c_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['cart'] }),
        qc.invalidateQueries({ queryKey: ['checkout-session'] }),
        qc.invalidateQueries({ queryKey: ['my-orders'] }),
        qc.invalidateQueries({ queryKey: ['my-orders-track'] }),
        qc.invalidateQueries({ queryKey: ['customer-overview'] }),
      ]);
    } catch (err: unknown) {
      const apiErr = err as {
        response?: {
          data?: {
            code?: string;
            details?: { priceChanges?: Array<{ productId: string; name: string; previousPricePaise: number; currentPricePaise: number; diffPaise: number }> };
          };
        };
      };
      if (apiErr?.response?.data?.code === 'PRICE_CHANGED' && apiErr.response.data.details?.priceChanges) {
        setPendingPriceChanges(apiErr.response.data.details.priceChanges);
        setPriceChangesAcknowledged(false);
      } else if (apiErr?.response?.data?.code === 'SLOT_UNAVAILABLE') {
        setSlotReservationId(null);
        setCurrentStep(3);
        void refetchSlots();
      }
      setError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadInvoice = async (orderId: string) => {
    try {
      const res = await api.get(`/orders/${orderId}/invoice`);
      const { invoiceNumber, issuedAt, order, seller } = res.data.data;
      const win = window.open('', '_blank', 'width=800,height=900');
      if (!win) return;
      const linesHtml = (order.items || [])
        .map(
          (it: { name: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }) =>
            `<tr><td>${it.name}</td><td style="text-align:center">${it.quantity}</td><td style="text-align:right">₹${(it.unitPricePaise / 100).toFixed(2)}</td><td style="text-align:right">₹${(it.lineTotalPaise / 100).toFixed(2)}</td></tr>`
        )
        .join('');
      win.document.write(
        `<html><head><title>Invoice ${invoiceNumber}</title><style>body{font-family:sans-serif;padding:32px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border-bottom:1px solid #cbd5e1;padding:8px;text-align:left;font-size:13px}.tot{font-weight:bold;font-size:16px;margin-top:16px;text-align:right}</style></head><body>` +
          `<h2>KiranaHub / RashanHub Tax Invoice</h2>` +
          `<p><strong>Invoice:</strong> ${invoiceNumber} &bull; <strong>Order:</strong> ${order.orderNumber}<br/><strong>Date:</strong> ${new Date(issuedAt).toLocaleString()}</p>` +
          `<p><strong>Retailer:</strong> ${seller?.name || 'Kirana Partner'} (${seller?.address || ''}, ${seller?.pincode || ''}) ${seller?.gstin ? `• GSTIN: ${seller.gstin}` : ''}</p>` +
          `<p><strong>Deliver To:</strong> ${order.deliveryAddress?.recipientName}, ${order.deliveryAddress?.line1}, ${order.deliveryAddress?.city} - ${order.deliveryAddress?.pincode}</p>` +
          `<table><thead><tr><th>Item</th><th style="text-align:center">Qty</th><th style="text-align:right">Unit Price</th><th style="text-align:right">Total</th></tr></thead><tbody>${linesHtml}</tbody></table>` +
          `<p class="tot">Subtotal: ₹${(order.subtotalPaise / 100).toFixed(2)} &bull; Discount: -₹${(order.discountPaise / 100).toFixed(2)} &bull; Delivery: ₹${(order.deliveryFeePaise / 100).toFixed(2)} &bull; GST: ₹${(order.taxPaise / 100).toFixed(2)}<br/>Grand Total: ₹${(order.totalPaise / 100).toFixed(2)} (${order.paymentStatus.toUpperCase()})</p>` +
          `<script>window.print();</script></body></html>`
      );
      win.document.close();
    } catch (err) {
      setError(getApiError(err));
    }
  };

  if (!user) {
    return (
      <div className="max-w-lg mx-auto p-8 text-center">
        <Card className="p-6">
          <p className="font-bold text-slate-800">
            {isHindi ? 'चेकआउट आगे बढ़ाने के लिए कृपया साइन इन करें' : 'Please sign in to proceed with checkout'}
          </p>
          <Button className="mt-4" onClick={() => navigate('/login?redirect=/checkout')}>
            {t('common:nav.login')}
          </Button>
        </Card>
      </div>
    );
  }

  // Verified Order Confirmation Screen
  if (resultOrders.length > 0) {
    return (
      <div className="max-w-3xl mx-auto px-4 py-10 space-y-6">
        <Card className="p-6 sm:p-8 space-y-5">
          <div className="text-center space-y-2">
            <CheckCircle2 className="w-14 h-14 text-emerald-600 mx-auto" />
            <h1 className="text-2xl font-black text-slate-900">
              {resultOrders.length > 1
                ? isHindi
                  ? `${resultOrders.length} स्टोर ऑर्डर की पुष्टि हुई!`
                  : `${resultOrders.length} Independent Store Orders Confirmed!`
                : t('customer:checkout.orderConfirmed')}
            </h1>
            <p className="text-xs sm:text-sm text-slate-600">
              {isHindi
                ? 'आपके ऑर्डर और स्टॉक की पुष्टि सर्वर द्वारा सफलतापूर्वक कर ली गई है।'
                : 'Your order and live retailer inventory reservation are verified on the server.'}
            </p>
          </div>

          <div className="space-y-4">
            {resultOrders.map((o) => {
              const ordMrp = o.totalMrpPaise || ((o.subtotalPaise || 0) + (o.productDiscountPaise || 0));
              const ordProdDisc = o.productDiscountPaise || 0;
              return (
              <div key={o._id} className="p-4 rounded-2xl bg-surface border border-slate-200 space-y-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200/70 pb-2.5">
                  <div>
                    <span className="text-xs text-slate-500 font-semibold">{t('customer:checkout.orderRef')}</span>
                    <div className="font-black text-slate-900 text-base">{o.orderNumber}</div>
                    {o.sellerName && (
                      <div className="text-xs font-bold text-blue-700 flex items-center gap-1 mt-0.5">
                        <Store className="w-3.5 h-3.5" /> {o.sellerName}
                      </div>
                    )}
                    {o.createdAt && (
                      <div className="text-[11px] text-slate-500">{new Date(o.createdAt).toLocaleString()}</div>
                    )}
                  </div>
                  <div className="text-right space-y-1">
                    <div className="font-black text-lg text-blue-700">{formatINR(o.totalPaise)}</div>
                    <Badge tone={o.paymentStatus === 'paid' ? 'green' : o.paymentStatus === 'authorized' ? 'blue' : 'amber'}>
                      {o.paymentMode?.toUpperCase()} •{' '}
                      {o.paymentStatus === 'paid'
                        ? isHindi
                          ? 'भुगतान सत्यापित'
                          : 'Paid & Verified'
                        : o.paymentMode === 'cash'
                          ? isHindi
                            ? 'डिलीवरी पर देय (अवैतनिक)'
                            : 'Pay on Delivery (Unpaid)'
                          : o.paymentStatus}
                    </Badge>
                    <div className="text-[11px] font-semibold text-slate-500">
                      {isHindi ? 'ऑर्डर स्थिति:' : 'Order Status:'} <span className="uppercase">{o.status}</span>
                    </div>
                  </div>
                </div>

                {o.deliveryAddress && (
                  <div className="text-xs text-slate-600 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <div>
                      <strong>{isHindi ? 'डिलीवरी पता:' : 'Delivery Address:'}</strong> {o.deliveryAddress.recipientName},{' '}
                      {o.deliveryAddress.line1}, {o.deliveryAddress.city} - {o.deliveryAddress.pincode}
                    </div>
                    <div>
                      <strong>{isHindi ? 'डिलीवरी जानकारी:' : 'Delivery Estimate:'}</strong>{' '}
                      {o.deliverySlotWindow || o.deliverySlot || 'Express'} {o.deliverySlotDate ? `(${o.deliverySlotDate})` : ''}{' '}
                      {o.deliveryZoneSnapshot?.estimatedDeliveryMins ? `• ~${o.deliveryZoneSnapshot.estimatedDeliveryMins} mins` : ''}
                    </div>
                  </div>
                )}

                {o.items && o.items.length > 0 && (
                  <div className="space-y-1 text-xs text-slate-700 pt-1">
                    {o.items.map((it, idx) => (
                      <div key={idx} className="flex justify-between">
                        <span>
                          {it.name} {it.packSize ? `(${it.packSize})` : ''} × {it.quantity}
                        </span>
                        <span className="font-bold">{formatINR(it.lineTotalPaise)}</span>
                      </div>
                    ))}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-200/70 space-y-1 text-xs text-slate-600">
                  {ordMrp > 0 && (
                    <div className="flex justify-between">
                      <span>{t('customer:checkout.totalMrp')}</span>
                      <span className="font-semibold text-slate-800">{formatINR(ordMrp)}</span>
                    </div>
                  )}
                  {ordProdDisc > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>{t('customer:checkout.discountLabel')}</span>
                      <span className="font-semibold">-{formatINR(ordProdDisc)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>{t('customer:cart.subtotal')}</span>
                    <span className="font-semibold text-slate-800">{formatINR(o.subtotalPaise ?? o.totalPaise)}</span>
                  </div>
                  {(o.discountPaise || 0) > 0 && (
                    <div className="flex justify-between text-emerald-700">
                      <span>{isHindi ? 'कूपन / अतिरिक्त छूट' : 'Coupon / Promo Discount'}</span>
                      <span className="font-semibold">-{formatINR(o.discountPaise || 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between">
                    <span>{t('customer:checkout.deliveryChargesLabel')}</span>
                    <span className="font-semibold text-slate-800">
                      {o.deliveryFeePaise ? formatINR(o.deliveryFeePaise) : t('customer:cart.free')}
                    </span>
                  </div>
                  {(o.taxPaise || 0) > 0 && (
                    <div className="flex justify-between">
                      <span>{t('customer:checkout.taxGst')}</span>
                      <span className="font-semibold text-slate-800">{formatINR(o.taxPaise || 0)}</span>
                    </div>
                  )}
                  {(o.otherChargesPaise || 0) > 0 && (
                    <div className="flex justify-between">
                      <span>{t('customer:checkout.otherCharges')}</span>
                      <span className="font-semibold text-slate-800">{formatINR(o.otherChargesPaise || 0)}</span>
                    </div>
                  )}
                  <div className="flex justify-between font-black text-slate-900 pt-1 border-t border-slate-200/70">
                    <span>{t('customer:checkout.finalPayableLabel')}</span>
                    <span>{formatINR(o.totalPaise)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-2">
                  <Button size="sm" onClick={() => navigate(`/orders/${o._id}`)}>
                    {t('customer:checkout.trackOrder')}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => navigate(`/orders/${o._id}`)}>
                    {isHindi ? 'ऑर्डर विवरण देखें' : 'View Order Details'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => void handleDownloadInvoice(o._id)}>
                    <FileText className="w-3.5 h-3.5 mr-1" /> {t('customer:checkout.downloadInvoice')}
                  </Button>
                </div>
              </div>
              );
            })}
          </div>

          <div className="flex flex-wrap gap-3 justify-center pt-2">
            <Button onClick={() => navigate('/dashboard/customer?tab=orders')}>
              {isHindi ? 'मेरे ऑर्डर देखें' : 'View All My Orders'}
            </Button>
            <Button variant="outline" onClick={() => navigate('/marketplace')}>
              {t('customer:checkout.continueShopping')}
            </Button>
          </div>
        </Card>
      </div>
    );
  }

  const paymentMethods: PaymentMethodEligibility[] = session?.paymentMethods || [];
  const selectedMethodInfo = paymentMethods.find((m) => m.mode === backendPaymentMode);
  const retailer = session?.retailer;
  const activeRetailersList: Array<{
    _id: string;
    name: string;
    address: string;
    city: string;
    pincode: string;
    estimatedDeliveryMins?: number;
    minOrderPaise?: number;
    deliveryFeePaise?: number;
    freeDeliveryAbovePaise?: number;
    pickupAvailable?: boolean;
    canOrder?: boolean;
    isServiceableForPincode?: boolean;
    unavailableReason?: string | null;
  }> = (session?.retailers || []).filter((r: { _id: string }) => !selectedShopCheckoutId || r._id === selectedShopCheckoutId);
  const locServiceable = session?.locationServiceability?.isServiceable !== false;
  const availableSlots: DynamicSlot[] = slotsResponse?.slots || session?.deliverySlots || [];
  const filteredSlots = availableSlots.filter((s) => s.dateLabel === slotDateTab);
  const selectedSlotObj = availableSlots.find((s) => s.slotKey === deliverySlot);

  const codFeePaise = backendPaymentMode === 'cash' ? selectedMethodInfo?.feePaise || 0 : 0;
  const activeTotals = session?.activeTotals;
  const summaryBase = reviewData?.financialSummary || {
    totalMrpPaise:
      activeTotals?.totalMrpPaise ??
      activeGroups.reduce((s: number, g: { totalMrpPaise?: number; subtotalPaise: number }) => s + (g.totalMrpPaise ?? g.subtotalPaise), 0),
    productDiscountPaise:
      activeTotals?.productDiscountPaise ??
      activeGroups.reduce((s: number, g: { productDiscountPaise?: number }) => s + (g.productDiscountPaise ?? 0), 0),
    subtotalPaise:
      activeTotals?.subtotalPaise ??
      activeGroups.reduce((s: number, g: { subtotalPaise: number }) => s + g.subtotalPaise, 0),
    flashSaleDiscountPaise: activeTotals?.flashSaleDiscountPaise ?? (cart?.flashSaleDiscountPaise || 0),
    rulesDiscountPaise: activeTotals?.rulesDiscountPaise ?? (cart?.rulesDiscountPaise || 0),
    couponDiscountPaise: activeTotals?.couponDiscountPaise ?? (cart?.couponDiscountPaise || 0),
    loyaltyDiscountPaise: activeTotals?.loyaltyDiscountPaise ?? (cart?.loyaltyDiscountPaise || 0),
    deliveryFeePaise:
      fulfillmentType === 'store_pickup'
        ? 0
        : activeTotals?.deliveryFeePaise ??
          activeGroups.reduce((s: number, g: { effectiveDeliveryFeePaise?: number }) => s + (g.effectiveDeliveryFeePaise || 0), 0),
    codFeePaise,
    otherChargesPaise:
      (activeTotals?.otherChargesPaise ??
        activeGroups.reduce((s: number, g: { otherChargesPaise?: number }) => s + (g.otherChargesPaise || 0), 0)) +
      codFeePaise,
    taxPaise:
      activeTotals?.taxPaise ??
      activeGroups.reduce((s: number, g: { taxPaise?: number }) => s + (g.taxPaise || 0), 0),
    includedTaxPaise:
      activeTotals?.includedTaxPaise ??
      activeGroups.reduce((s: number, g: { includedTaxPaise?: number }) => s + (g.includedTaxPaise || 0), 0),
    totalSavingsPaise:
      activeTotals?.totalSavingsPaise ?? (cart?.totalSavingsPaise ?? cart?.productDiscountPaise ?? 0),
    finalPayablePaise: Math.max(0, (activeTotals?.grandTotalPaise ?? cart?.grandTotalPaise ?? 0) + codFeePaise),
  };
  const grandTotalPayable = Math.max(0, summaryBase.finalPayablePaise ?? 0);

  const allGroupsServiceableAndMet =
    activeGroups.length > 0 &&
    activeGroups.every(
      (g: {
        isServiceableForPincode?: boolean;
        canOrder?: boolean;
        minOrderMet?: boolean;
        subtotalPaise: number;
        minOrderPaise: number;
        pickupEnabled?: boolean;
      }) =>
        (fulfillmentType === 'store_pickup' ? g.pickupEnabled !== false : Boolean(g.isServiceableForPincode)) &&
        g.canOrder !== false &&
        (g.minOrderMet ?? g.subtotalPaise >= (g.minOrderPaise || 0))
    );
  const activeGroupIds = new Set(activeGroups.map((g: { sellerId: string }) => g.sellerId));
  const activeHasItemBlockingIssues = (cart?.blockingIssues || []).some(
    (iss: { sellerId?: string; productId?: string }) =>
      Boolean(iss.productId) && (!iss.sellerId || activeGroupIds.has(iss.sellerId))
  );

  const stepTitles = [
    t('customer:checkout.stepAddress'),
    t('customer:checkout.stepRetailer'),
    t('customer:checkout.stepSlot'),
    t('customer:checkout.stepInstructions'),
    t('customer:checkout.stepCoupon'),
    t('customer:checkout.stepPayment'),
    t('customer:checkout.stepReview'),
    t('customer:checkout.stepConfirm'),
  ];

  const canAdvanceFromStep = (step: number): boolean => {
    if (step === 1) {
      if (!activeAddressId || !locServiceable) return false;
      if (fulfillmentType === 'store_pickup') return true;
      return activeGroups.every((g: { isServiceableForPincode?: boolean }) => Boolean(g.isServiceableForPincode));
    }
    if (step === 2) {
      return Boolean(allGroupsServiceableAndMet && !activeHasItemBlockingIssues);
    }
    if (step === 3) return Boolean(deliverySlot && (!selectedSlotObj || selectedSlotObj.available));
    return true;
  };

  const renderFinancialSummary = () => (
    <div className="space-y-2.5 text-xs">
      <div className="flex justify-between text-slate-600">
        <span>{t('customer:checkout.totalMrp')}</span>
        <span className="font-bold text-slate-900">{formatINR(summaryBase.totalMrpPaise || 0)}</span>
      </div>
      <div className="flex justify-between text-emerald-700">
        <span>{t('customer:checkout.discountLabel')}</span>
        <span className="font-bold">
          {(summaryBase.productDiscountPaise || 0) > 0 ? `-${formatINR(summaryBase.productDiscountPaise)}` : formatINR(0)}
        </span>
      </div>
      <div className="flex justify-between border-t border-dashed border-slate-200 pt-2 text-slate-700">
        <span className="font-semibold">{t('customer:cart.subtotal')}</span>
        <span className="font-extrabold text-slate-900">{formatINR(summaryBase.subtotalPaise || 0)}</span>
      </div>
      {(summaryBase.flashSaleDiscountPaise || 0) > 0 && (
        <div className="flex justify-between text-amber-700">
          <span>{isHindi ? 'फ़्लैश सेल बचत' : 'Flash Sale Discount'}</span>
          <span className="font-bold">-{formatINR(summaryBase.flashSaleDiscountPaise)}</span>
        </div>
      )}
      {(summaryBase.rulesDiscountPaise || 0) > 0 && (
        <div className="flex justify-between text-emerald-700">
          <span>{isHindi ? 'प्रमोशन छूट' : 'Promotion Offer'}</span>
          <span className="font-bold">-{formatINR(summaryBase.rulesDiscountPaise)}</span>
        </div>
      )}
      {(summaryBase.couponDiscountPaise || 0) > 0 && (
        <div className="flex justify-between text-emerald-700">
          <span>
            {isHindi ? 'कूपन छूट' : 'Coupon Discount'}
            {cart?.couponCode ? ` (${cart.couponCode})` : ''}
          </span>
          <span className="font-bold">-{formatINR(summaryBase.couponDiscountPaise)}</span>
        </div>
      )}
      {(summaryBase.loyaltyDiscountPaise || 0) > 0 && (
        <div className="flex justify-between text-blue-700">
          <span>{isHindi ? 'लॉयल्टी पॉइंट्स' : 'Loyalty Points'}</span>
          <span className="font-bold">-{formatINR(summaryBase.loyaltyDiscountPaise)}</span>
        </div>
      )}
      <div className="flex justify-between text-slate-600">
        <span>{t('customer:checkout.deliveryChargesLabel')}</span>
        <span className={`font-bold ${summaryBase.deliveryFeePaise === 0 ? 'text-emerald-700' : 'text-slate-900'}`}>
          {summaryBase.deliveryFeePaise === 0 ? t('customer:cart.free') : formatINR(summaryBase.deliveryFeePaise)}
        </span>
      </div>
      {(summaryBase.taxPaise || 0) > 0 && (
        <div className="flex justify-between text-slate-600">
          <span>{t('customer:checkout.taxGst')}</span>
          <span className="font-bold text-slate-900">{formatINR(summaryBase.taxPaise)}</span>
        </div>
      )}
      {(summaryBase.otherChargesPaise || 0) > 0 && (
        <div className="flex justify-between text-slate-600">
          <span>
            {codFeePaise > 0 && (summaryBase.otherChargesPaise || 0) === codFeePaise
              ? t('customer:checkout.codFee')
              : t('customer:checkout.otherCharges')}
          </span>
          <span className="font-bold text-slate-900">{formatINR(summaryBase.otherChargesPaise)}</span>
        </div>
      )}
      <div className="flex justify-between items-center pt-2.5 border-t border-slate-200">
        <span className="text-sm font-black text-slate-900">{t('customer:checkout.finalPayableLabel')}</span>
        <span className="text-xl font-black text-slate-900">{formatINR(grandTotalPayable)}</span>
      </div>
      {(summaryBase.totalSavingsPaise || 0) > 0 && (
        <div className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-[11px] font-bold flex items-center justify-between">
          <span>{t('customer:checkout.youSaveLabel')}</span>
          <span>{formatINR(summaryBase.totalSavingsPaise)}</span>
        </div>
      )}
      {(summaryBase.taxPaise || 0) === 0 && (summaryBase.includedTaxPaise || 0) > 0 && (
        <p className="text-[10px] text-slate-400">
          {isHindi
            ? `कीमतों में ${formatINR(summaryBase.includedTaxPaise)} GST शामिल है`
            : `Inclusive of ${formatINR(summaryBase.includedTaxPaise)} GST`}
        </p>
      )}
    </div>
  );

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 space-y-6">
      {/* Header & 8-Step Interactive Progress Indicator */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-black text-slate-900">{t('customer:checkout.title')}</h1>
          <Link to="/cart" className="text-xs font-bold text-blue-700 hover:underline">
            ← {isHindi ? 'कार्ट पर वापस जाएँ' : 'Back to Cart'}
          </Link>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1.5 text-[11px]">
          {stepTitles.map((lbl, i) => {
            const stepNum = i + 1;
            const isActive = currentStep === stepNum;
            const isDone = currentStep > stepNum;
            return (
              <button
                key={lbl}
                type="button"
                onClick={() => setCurrentStep(stepNum)}
                className={`px-2 py-2 rounded-xl border font-bold text-center truncate transition-all ${
                  isActive
                    ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                    : isDone
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-200 hover:bg-emerald-100'
                      : 'bg-white text-slate-600 border-slate-200 hover:border-blue-300'
                }`}
              >
                {lbl} {isDone ? '✓' : ''}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Expandable Order Summary */}
      <div className="lg:hidden">
        <Card className="p-4">
          <button
            type="button"
            onClick={() => setMobileSummaryOpen((o) => !o)}
            className="w-full flex items-center justify-between text-sm font-extrabold text-slate-900"
          >
            <span>
              {mobileSummaryOpen ? t('customer:checkout.hideSummary') : t('customer:checkout.showSummary')} (
              {cart?.totalItemsCount || 0})
            </span>
            <span className="flex items-center gap-2 text-blue-700">
              {formatINR(grandTotalPayable)}
              {mobileSummaryOpen ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </span>
          </button>
          {mobileSummaryOpen && <div className="pt-3 mt-3 border-t border-slate-100">{renderFinancialSummary()}</div>}
        </Card>
      </div>

      {infoMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">
          {infoMsg}
        </div>
      )}
      {error && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{error}</div>
      )}

      {sessionLoading ? (
        <div className="h-64 rounded-2xl bg-slate-100 animate-pulse" />
      ) : groups.length === 0 ? (
        <Card className="p-8 text-center space-y-3">
          <p className="font-bold text-slate-700">{t('customer:cart.empty')}</p>
          <Button onClick={() => navigate('/marketplace')}>{t('customer:cart.browseItems')}</Button>
        </Card>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-8 space-y-5">
            {/* STEP 1: SELECT DELIVERY ADDRESS */}
            {currentStep === 1 && (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-blue-600" /> {t('customer:checkout.stepAddress')}
                  </h2>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={handleDetectLocation}>
                      <LocateFixed className="w-3.5 h-3.5 mr-1" /> {t('customer:checkout.detectLocation')}
                    </Button>
                    <Button
                      size="sm"
                      onClick={() => {
                        setEditingAddrId(null);
                        setAddrForm({
                          label: 'Home',
                          addressType: 'home',
                          recipientName: user.fullName || '',
                          mobile: user.mobile || '',
                          line1: '',
                          landmark: '',
                          pincode: pincode || '462001',
                          city: 'Bhopal',
                          state: 'Madhya Pradesh',
                          isDefault: addresses.length === 0,
                        });
                        setShowAddrForm((s) => !s);
                      }}
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" /> {t('customer:checkout.addNewAddress')}
                    </Button>
                  </div>
                </div>

                {showAddrForm && (
                  <form onSubmit={handleSaveAddressForm} className="p-4 rounded-2xl bg-surface border border-blue-200 space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.addressType')}</label>
                        <select
                          value={addrForm.addressType}
                          onChange={(e) => {
                            const tp = e.target.value as 'home' | 'office' | 'other';
                            setAddrForm({
                              ...addrForm,
                              addressType: tp,
                              label: tp === 'home' ? 'Home' : tp === 'office' ? 'Work' : 'Other',
                            });
                          }}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        >
                          <option value="home">Home</option>
                          <option value="office">Work</option>
                          <option value="other">Other</option>
                        </select>
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.recipientName')}</label>
                        <input
                          required
                          value={addrForm.recipientName}
                          onChange={(e) => setAddrForm({ ...addrForm, recipientName: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.mobile')}</label>
                        <input
                          required
                          pattern="[6-9][0-9]{9}"
                          value={addrForm.mobile}
                          onChange={(e) => setAddrForm({ ...addrForm, mobile: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.line1')}</label>
                        <input
                          required
                          value={addrForm.line1}
                          onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.landmark')}</label>
                        <input
                          value={addrForm.landmark}
                          onChange={(e) => setAddrForm({ ...addrForm, landmark: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.pincode')}</label>
                        <input
                          required
                          pattern="\d{6}"
                          value={addrForm.pincode}
                          onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.city')}</label>
                        <input
                          required
                          value={addrForm.city}
                          onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                      <div>
                        <label className="font-bold text-slate-700 block mb-1">{t('customer:checkout.state')}</label>
                        <input
                          required
                          value={addrForm.state}
                          onChange={(e) => setAddrForm({ ...addrForm, state: e.target.value })}
                          className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                        />
                      </div>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input
                        type="checkbox"
                        checked={addrForm.isDefault}
                        onChange={(e) => setAddrForm({ ...addrForm, isDefault: e.target.checked })}
                      />
                      {t('customer:checkout.setDefault')}
                    </label>
                    <div className="flex gap-2">
                      <Button type="submit" size="sm" loading={busy}>
                        {t('customer:checkout.saveAddress')}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setShowAddrForm(false)}>
                        {isHindi ? 'रद्द करें' : 'Cancel'}
                      </Button>
                    </div>
                  </form>
                )}

                {addresses.length === 0 ? (
                  <p className="text-xs text-rose-600 font-semibold">
                    {isHindi ? 'कोई पता सहेजा नहीं गया है। कृपया नया पता जोड़ें।' : 'No saved addresses yet. Add a delivery address to continue.'}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {addresses.map((a) => {
                      const selected = activeAddressId === a._id;
                      return (
                        <div
                          key={a._id}
                          className={`p-3.5 rounded-xl border transition-all space-y-2 ${
                            selected ? 'border-blue-600 bg-blue-50/70' : 'border-slate-200 bg-white hover:border-slate-300'
                          }`}
                        >
                          <button type="button" onClick={() => void handleSelectAddress(a)} className="w-full text-left space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-black text-blue-700 uppercase">
                                {a.addressType || a.label} • {a.pincode}
                              </span>
                              {a.isDefault && <Badge tone="green">Default</Badge>}
                            </div>
                            <div className="text-sm font-bold text-slate-900">
                              {a.recipientName} <span className="text-xs font-normal text-slate-500">({a.mobile})</span>
                            </div>
                            <div className="text-xs text-slate-600">
                              {a.line1}
                              {a.landmark ? `, Near ${a.landmark}` : ''}, {a.city}, {a.state}
                            </div>
                          </button>
                          <div className="flex items-center gap-3 pt-1 border-t border-slate-200/60 text-[11px]">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingAddrId(a._id);
                                setAddrForm({
                                  label: a.label,
                                  addressType: (a.addressType as 'home' | 'office' | 'other') || 'home',
                                  recipientName: a.recipientName,
                                  mobile: a.mobile,
                                  line1: a.line1,
                                  landmark: a.landmark || '',
                                  pincode: a.pincode,
                                  city: a.city,
                                  state: a.state,
                                  isDefault: Boolean(a.isDefault),
                                });
                                setShowAddrForm(true);
                              }}
                              className="text-blue-700 font-semibold hover:underline inline-flex items-center gap-1"
                            >
                              <Edit2 className="w-3 h-3" /> {t('customer:checkout.editAddress')}
                            </button>
                            {!a.isDefault && (
                              <button
                                type="button"
                                onClick={() => void handleSetDefaultAddress(a._id)}
                                className="text-slate-600 font-semibold hover:underline"
                              >
                                {t('customer:checkout.setDefault')}
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => void handleDeleteAddress(a._id)}
                              className="text-rose-600 font-semibold hover:underline inline-flex items-center gap-1 ml-auto"
                            >
                              <Trash2 className="w-3 h-3" /> {t('customer:checkout.deleteAddress')}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {activeAddress && (
                  <div
                    className={`p-3 rounded-xl text-xs font-semibold flex items-center justify-between ${
                      locServiceable &&
                      (fulfillmentType === 'store_pickup' ||
                        activeGroups.every((g: { isServiceableForPincode?: boolean }) => Boolean(g.isServiceableForPincode)))
                        ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border border-rose-200 text-rose-800'
                    }`}
                  >
                    <span>
                      {locServiceable &&
                      (fulfillmentType === 'store_pickup' ||
                        activeGroups.every((g: { isServiceableForPincode?: boolean }) => Boolean(g.isServiceableForPincode)))
                        ? isHindi
                          ? `पता पिनकोड ${activeAddress.pincode} सेवा योग्य है।`
                          : `Address pincode ${activeAddress.pincode} verified for delivery.`
                        : isHindi
                          ? `एक या अधिक चयनित स्टोर पिनकोड ${activeAddress.pincode} पर डिलीवरी नहीं करते।`
                          : `One or more selected retailers do not deliver to ${activeAddress.pincode}. Choose another address or change store.`}
                    </span>
                    <Button size="sm" variant="outline" onClick={() => navigate('/stores')}>
                      {t('customer:checkout.changeStore')}
                    </Button>
                  </div>
                )}

                <div className="flex justify-end pt-2">
                  <Button disabled={!canAdvanceFromStep(1)} onClick={() => setCurrentStep(2)}>
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 2: CONFIRM RETAILER & DELIVERY + ORDER ITEMS */}
            {currentStep === 2 && (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <Store className="w-4 h-4 text-blue-600" /> {t('customer:checkout.stepRetailer')}
                  </h2>
                  <div className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await qc.invalidateQueries({ queryKey: ['checkout-session'] });
                        await qc.invalidateQueries({ queryKey: ['cart'] });
                        setInfoMsg(isHindi ? 'ताज़ा कीमतें और स्टॉक अपडेट किए गए।' : 'Latest prices and inventory re-verified.');
                      }}
                    >
                      <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'रीफ्रेश' : 'Refresh Stock'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => navigate('/stores')}>
                      {t('customer:checkout.changeStore')}
                    </Button>
                  </div>
                </div>

                {groups.length > 1 && (
                  <div className="space-y-1.5">
                    <label className="text-xs font-bold text-slate-700 block">
                      {isHindi ? 'ऑर्डर हेतु स्टोर चुनें:' : 'Select Retailer Scope:'}
                    </label>
                    <select
                      value={selectedShopCheckoutId}
                      onChange={(e) => setSelectedShopCheckoutId(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
                    >
                      <option value="">
                        {isHindi
                          ? `सभी ${groups.length} स्टोर एक साथ ऑर्डर करें (अलग-अलग ऑर्डर)`
                          : `Checkout all ${groups.length} stores (independent split orders)`}
                      </option>
                      {groups.map((g: { sellerId: string; sellerName: string; subtotalPaise: number }) => (
                        <option key={g.sellerId} value={g.sellerId}>
                          {g.sellerName} ({formatINR(g.subtotalPaise)})
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className="space-y-3">
                  {activeGroups.map(
                    (grp: {
                      sellerId: string;
                      sellerName: string;
                      estimatedDeliveryMins?: number;
                      minOrderPaise: number;
                      minOrderMet?: boolean;
                      remainingForMinOrderPaise?: number;
                      subtotalPaise: number;
                      effectiveDeliveryFeePaise: number;
                      freeDeliveryAbovePaise?: number;
                      isServiceableForPincode?: boolean;
                      canOrder?: boolean;
                      unavailableReason?: string | null;
                      pickupEnabled?: boolean;
                      items: Array<{
                        productId: string;
                        name: string;
                        brand?: string;
                        packSize: string;
                        variantLabel?: string;
                        image?: string;
                        quantity: number;
                        availableStock: number;
                        inStock: boolean;
                        mrpPaise?: number;
                        unitPricePaise: number;
                        discountPct?: number;
                        lineTotalPaise: number;
                      }>;
                    }) => {
                      const shopMeta = activeRetailersList.find((r) => r._id === grp.sellerId);
                      const minOk = grp.minOrderMet ?? grp.subtotalPaise >= (grp.minOrderPaise || 0);
                      const storeFee = fulfillmentType === 'store_pickup' ? 0 : grp.effectiveDeliveryFeePaise || 0;
                      return (
                        <div key={grp.sellerId} className="p-4 rounded-2xl bg-surface border border-slate-200 space-y-3">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="space-y-0.5">
                              <h3 className="text-sm sm:text-base font-black text-slate-900">{grp.sellerName}</h3>
                              <p className="text-xs text-slate-600">
                                {shopMeta?.address ? `${shopMeta.address}, ${shopMeta.city} - ${shopMeta.pincode}` : ''}
                              </p>
                            </div>
                            <Badge
                              tone={
                                grp.canOrder !== false &&
                                (fulfillmentType === 'store_pickup' || grp.isServiceableForPincode) &&
                                minOk
                                  ? 'green'
                                  : 'red'
                              }
                            >
                              {!minOk
                                ? isHindi
                                  ? `न्यूनतम शेष: ${formatINR(grp.remainingForMinOrderPaise ?? Math.max(0, grp.minOrderPaise - grp.subtotalPaise))}`
                                  : `Add ${formatINR(grp.remainingForMinOrderPaise ?? Math.max(0, grp.minOrderPaise - grp.subtotalPaise))} more`
                                : grp.canOrder !== false && (fulfillmentType === 'store_pickup' || grp.isServiceableForPincode)
                                  ? isHindi
                                    ? 'उपलब्ध व तैयार'
                                    : 'Verified & Ready'
                                  : grp.unavailableReason || 'Unavailable'}
                            </Badge>
                          </div>

                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-200/70 text-xs">
                            <div>
                              <span className="text-slate-400 block">{isHindi ? 'अनुमानित समय' : 'ETA'}</span>
                              <strong className="text-slate-800">{grp.estimatedDeliveryMins || shopMeta?.estimatedDeliveryMins || 20} mins</strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">{isHindi ? 'डिलीवरी शुल्क' : 'Delivery Charge'}</span>
                              <strong className="text-slate-800">
                                {storeFee ? formatINR(storeFee) : t('customer:cart.free')}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">{isHindi ? 'न्यूनतम ऑर्डर' : 'Min Order'}</span>
                              <strong className="text-slate-800">{formatINR(grp.minOrderPaise || 0)}</strong>
                            </div>
                            <div>
                              <span className="text-slate-400 block">{isHindi ? 'स्टोर पिकअप' : 'Store Pickup'}</span>
                              <strong className="text-slate-800">
                                {grp.pickupEnabled !== false ? (isHindi ? 'उपलब्ध' : 'Available') : isHindi ? 'बंद' : 'Unavailable'}
                              </strong>
                            </div>
                          </div>

                          <div className="divide-y divide-slate-200/60 border border-slate-200 rounded-xl bg-white">
                            {grp.items.map((it) => (
                              <div key={`${it.productId}-${it.variantLabel || 'base'}`} className="p-2.5 flex items-center gap-3 text-xs">
                                <img
                                  src={it.image || getProductArt(it.name)}
                                  alt={it.name}
                                  className="w-10 h-10 rounded-lg object-cover bg-surface shrink-0"
                                />
                                <div className="flex-1 min-w-0">
                                  <p className="font-bold text-slate-900 truncate">{it.name}</p>
                                  <p className="text-slate-500">
                                    {it.brand ? `${it.brand} • ` : ''}
                                    {it.variantLabel || it.packSize} • {formatINR(it.unitPricePaise)}
                                    {it.mrpPaise && it.mrpPaise > it.unitPricePaise ? (
                                      <span className="line-through text-slate-400 ml-1">{formatINR(it.mrpPaise)}</span>
                                    ) : null}
                                    {' '}× {it.quantity}
                                  </p>
                                  {it.availableStock < it.quantity && (
                                    <p className="text-[11px] font-bold text-rose-700 mt-0.5">
                                      Only {it.availableStock} units are currently available.
                                    </p>
                                  )}
                                </div>
                                <div className="text-right font-extrabold text-slate-900">{formatINR(it.lineTotalPaise)}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    }
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <div className="flex items-center gap-2">
                    <Button variant="outline" onClick={() => setCurrentStep(1)}>
                      <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                    </Button>
                    <Link to="/cart" className="text-xs font-bold text-blue-700 hover:underline px-2">
                      {isHindi ? 'कार्ट में मात्रा बदलें' : 'Edit Items in Cart'}
                    </Link>
                  </div>
                  <Button disabled={!canAdvanceFromStep(2)} onClick={() => setCurrentStep(3)}>
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 3: SELECT DELIVERY SLOT */}
            {currentStep === 3 && (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <Clock className="w-4 h-4 text-blue-600" /> {t('customer:checkout.stepSlot')}
                  </h2>
                  <Button size="sm" variant="ghost" onClick={() => void refetchSlots()}>
                    <RefreshCw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'ताज़ा करें' : 'Refresh'}
                  </Button>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1.5">
                    {isHindi ? 'डिलीवरी / पिकअप माध्यम' : 'Fulfillment Method'}
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    {(
                      [
                        ['shop_delivery', isHindi ? 'किराना स्टोर डिलीवरी' : 'Kirana Store Delivery'],
                        ['platform_delivery', isHindi ? 'प्लेटफ़ॉर्म पार्टनर' : 'Platform Delivery Partner'],
                        ['store_pickup', isHindi ? 'स्टोर से स्वयं पिकअप (मुफ़्त)' : 'Self Store Pickup (Free)'],
                      ] as const
                    ).map(([val, lbl]) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => {
                          setFulfillmentType(val);
                          void saveDraft({ fulfillmentType: val });
                        }}
                        className={`p-2.5 rounded-xl border text-xs font-bold text-left ${
                          fulfillmentType === val ? 'border-blue-600 bg-blue-50 text-blue-900' : 'border-slate-200 text-slate-700'
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex gap-2">
                  {(['Today', 'Tomorrow'] as const).map((day) => (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSlotDateTab(day)}
                      className={`px-4 py-1.5 rounded-xl text-xs font-extrabold border ${
                        slotDateTab === day
                          ? 'bg-blue-600 text-white border-blue-600'
                          : 'bg-white text-slate-700 border-slate-200'
                      }`}
                    >
                      {day === 'Today' ? t('customer:checkout.today') : t('customer:checkout.tomorrow')}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {filteredSlots.map((slot) => {
                    const isSelected = deliverySlot === slot.slotKey;
                    const isReservedHere = isSelected && Boolean(slotReservationId);
                    return (
                      <div
                        key={slot.slotKey}
                        className={`p-3 rounded-xl border transition-all flex items-center justify-between gap-2 ${
                          !slot.available
                            ? 'bg-slate-50 border-slate-200 opacity-60'
                            : isSelected
                              ? 'border-blue-600 bg-blue-50'
                              : 'border-slate-200 bg-white hover:border-blue-300'
                        }`}
                      >
                        <div className="text-left space-y-0.5">
                          <div className="text-xs font-extrabold text-slate-900">
                            {isHindi ? slot.windowLabelHi : slot.windowLabel}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {slot.available
                              ? `${slot.remainingCapacity} ${isHindi ? 'स्लॉट शेष' : 'spots open'}`
                              : slot.reason || (isHindi ? 'अनुपलब्ध' : 'Unavailable')}
                          </div>
                        </div>
                        <Button
                          size="sm"
                          variant={isReservedHere ? 'primary' : 'outline'}
                          disabled={!slot.available || slotBusy}
                          onClick={() => void handleReserveSlot(slot)}
                        >
                          {isReservedHere
                            ? isHindi
                              ? 'चयनित ✓'
                              : 'Reserved ✓'
                            : t('customer:checkout.reserveSlot')}
                        </Button>
                      </div>
                    );
                  })}
                </div>

                {activeGroups.length > 1 && session?.deliverySlotsByShop && (
                  <div className="p-3.5 rounded-xl bg-surface border border-slate-200 space-y-2.5 text-xs">
                    <div className="font-extrabold text-slate-900">
                      {isHindi ? 'प्रत्येक स्टोर के लिए स्लॉट चुनें (वैकल्पिक):' : 'Per-Store Delivery Slot Selection (Optional):'}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {activeGroups.map((g: { sellerId: string; sellerName: string }) => {
                        const shopSlotList: DynamicSlot[] = session.deliverySlotsByShop?.[g.sellerId]?.slots || [];
                        const curKey = deliverySlotsByShopSelection[g.sellerId] || deliverySlot;
                        return (
                          <div key={g.sellerId} className="space-y-1">
                            <span className="font-bold text-slate-700 block truncate">{g.sellerName}</span>
                            <select
                              value={curKey}
                              onChange={async (e) => {
                                const chosenKey = e.target.value;
                                setDeliverySlotsByShopSelection((prev) => ({ ...prev, [g.sellerId]: chosenKey }));
                                try {
                                  const rsv = await api.post('/checkout/slots/reserve', {
                                    shopId: g.sellerId,
                                    pincode: activeCheckoutPincode,
                                    slotKey: chosenKey,
                                    fulfillmentType,
                                  });
                                  setSlotReservationsByShop((prev) => ({
                                    ...prev,
                                    [g.sellerId]: String(rsv.data.data.reservation._id),
                                  }));
                                } catch (err) {
                                  setError(getApiError(err));
                                }
                              }}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg bg-white text-xs font-semibold"
                            >
                              {shopSlotList
                                .filter((s) => s.available)
                                .map((s) => (
                                  <option key={s.slotKey} value={s.slotKey}>
                                    {s.dateLabel} • {isHindi ? s.windowLabelHi : s.windowLabel}
                                  </option>
                                ))}
                            </select>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {slotReservationId && slotReservedUntil && (
                  <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center justify-between">
                    <span>
                      {t('customer:checkout.slotReserved')} (till {new Date(slotReservedUntil).toLocaleTimeString()})
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        await api.delete(`/checkout/slots/reserve/${slotReservationId}`);
                        setSlotReservationId(null);
                        setSlotReservedUntil(null);
                        void refetchSlots();
                      }}
                      className="text-rose-600 font-bold underline"
                    >
                      {isHindi ? 'मुक्त करें' : 'Release'}
                    </button>
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setCurrentStep(2)}>
                    <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                  </Button>
                  <Button disabled={!canAdvanceFromStep(3)} onClick={() => setCurrentStep(4)}>
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 4: DELIVERY INSTRUCTIONS */}
            {currentStep === 4 && (
              <Card className="p-5 space-y-4">
                <h2 className="text-base font-extrabold text-slate-900">
                  {t('customer:checkout.stepInstructions')}
                </h2>
                <div className="flex flex-wrap gap-1.5">
                  {(isHindi
                    ? ['दरवाजे पर छोड़ दें', 'डिलीवरी से पहले कॉल करें', 'घंटी बजाएं', 'सुरक्षा गार्ड को दें']
                    : ['Leave at the door', 'Call before delivery', 'Ring the doorbell', 'Hand over to security']
                  ).map((chip) => (
                    <button
                      key={chip}
                      type="button"
                      onClick={() =>
                        setDeliveryInstructions((prev) => {
                          const next = prev ? `${prev}; ${chip}` : chip;
                          return next.slice(0, MAX_INSTRUCTIONS_LEN);
                        })
                      }
                      className="px-2.5 py-1 rounded-full bg-surface border border-slate-200 text-xs font-semibold text-slate-700 hover:border-blue-400"
                    >
                      + {chip}
                    </button>
                  ))}
                </div>
                <div>
                  <textarea
                    rows={3}
                    maxLength={MAX_INSTRUCTIONS_LEN}
                    value={deliveryInstructions}
                    onChange={(e) => setDeliveryInstructions(e.target.value)}
                    placeholder={isHindi ? 'वैकल्पिक डिलीवरी निर्देश (अधिकतम 300 अक्षर)...' : 'Optional delivery instructions (max 300 characters). Do not enter card/PIN info...'}
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs bg-white"
                  />
                  <div className="flex justify-between text-[11px] text-slate-400 mt-1">
                    <span>{isHindi ? 'भुगतान कार्ड या CVV विवरण यहाँ न लिखें।' : 'Never enter payment card numbers, CVV, or PINs here.'}</span>
                    <span>
                      {deliveryInstructions.length}/{MAX_INSTRUCTIONS_LEN}
                    </span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-extrabold text-slate-800 mb-1.5">
                    {isHindi ? 'यदि कोई आइटम स्टॉक में न हो तो' : 'Substitution Preference'}
                  </label>
                  <select
                    value={substitutionPreference}
                    onChange={(e) => setSubstitutionPreference(e.target.value as typeof substitutionPreference)}
                    className="w-full px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-semibold bg-white"
                  >
                    <option value="contact_before_replace">{isHindi ? 'बदलने से पहले संपर्क करें' : 'Contact me before replacement'}</option>
                    <option value="accept_similar">{isHindi ? 'समान आइटम स्वीकार करें' : 'Accept similar brand/pack'}</option>
                    <option value="cancel_item">{isHindi ? 'केवल उपलब्ध आइटम भेजें' : 'Cancel unavailable item'}</option>
                  </select>
                </div>

                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setCurrentStep(3)}>
                    <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                  </Button>
                  <Button
                    onClick={async () => {
                      await saveDraft({ deliveryInstructions, substitutionPreference });
                      setCurrentStep(5);
                    }}
                  >
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 5: APPLY COUPON & LOYALTY */}
            {currentStep === 5 && (
              <Card className="p-5 space-y-4">
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Tag className="w-4 h-4 text-blue-600" /> {t('customer:checkout.stepCoupon')}
                </h2>

                <div className="flex gap-2">
                  <input
                    type="text"
                    value={couponInput}
                    onChange={(e) => setCouponInput(e.target.value.toUpperCase())}
                    placeholder={t('customer:checkout.couponPlaceholder')}
                    className="flex-1 px-3 py-2.5 border border-slate-200 rounded-xl text-xs font-bold uppercase bg-white"
                  />
                  <Button size="sm" onClick={() => void handleApplyCoupon(couponInput)}>
                    {t('customer:checkout.applyCoupon')}
                  </Button>
                </div>

                {cart?.appliedCoupon && (
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between text-xs text-emerald-900 font-bold">
                    <span>
                      {cart.appliedCoupon.code} — {cart.appliedCoupon.title} (-{formatINR(cart.appliedCoupon.discountPaise)})
                    </span>
                    <button type="button" onClick={() => void handleRemoveCoupon()} className="text-rose-600 underline">
                      {t('customer:checkout.removeCoupon')}
                    </button>
                  </div>
                )}
                {cart?.couponError && (
                  <p className="text-xs font-semibold text-amber-800 bg-amber-50 p-2.5 rounded-xl border border-amber-200">
                    {cart.couponError}
                  </p>
                )}

                {(eligiblePromos?.coupons?.length || 0) > 0 && (
                  <div className="space-y-2">
                    <span className="text-xs font-bold text-slate-600 block">
                      {isHindi ? 'उपलब्ध कूपन:' : 'Available Eligible Coupons:'}
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      {eligiblePromos.coupons.map(
                        (c: {
                          _id: string;
                          code: string;
                          title: string;
                          description?: string;
                          discountType: string;
                          discountValue: number;
                          minOrderPaise: number;
                          maxDiscountPaise?: number;
                          validUntil?: string;
                        }) => (
                          <div key={c._id} className="p-3 rounded-xl bg-surface border border-slate-200 flex items-start justify-between gap-2 text-xs">
                            <div className="space-y-0.5">
                              <div className="font-black text-blue-700">{c.code}</div>
                              <div className="font-bold text-slate-900">{c.title}</div>
                              <div className="text-[11px] text-slate-500">
                                Min order: {formatINR(c.minOrderPaise || 0)}
                                {c.maxDiscountPaise ? ` • Max ${formatINR(c.maxDiscountPaise)}` : ''}
                              </div>
                              {c.validUntil && (
                                <div className="text-[10px] text-slate-400">
                                  Expires {new Date(c.validUntil).toLocaleDateString()}
                                </div>
                              )}
                            </div>
                            <Button size="sm" variant="outline" onClick={() => void handleApplyCoupon(c.code)}>
                              {t('customer:checkout.applyCoupon')}
                            </Button>
                          </div>
                        )
                      )}
                    </div>
                  </div>
                )}

                {(cart?.availableLoyaltyPoints > 0 || cart?.loyaltyPointsRedeemed > 0) && (
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2 text-xs">
                    <div className="flex justify-between font-bold text-amber-900">
                      <span>{isHindi ? 'लॉयल्टी पॉइंट्स रिडीम करें' : 'Redeem Loyalty Points'}</span>
                      <span>{cart.availableLoyaltyPoints} pts</span>
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="number"
                        min={0}
                        max={cart.availableLoyaltyPoints}
                        value={loyaltyInput}
                        onChange={(e) => setLoyaltyInput(e.target.value)}
                        className="flex-1 px-2.5 py-1.5 border border-amber-200 rounded-lg bg-white text-xs"
                      />
                      <Button size="sm" variant="outline" onClick={() => void handleApplyLoyalty(Number(loyaltyInput) || 0)}>
                        {isHindi ? 'लागू करें' : 'Apply'}
                      </Button>
                      {cart.loyaltyPointsRedeemed > 0 && (
                        <Button size="sm" variant="ghost" onClick={() => void handleApplyLoyalty(0)}>
                          {t('customer:checkout.removeCoupon')}
                        </Button>
                      )}
                    </div>
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setCurrentStep(4)}>
                    <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                  </Button>
                  <Button onClick={() => setCurrentStep(6)}>
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 6: SELECT PAYMENT METHOD */}
            {currentStep === 6 && (
              <Card className="p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                    <Wallet className="w-4 h-4 text-blue-600" /> {t('customer:checkout.stepPayment')}
                  </h2>
                  <Badge tone={session?.paymentGatewayMode === 'sandbox' ? 'amber' : 'green'}>
                    <Lock className="w-3 h-3 inline mr-1" />
                    {session?.paymentGatewayMode === 'sandbox' ? 'Sandbox Gateway Verification' : 'Live Encrypted Gateway'}
                  </Badge>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {paymentMethods.map((pm) => {
                    if (pm.mode === 'card') {
                      // Render separate selectable Debit & Credit Card options sharing verified gateway tokenization
                      return (
                        <React.Fragment key="card-split">
                          {(['debit_card', 'credit_card'] as const).map((subMode) => (
                            <button
                              key={subMode}
                              type="button"
                              disabled={!pm.available}
                              onClick={() => {
                                setPaymentChoice(subMode);
                                void saveDraft({ paymentMode: 'card' });
                              }}
                              className={`text-left p-3.5 rounded-xl border transition-all ${
                                !pm.available
                                  ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                                  : paymentChoice === subMode
                                    ? 'border-blue-600 bg-blue-50'
                                    : 'border-slate-200 bg-white hover:border-blue-300'
                              }`}
                            >
                              <div className="flex items-center justify-between text-xs font-extrabold text-slate-900">
                                <span className="flex items-center gap-1.5">
                                  <CreditCard className="w-3.5 h-3.5 text-blue-600" />
                                  {subMode === 'debit_card'
                                    ? isHindi
                                      ? 'डेबिट कार्ड (RuPay / Visa / Mastercard)'
                                      : 'Debit Card (Tokenized 3DS)'
                                    : isHindi
                                      ? 'क्रेडिट कार्ड (Visa / Mastercard / RuPay)'
                                      : 'Credit Card (Tokenized 3DS)'}
                                </span>
                                {pm.isSandbox && <Badge tone="amber">Sandbox</Badge>}
                              </div>
                              <p className="text-[11px] text-slate-500 mt-1">
                                {pm.disabledReason || (isHindi ? 'कोई कच्चा कार्ड डेटा संग्रहीत नहीं किया जाता' : 'Gateway hosted flow — no raw card/CVV stored')}
                              </p>
                            </button>
                          ))}
                        </React.Fragment>
                      );
                    }

                    const icon =
                      pm.mode === 'upi' ? (
                        <Smartphone className="w-3.5 h-3.5 text-blue-600" />
                      ) : pm.mode === 'netbanking' ? (
                        <Landmark className="w-3.5 h-3.5 text-blue-600" />
                      ) : (
                        <Building2 className="w-3.5 h-3.5 text-blue-600" />
                      );
                    const isSelected = paymentChoice === pm.mode;

                    return (
                      <button
                        key={pm.mode}
                        type="button"
                        disabled={!pm.available && pm.mode !== 'lender_financing'}
                        onClick={() => {
                          if (!pm.available && pm.mode !== 'lender_financing') return;
                          setPaymentChoice(pm.mode as UiPaymentOption);
                          void saveDraft({ paymentMode: pm.mode });
                        }}
                        className={`text-left p-3.5 rounded-xl border transition-all ${
                          !pm.available && pm.mode !== 'lender_financing'
                            ? 'bg-slate-50 border-slate-200 opacity-60 cursor-not-allowed'
                            : isSelected
                              ? 'border-blue-600 bg-blue-50'
                              : 'border-slate-200 bg-white hover:border-blue-300'
                        }`}
                      >
                        <div className="flex items-center justify-between text-xs font-extrabold text-slate-900">
                          <span className="flex items-center gap-1.5">
                            {icon} {isHindi ? pm.labelHi : pm.label}
                          </span>
                          {pm.feePaise > 0 && <Badge tone="amber">+{formatINR(pm.feePaise)}</Badge>}
                        </div>
                        <p className="text-[11px] text-slate-500 mt-1">
                          {pm.available
                            ? pm.mode === 'cash'
                              ? isHindi
                                ? 'डिलीवरी पर भुगतान (तब तक अवैतनिक)'
                                : 'Unpaid until verified delivery collection'
                              : pm.mode === 'shopkeeper_credit'
                                ? `Available: ${formatINR(Number(pm.details?.availableCreditPaise || 0))} / Limit ${formatINR(Number(pm.details?.creditLimitPaise || 0))}`
                                : pm.mode === 'upi'
                                  ? 'GPay, PhonePe, Paytm, BHIM • Server Verified'
                                  : isHindi
                                    ? 'सत्यापित गेटवे प्रवाह'
                                    : 'Verified gateway/provider flow'
                            : pm.disabledReason}
                        </p>
                      </button>
                    );
                  })}
                </div>

                {/* Retailer Khata Credit details when selected */}
                {paymentChoice === 'shopkeeper_credit' && selectedMethodInfo?.available && (
                  <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200 text-xs grid grid-cols-2 sm:grid-cols-5 gap-2">
                    <div>
                      <span className="text-slate-500 block">Credit Limit</span>
                      <strong>{formatINR(Number(selectedMethodInfo.details?.creditLimitPaise || 0))}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Outstanding</span>
                      <strong>{formatINR(Number(selectedMethodInfo.details?.outstandingPaise || 0))}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Available</span>
                      <strong className="text-emerald-700">
                        {formatINR(Number(selectedMethodInfo.details?.availableCreditPaise || 0))}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Tenure</span>
                      <strong>{String(selectedMethodInfo.details?.durationDays || 15)} days</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block">Expected Due Date</span>
                      <strong>
                        {selectedMethodInfo.details?.expectedDueDate
                          ? new Date(String(selectedMethodInfo.details.expectedDueDate)).toLocaleDateString('en-IN')
                          : '—'}
                      </strong>
                    </div>
                  </div>
                )}

                {selectedMethodInfo?.mode === 'shopkeeper_credit' &&
                  Boolean(selectedMethodInfo.details?.requiresTermsAcceptance) &&
                  !selectedMethodInfo.details?.termsAccepted &&
                  Boolean(selectedMethodInfo.details?.accountId) && (
                    <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                      <p className="font-bold text-amber-950">
                        {isHindi
                          ? 'Pay Later / उधार विकल्प सक्षम करने के लिए कृपया क्रेडिट शर्तें स्वीकार करें।'
                          : 'Accept Retailer Credit / Udhaar terms to unlock Pay Later checkout.'}
                      </p>
                      <Button
                        size="sm"
                        type="button"
                        onClick={async () => {
                          try {
                            await api.post(`/khata/my/${String(selectedMethodInfo.details.accountId)}/accept-terms`, {
                              termsAccepted: true,
                              termsVersion: String(selectedMethodInfo.details?.termsVersion || 'v1.0'),
                              acceptanceMethod: 'checkout_modal',
                            });
                            await qc.invalidateQueries({ queryKey: ['checkout-session'] });
                            await qc.invalidateQueries({ queryKey: ['my-khata'] });
                          } catch {
                            // handled by global error
                          }
                        }}
                      >
                        {isHindi ? 'क्रेडिट शर्तें स्वीकार करें' : 'Accept Credit Terms & Continue'}
                      </Button>
                    </div>
                  )}

                {/* Third-Party Lender section */}
                {paymentChoice === 'lender_financing' && (
                  <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl text-xs space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-amber-950">
                          {isHindi ? 'तृतीय-पक्ष ऋणदाता क्रेडिट' : 'Third-Party Lender Credit'} (
                          {session?.lenderMode === 'mock' ? 'Sandbox NBFC' : 'Live Regulated NBFC'})
                        </p>
                        <p className="text-[11px] text-amber-800">
                          {isHindi
                            ? 'चयन से पहले ऋणदाता की शर्तें, ब्याज, शुल्क और उपलब्ध सीमा देखें। कार्ट व डिलीवरी विवरण सुरक्षित रहते हैं।'
                            : 'Select an approved lender facility to review terms before authorizing utilization. Cart & delivery details are preserved.'}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate('/dashboard/customer?tab=credit&subtab=lender&from=checkout')}
                        >
                          {isHindi ? 'ऋणदाता उत्पाद देखें / आवेदन करें →' : 'Browse Lenders & Apply →'}
                        </Button>
                        {Boolean(selectedMethodInfo?.details?.hasLiveLenderReady) && session?.lenderMode === 'mock' && (
                          <Button size="sm" variant="ghost" onClick={() => setShowLenderApply((s) => !s)}>
                            {isHindi ? '+ त्वरित सैंडबॉक्स जांच' : '+ Quick Sandbox Apply'}
                          </Button>
                        )}
                      </div>
                    </div>

                    {showLenderApply && (
                      <div className="p-3 rounded-xl bg-white border border-amber-200 space-y-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <label className="font-bold block mb-1">Tenure (Days)</label>
                            <select
                              value={lenderTenure}
                              onChange={(e) => setLenderTenure(Number(e.target.value))}
                              className="w-full px-2.5 py-1.5 border border-slate-200 rounded-lg"
                            >
                              <option value={15}>15 Days</option>
                              <option value={30}>30 Days</option>
                              <option value={60}>60 Days</option>
                            </select>
                          </div>
                          <div>
                            <span className="font-bold block mb-1">Estimated Amount</span>
                            <div className="py-1.5 font-black text-slate-900">{formatINR(grandTotalPayable)}</div>
                          </div>
                        </div>
                        <label className="flex items-start gap-2">
                          <input type="checkbox" checked={lenderConsent} onChange={(e) => setLenderConsent(e.target.checked)} />
                          <span>I provide explicit RBI borrower consent to fetch Key Fact Statement (KFS) &amp; APR schedule.</span>
                        </label>
                        <label className="flex items-start gap-2">
                          <input type="checkbox" checked={lenderKycConfirm} onChange={(e) => setLenderKycConfirm(e.target.checked)} />
                          <span>I confirm KYC details for partner NBFC underwriting.</span>
                        </label>
                        <Button
                          size="sm"
                          disabled={!lenderConsent || !lenderKycConfirm || busy}
                          onClick={handleApplyLender}
                        >
                          Submit Partner Application
                        </Button>
                      </div>
                    )}

                    {((selectedMethodInfo?.details?.approvedFacilities as Array<{ _id: string; facilityRef: string; lenderName: string; productName: string; availableCreditPaise: number; approvedLimitPaise: number; aprBps: number; processingFeePaise?: number; tenureDays?: number; isTestData?: boolean }>) || []).length > 0 && (
                      <div className="space-y-2">
                        <label className="font-bold text-slate-800 block">
                          {isHindi ? 'स्वीकृत ऋणदाता सुविधा चुनें:' : 'Select Approved Lender Facility:'}
                        </label>
                        <select
                          value={lenderFacilityId}
                          onChange={(e) => {
                            setLenderFacilityId(e.target.value);
                            setLenderApplicationId('');
                          }}
                          className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-white"
                        >
                          <option value="">{isHindi ? '-- स्वीकृत सुविधा चुनें --' : '-- Choose Approved Facility --'}</option>
                          {((selectedMethodInfo?.details?.approvedFacilities as Array<{ _id: string; facilityRef: string; lenderName: string; productName: string; availableCreditPaise: number; approvedLimitPaise: number; aprBps: number; isTestData?: boolean }>) || []).map((f) => (
                            <option key={f._id} value={f._id}>
                              {f.lenderName} ({f.productName}) • {f.facilityRef} — Available {formatINR(f.availableCreditPaise)} / Limit {formatINR(f.approvedLimitPaise)} • APR {(f.aprBps / 100).toFixed(1)}% {f.isTestData ? '• SANDBOX' : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {((selectedMethodInfo?.details?.approvedLoans as Array<{ _id: string; applicationNumber: string; approvedLimitPaise: number; aprBps: number; isTestData?: boolean }>) || []).length > 0 ? (
                      <select
                        value={lenderApplicationId}
                        onChange={(e) => {
                          setLenderApplicationId(e.target.value);
                          setLenderFacilityId('');
                        }}
                        className="w-full px-3 py-2 border border-amber-300 rounded-lg bg-white"
                      >
                        <option value="">{isHindi ? '-- स्वीकृत आवेदन चुनें --' : '-- Or Choose Approved Application --'}</option>
                        {((selectedMethodInfo?.details?.approvedLoans as Array<{ _id: string; applicationNumber: string; approvedLimitPaise: number; aprBps: number; isTestData?: boolean }>) || []).map((l) => (
                          <option key={l._id} value={l._id}>
                            {l.applicationNumber} — Limit {formatINR(l.approvedLimitPaise)} (APR {(l.aprBps / 100).toFixed(1)}%{' '}
                            {l.isTestData ? '• TEST DATA' : ''})
                          </option>
                        ))}
                      </select>
                    ) : ((selectedMethodInfo?.details?.approvedFacilities as any[]) || []).length === 0 ? (
                      <p className="text-amber-900 font-semibold">{selectedMethodInfo?.disabledReason}</p>
                    ) : null}
                  </div>
                )}

                <div className="flex justify-between pt-2">
                  <Button variant="outline" onClick={() => setCurrentStep(5)}>
                    <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                  </Button>
                  <Button
                    disabled={
                      !selectedMethodInfo?.available ||
                      (backendPaymentMode === 'lender_financing' && !lenderApplicationId && !lenderFacilityId)
                    }
                    onClick={() => {
                      setCurrentStep(7);
                      void refetchReview();
                    }}
                  >
                    {t('customer:checkout.continue')} <ChevronRight className="w-4 h-4 ml-1" />
                  </Button>
                </div>
              </Card>
            )}

            {/* STEP 7 & STEP 8: ORDER REVIEW & CONFIRM */}
            {currentStep >= 7 && (
              <Card className="p-5 space-y-5">
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-blue-600" />{' '}
                  {currentStep === 7 ? t('customer:checkout.stepReview') : t('customer:checkout.stepConfirm')}
                </h2>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                  <div className="p-3.5 rounded-xl bg-surface border border-slate-200 space-y-1">
                    <div className="flex justify-between items-center font-extrabold text-slate-900">
                      <span>{isHindi ? 'ग्राहक व पता' : 'Customer & Delivery Address'}</span>
                      <button type="button" onClick={() => setCurrentStep(1)} className="text-blue-700 underline">
                        {t('customer:checkout.editAddress')}
                      </button>
                    </div>
                    <p className="font-bold text-slate-800">
                      {activeAddress?.recipientName} ({activeAddress?.mobile})
                    </p>
                    <p className="text-slate-600">
                      {activeAddress?.line1}, {activeAddress?.city} - {activeAddress?.pincode}
                    </p>
                    {session?.customer?.email && <p className="text-slate-500">{session.customer.email}</p>}
                  </div>

                  <div className="p-3.5 rounded-xl bg-surface border border-slate-200 space-y-1">
                    <div className="flex justify-between items-center font-extrabold text-slate-900">
                      <span>{isHindi ? 'स्टोर, स्लॉट व भुगतान' : 'Retailer, Slot & Payment'}</span>
                      <button type="button" onClick={() => setCurrentStep(3)} className="text-blue-700 underline">
                        {t('customer:checkout.editAddress')}
                      </button>
                    </div>
                    <p className="font-bold text-slate-800">{retailer?.name || primaryGroup?.sellerName}</p>
                    <p className="text-slate-600">
                      Slot: {selectedSlotObj ? `${selectedSlotObj.dateLabel} • ${selectedSlotObj.windowLabel}` : deliverySlot}
                    </p>
                    <p className="text-slate-600">
                      Payment: <strong>{isHindi ? selectedMethodInfo?.labelHi : selectedMethodInfo?.label}</strong>
                    </p>
                    {deliveryInstructions && <p className="text-slate-500 italic">"{deliveryInstructions}"</p>}
                  </div>
                </div>

                {/* Per-Retailer Consolidated Financial Breakdown for Multi-Store */}
                {activeGroups.length > 1 && (
                  <div className="space-y-2">
                    <h3 className="text-xs font-extrabold text-slate-700 uppercase">
                      {isHindi ? 'स्टोर-वार बिल सारांश' : 'Retailer-Wise Order Breakdown'}
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                      {activeGroups.map((g: { sellerId: string; sellerName: string; subtotalPaise: number; effectiveDeliveryFeePaise: number; taxPaise?: number }) => {
                        const gDel = fulfillmentType === 'store_pickup' ? 0 : g.effectiveDeliveryFeePaise || 0;
                        const gTax = g.taxPaise || 0;
                        return (
                          <div key={g.sellerId} className="p-3 rounded-xl bg-surface border border-slate-200 space-y-1">
                            <div className="font-extrabold text-slate-900">{g.sellerName}</div>
                            <div className="flex justify-between text-slate-600">
                              <span>{t('customer:cart.subtotal')}</span>
                              <span>{formatINR(g.subtotalPaise)}</span>
                            </div>
                            <div className="flex justify-between text-slate-600">
                              <span>{t('customer:checkout.deliveryChargesLabel')}</span>
                              <span>{gDel === 0 ? t('customer:cart.free') : formatINR(gDel)}</span>
                            </div>
                            <div className="flex justify-between font-bold text-slate-900 pt-1 border-t border-slate-200/70">
                              <span>{isHindi ? 'स्टोर योग' : 'Store Total'}</span>
                              <span>{formatINR(g.subtotalPaise + gDel + gTax)}</span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Items review */}
                <div className="space-y-2">
                  <h3 className="text-xs font-extrabold text-slate-700 uppercase">
                    {isHindi ? 'ऑर्डर आइटम' : 'Ordered Products'} ({activeGroups.reduce((s: number, g: { items: unknown[] }) => s + g.items.length, 0)})
                  </h3>
                  <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white">
                    {activeGroups.flatMap((g: { items: Array<{ productId: string; name: string; brand?: string; packSize: string; variantLabel?: string; image?: string; quantity: number; mrpPaise?: number; unitPricePaise: number; discountPaise?: number; lineTotalPaise: number }> }) =>
                      g.items.map((it) => (
                        <div key={`${it.productId}-${it.variantLabel || 'base'}`} className="p-3 flex items-center gap-3 text-xs">
                          <img
                            src={it.image || getProductArt(it.name)}
                            alt={it.name}
                            className="w-10 h-10 rounded-lg object-cover bg-surface shrink-0"
                          />
                          <div className="flex-1 min-w-0">
                            <p className="font-bold text-slate-900 truncate">{it.name}</p>
                            <p className="text-slate-500">
                              {it.brand ? `${it.brand} • ` : ''}
                              {it.variantLabel || it.packSize} • {formatINR(it.unitPricePaise)}
                              {it.mrpPaise && it.mrpPaise > it.unitPricePaise ? (
                                <span className="line-through text-slate-400 ml-1">{formatINR(it.mrpPaise)}</span>
                              ) : null}
                              {' '}× {it.quantity}
                            </p>
                          </div>
                          <div className="text-right font-extrabold text-slate-900">{formatINR(it.lineTotalPaise)}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>

                {/* Pending Gateway Verification Recovery Panel */}
                {pendingPaymentActions.length > 0 && (
                  <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 text-xs space-y-2.5">
                    <div className="flex items-center gap-2 font-extrabold text-amber-950">
                      <AlertTriangle className="w-4 h-4 text-amber-600" />
                      {isHindi
                        ? `ऑर्डर दर्ज हो गया (${pendingPaymentActions.map((a) => a.orderNumber).join(', ')}) — गेटवे भुगतान सत्यापन आवश्यक है`
                        : `Order Created (${pendingPaymentActions.map((a) => a.orderNumber).join(', ')}) — Complete Verified Gateway Payment`}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        loading={busy}
                        onClick={() => void verifyPendingPayments(pendingPaymentActions, pendingOrdersSnapshot, true)}
                      >
                        {isHindi ? 'सत्यापित भुगतान पूर्ण करें' : 'Complete Verified Payment'}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy}
                        onClick={() => void handleRetryPayment()}
                      >
                        {isHindi ? 'भुगतान पुनः प्रयास करें' : 'Retry Payment'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        disabled={busy}
                        onClick={() => void verifyPendingPayments(pendingPaymentActions, pendingOrdersSnapshot, false)}
                      >
                        {isHindi ? 'भुगतान रद्द / विफल जांचें' : 'Cancel / Test Payment Failed'}
                      </Button>
                    </div>
                  </div>
                )}

                {((pendingPriceChanges.length > 0 || cart?.hasPriceChanges) && !priceChangesAcknowledged) && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 space-y-2 text-xs text-amber-950">
                    <p className="font-extrabold">{t('customer:cart.priceChangedTitle')}</p>
                    <div className="space-y-1">
                      {(pendingPriceChanges.length > 0 ? pendingPriceChanges : cart?.priceChanges || []).map(
                        (pc: { productId: string; name: string; previousPricePaise: number; currentPricePaise: number }) => (
                          <div key={pc.productId} className="flex justify-between text-[11px]">
                            <span className="truncate pr-2">{pc.name}</span>
                            <span className="font-bold whitespace-nowrap">
                              {formatINR(pc.previousPricePaise)} → {formatINR(pc.currentPricePaise)}
                            </span>
                          </div>
                        )
                      )}
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api.post('/carts/acknowledge-price-changes', { mode: 'b2c', pincode: activeCheckoutPincode });
                        } catch {
                          /* fallback to checkout flag */
                        }
                        setPriceChangesAcknowledged(true);
                        setPendingPriceChanges([]);
                        setError('');
                        await qc.invalidateQueries({ queryKey: ['checkout-session'] });
                      }}
                    >
                      {t('customer:cart.acknowledgePrice')}
                    </Button>
                  </div>
                )}

                <label className="flex items-start gap-2 text-xs text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={reviewConfirmed} onChange={(e) => setReviewConfirmed(e.target.checked)} className="mt-0.5" />
                  <span>
                    {isHindi
                      ? 'मैंने डिलीवरी पता, स्टोर, स्लॉट, भुगतान विधि और कुल देय राशि की समीक्षा कर ली है।'
                      : 'I have reviewed the delivery address, retailer, delivery slot, payment method & final payable total.'}
                  </span>
                </label>

                <div className="flex flex-wrap justify-between gap-2 pt-2">
                  <Button variant="outline" onClick={() => setCurrentStep(6)}>
                    <ChevronLeft className="w-4 h-4 mr-1" /> {t('customer:checkout.back')}
                  </Button>
                  {pendingPaymentActions.length === 0 && (
                    <Button
                      size="lg"
                      loading={busy}
                      disabled={
                        activeGroups.length === 0 ||
                        !canAdvanceFromStep(1) ||
                        !canAdvanceFromStep(2) ||
                        !selectedMethodInfo?.available
                      }
                      onClick={handleCheckout}
                    >
                      <CreditCard className="w-4 h-4 mr-1" /> {t('customer:checkout.placeOrder')}
                    </Button>
                  )}
                </div>
              </Card>
            )}
          </div>

          {/* Desktop Persistent Order Summary Sidebar */}
          <div className="hidden lg:block lg:col-span-4 space-y-4">
            <Card className="p-5 space-y-4 sticky top-24">
              <h2 className="text-base font-extrabold text-slate-900">{t('customer:checkout.stepSummary')}</h2>
              {renderFinancialSummary()}
              <div className="pt-2 border-t border-slate-100 text-[11px] text-slate-500 space-y-1">
                <p className="flex items-center gap-1.5">
                  <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  {isHindi ? 'सर्वर-सत्यापित मूल्य, स्टॉक और कर गणना' : 'Backend-calculated prices, stock & GST'}
                </p>
                <p className="flex items-center gap-1.5">
                  <Lock className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                  {isHindi ? 'डुप्लिकेट ऑर्डर सुरक्षा (Idempotency Key)' : 'Idempotent single-submission protection'}
                </p>
              </div>
            </Card>
          </div>
        </div>
      )}
    </div>
  );
}
