import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeftRight,
  BarChart3,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Download,
  FileText,
  History,
  IndianRupee,
  MapPinned,
  PackageCheck,
  Percent,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Star,
  Store,
  Trash2,
  Truck,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { formatDateIST, formatINR } from '../../../utils/format';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';

export type B2bMktSubTab =
  | 'b2b_mkt_dashboard'
  | 'b2b_mkt_discover'
  | 'b2b_mkt_nearby'
  | 'b2b_mkt_profiles'
  | 'b2b_mkt_catalogue'
  | 'b2b_mkt_price_comparison'
  | 'b2b_mkt_bulk_slabs'
  | 'b2b_mkt_cart'
  | 'b2b_mkt_checkout'
  | 'b2b_mkt_purchase_orders'
  | 'b2b_mkt_order_tracking'
  | 'b2b_mkt_grn'
  | 'b2b_mkt_partial_grn'
  | 'b2b_mkt_purchase_returns'
  | 'b2b_mkt_purchase_invoices'
  | 'b2b_mkt_payments'
  | 'b2b_mkt_wholesaler_credit'
  | 'b2b_mkt_purchase_history'
  | 'b2b_mkt_reports'
  | 'b2b_mkt_settings';

interface Props {
  activeSection: B2bMktSubTab;
  onNavigateSection: (sub: B2bMktSubTab) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const DATE_PRESETS = [
  { id: 'today', en: 'Today', hi: 'आज' },
  { id: 'last_7_days', en: 'Last 7 Days', hi: 'पिछले 7 दिन' },
  { id: 'last_30_days', en: 'Last 30 Days', hi: 'पिछले 30 दिन' },
  { id: 'this_month', en: 'This Month', hi: 'इस महीने' },
  { id: 'previous_month', en: 'Previous Month', hi: 'पिछला महीना' },
  { id: 'custom', en: 'Custom Range', hi: 'कस्टम तिथि' },
] as const;

const TRACKING_STEPS = ['pending', 'accepted', 'processing', 'packed', 'dispatched', 'partially_received', 'received'];

function normalizeStepKey(status: string): string {
  if (status === 'pending_acceptance') return 'pending';
  if (status === 'confirmed') return 'accepted';
  if (status === 'ready_for_dispatch' || status === 'out_for_delivery') return 'dispatched';
  if (status === 'partially_delivered') return 'partially_received';
  if (status === 'delivered') return 'received';
  return status;
}

function SimpleBarChart({
  title,
  rows,
  valueFormatter,
  colorClass = 'bg-blue-600',
}: {
  title: string;
  rows: Array<{ label: string; value: number; sub?: string }>;
  valueFormatter: (v: number) => string;
  colorClass?: string;
}) {
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <Card className="p-4 space-y-3 border border-slate-200/80 shadow-sm">
      <div className="text-xs font-black text-slate-900 uppercase tracking-wider">{title}</div>
      {rows.length === 0 ? (
        <p className="text-xs text-slate-400 py-6 text-center">No data in selected date window.</p>
      ) : (
        <div className="space-y-2.5">
          {rows.slice(0, 7).map((r, i) => (
            <div key={`${r.label}-${i}`} className="space-y-1">
              <div className="flex justify-between text-xs font-semibold text-slate-700">
                <span className="truncate max-w-[62%]">{r.label}</span>
                <span className="font-bold text-slate-900">
                  {valueFormatter(r.value)}
                  {r.sub ? <span className="text-[11px] font-normal text-slate-500 ml-1">({r.sub})</span> : null}
                </span>
              </div>
              <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                <div
                  className={`h-full rounded-full ${colorClass} transition-all duration-300`}
                  style={{ width: `${Math.min(100, Math.round((r.value / max) * 100))}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

export function RetailerB2bMarketplaceModule({
  activeSection,
  onNavigateSection,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();

  const [preset, setPreset] = useState<string>('last_30_days');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Discovery / Catalogue / Compare filters
  const [wsQuery, setWsQuery] = useState('');
  const [onlyServiceable, setOnlyServiceable] = useState(false);
  const [creditEnabledOnly, setCreditEnabledOnly] = useState(false);
  const [wsSort, setWsSort] = useState('recommended');
  const [selectedWsId, setSelectedWsId] = useState('');

  const [catQuery, setCatQuery] = useState('');
  const [catCategoryId, setCatCategoryId] = useState('');
  const [inStockOnly, setInStockOnly] = useState(true);
  const [catSort, setCatSort] = useState('price_asc');
  const [qtyInputs, setQtyInputs] = useState<Record<string, number>>({});

  const [compareQuery, setCompareQuery] = useState('');
  const [compareProductId, setCompareProductId] = useState('');
  const [compareQty, setCompareQty] = useState(10);
  const [compareSort, setCompareSort] = useState('lowest_effective_cost');

  // Checkout state
  const [paymentMode, setPaymentMode] = useState<'upi' | 'card' | 'netbanking' | 'gateway' | 'supplier_credit'>('upi');
  const [fulfillmentType, setFulfillmentType] = useState<'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup'>('wholesaler_delivery');
  const [selectedAddressId, setSelectedAddressId] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [poNotes, setPoNotes] = useState('');
  const [busy, setBusy] = useState(false);

  // Order / Tracking / GRN / Return state
  const [orderSearch, setOrderSearch] = useState('');
  const [orderStatusFilter, setOrderStatusFilter] = useState('all');
  const [selectedTrackOrderId, setSelectedTrackOrderId] = useState('');
  const [grnOrderId, setGrnOrderId] = useState('');
  const [grnNotes, setGrnNotes] = useState('');
  const [grnInputs, setGrnInputs] = useState<
    Record<string, { acceptedQty: number; damagedQty: number; missingQty: number; rejectedQty: number; batchNo: string; expiryDate: string }>
  >({});

  const [returnOrderId, setReturnOrderId] = useState('');
  const [returnType, setReturnType] = useState<'short_qty' | 'damaged' | 'replacement' | 'return'>('damaged');
  const [returnNotes, setReturnNotes] = useState('');

  // Invoice payment & Credit state
  const [payInvoiceId, setPayInvoiceId] = useState('');
  const [payAmountRupees, setPayAmountRupees] = useState('');
  const [payMethod, setPayMethod] = useState<'upi' | 'card' | 'netbanking' | 'bank_transfer' | 'cash'>('upi');
  const [creditApplyWsId, setCreditApplyWsId] = useState('');
  const [creditApplyLimitRupees, setCreditApplyLimitRupees] = useState('50000');
  const [creditApplyReason, setCreditApplyReason] = useState('');
  const [repayAcctId, setRepayAcctId] = useState('');
  const [repayRupees, setRepayRupees] = useState('');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    const onEvt = () => {
      qc.invalidateQueries({
        predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-b2b-mkt-'),
        refetchType: 'active',
      });
    };
    window.addEventListener('rh:b2b-marketplace-event', onEvt);
    return () => window.removeEventListener('rh:b2b-marketplace-event', onEvt);
  }, [qc]);

  const { data: dashData } = useQuery({
    queryKey: ['retailer-b2b-mkt-dashboard', preset, startDate, endDate],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/dashboard?preset=${encodeURIComponent(preset)}${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`
        )
      ).data.data,
    enabled: activeSection === 'b2b_mkt_dashboard',
  });

  const effectiveServiceableOnly = activeSection === 'b2b_mkt_nearby' ? true : onlyServiceable;
  const effectiveWsSort = activeSection === 'b2b_mkt_nearby' ? 'nearest' : wsSort;

  const { data: wsResp } = useQuery({
    queryKey: ['retailer-b2b-mkt-wholesalers', wsQuery, effectiveServiceableOnly, creditEnabledOnly, effectiveWsSort],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/wholesalers?q=${encodeURIComponent(wsQuery)}&onlyServiceable=${effectiveServiceableOnly}&creditEnabledOnly=${creditEnabledOnly}&sort=${encodeURIComponent(effectiveWsSort)}`
        )
      ).data.data,
  });
  const wholesalers = wsResp?.wholesalers || [];
  const storePincode = wsResp?.storePincode || '';

  const effectiveProfileWsId = selectedWsId || wholesalers[0]?._id || '';

  const { data: profileData } = useQuery({
    queryKey: ['retailer-b2b-mkt-profile', effectiveProfileWsId],
    queryFn: async () => (await api.get(`/retailer/marketplace/wholesalers/${effectiveProfileWsId}/profile`)).data.data,
    enabled: Boolean(effectiveProfileWsId) && activeSection === 'b2b_mkt_profiles',
  });

  const { data: catalogueData } = useQuery({
    queryKey: ['retailer-b2b-mkt-catalogue', selectedWsId, catCategoryId, catQuery, inStockOnly, catSort],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/products?wholesalerId=${encodeURIComponent(selectedWsId)}&categoryId=${encodeURIComponent(catCategoryId)}&q=${encodeURIComponent(catQuery)}&inStockOnly=${inStockOnly}&sort=${encodeURIComponent(catSort)}`
        )
      ).data.data,
    enabled: activeSection === 'b2b_mkt_catalogue',
  });

  const { data: compareData } = useQuery({
    queryKey: ['retailer-b2b-mkt-compare', compareProductId, compareQuery, compareQty, compareSort],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/compare-prices?productId=${encodeURIComponent(compareProductId)}&q=${encodeURIComponent(compareQuery)}&qty=${compareQty}&sort=${encodeURIComponent(compareSort)}`
        )
      ).data.data,
    enabled: activeSection === 'b2b_mkt_price_comparison',
  });

  const { data: bulkOffersData } = useQuery({
    queryKey: ['retailer-b2b-mkt-bulk-offers'],
    queryFn: async () => (await api.get('/retailer/marketplace/bulk-offers')).data.data,
    enabled: activeSection === 'b2b_mkt_bulk_slabs',
  });

  const { data: cartData } = useQuery({
    queryKey: ['retailer-b2b-mkt-cart', fulfillmentType, couponCode],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/cart?fulfillmentType=${encodeURIComponent(fulfillmentType)}${couponCode ? `&couponCode=${encodeURIComponent(couponCode)}` : ''}`
        )
      ).data.data,
  });

  const { data: addrData } = useQuery({
    queryKey: ['retailer-b2b-mkt-addresses'],
    queryFn: async () => (await api.get('/retailer/marketplace/addresses')).data.data,
    enabled: activeSection === 'b2b_mkt_checkout',
  });

  const { data: ordersData = [] } = useQuery({
    queryKey: ['retailer-b2b-mkt-orders', orderStatusFilter, orderSearch, activeSection],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/orders?status=${encodeURIComponent(orderStatusFilter)}&q=${encodeURIComponent(orderSearch)}${
            activeSection === 'b2b_mkt_grn' || activeSection === 'b2b_mkt_partial_grn' ? '&onlyPendingGrn=true' : ''
          }`
        )
      ).data.data,
    enabled: [
      'b2b_mkt_purchase_orders',
      'b2b_mkt_order_tracking',
      'b2b_mkt_grn',
      'b2b_mkt_partial_grn',
      'b2b_mkt_purchase_returns',
      'b2b_mkt_purchase_history',
    ].includes(activeSection),
  });

  const { data: grnList = [] } = useQuery({
    queryKey: ['retailer-b2b-mkt-grns'],
    queryFn: async () => (await api.get('/retailer/marketplace/grn')).data.data,
    enabled: activeSection === 'b2b_mkt_grn' || activeSection === 'b2b_mkt_partial_grn' || activeSection === 'b2b_mkt_purchase_history',
  });

  const { data: returnsList = [] } = useQuery({
    queryKey: ['retailer-b2b-mkt-returns'],
    queryFn: async () => (await api.get('/retailer/marketplace/returns')).data.data,
    enabled: activeSection === 'b2b_mkt_purchase_returns',
  });

  const { data: invoicesList = [] } = useQuery({
    queryKey: ['retailer-b2b-mkt-invoices'],
    queryFn: async () => (await api.get('/retailer/marketplace/purchase-invoices')).data.data,
    enabled: activeSection === 'b2b_mkt_purchase_invoices' || activeSection === 'b2b_mkt_payments',
  });

  const { data: creditData } = useQuery({
    queryKey: ['retailer-b2b-mkt-credit'],
    queryFn: async () => (await api.get('/retailer/marketplace/credit')).data.data,
    enabled: activeSection === 'b2b_mkt_wholesaler_credit' || activeSection === 'b2b_mkt_payments',
  });

  const { data: reportsData } = useQuery({
    queryKey: ['retailer-b2b-mkt-reports', preset, startDate, endDate],
    queryFn: async () =>
      (
        await api.get(
          `/retailer/marketplace/reports?preset=${encodeURIComponent(preset)}${startDate ? `&startDate=${encodeURIComponent(startDate)}` : ''}${endDate ? `&endDate=${encodeURIComponent(endDate)}` : ''}`
        )
      ).data.data,
    enabled: activeSection === 'b2b_mkt_reports' || activeSection === 'b2b_mkt_payments',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['retailer-b2b-mkt-settings'],
    queryFn: async () => (await api.get('/retailer/marketplace/settings')).data.data,
    enabled: activeSection === 'b2b_mkt_settings',
  });

  useEffect(() => {
    if (settingsData && !settingsDraft) {
      setSettingsDraft(settingsData);
    }
  }, [settingsData, settingsDraft]);

  const invalidateAllMarketplace = async () => {
    await qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-b2b-mkt-') || String(q.queryKey[0] ?? '').startsWith('retailer-inv'),
    });
  };

  const handleAddToCart = async (product: { _id: string; moq?: number; name: string }, explicitQty?: number) => {
    const qty = Math.max(product.moq || 1, explicitQty ?? qtyInputs[product._id] ?? product.moq ?? 1);
    setBusy(true);
    try {
      await api.post('/retailer/marketplace/cart/items', { productId: product._id, quantity: qty });
      await invalidateAllMarketplace();
      onNotifySuccess(isHindi ? `${product.name} थोक कार्ट में जोड़ा गया।` : `${product.name} added to wholesale cart.`);
    } catch (err: any) {
      const code = err?.response?.data?.code;
      if (code === 'DIFFERENT_WHOLESALER_CART_CONFLICT') {
        if (window.confirm(isHindi ? 'कार्ट में दूसरे होलसेलर का आइटम है। क्या इसे बदलकर नया कार्ट शुरू करें?' : 'Cart already has items from another wholesaler. Replace cart to keep purchase orders separate?')) {
          await api.post('/retailer/marketplace/cart/items', { productId: product._id, quantity: qty, replaceCartIfDifferentWholesaler: true });
          await invalidateAllMarketplace();
          onNotifySuccess(isHindi ? 'नया होलसेलर कार्ट अपडेट किया गया।' : 'Replaced cart with selected wholesaler item.');
        }
      } else {
        onNotifyError(getApiError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateCartQty = async (productId: string, quantity: number) => {
    setBusy(true);
    try {
      await api.patch(`/retailer/marketplace/cart/items/${productId}`, { quantity });
      await invalidateAllMarketplace();
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleClearCart = async () => {
    setBusy(true);
    try {
      await api.delete('/retailer/marketplace/cart');
      await invalidateAllMarketplace();
      onNotifySuccess(isHindi ? 'थोक कार्ट खाली कर दिया गया।' : 'Wholesale cart cleared.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCheckout = async () => {
    if (!cartData?.wholesaler?._id || !cartData?.items?.length) return;
    setBusy(true);
    try {
      const idempotencyKey = `MKT-PO-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      const res = await api.post('/retailer/marketplace/checkout', {
        wholesalerId: cartData.wholesaler._id,
        items: cartData.items.map((i: { productId: string; quantity: number }) => ({ productId: i.productId, quantity: i.quantity })),
        paymentMode,
        fulfillmentType,
        deliveryAddressId: selectedAddressId && selectedAddressId !== 'store_primary' ? selectedAddressId : undefined,
        couponCode: couponCode.trim() || undefined,
        notes: poNotes.trim() || undefined,
        idempotencyKey,
      });
      await invalidateAllMarketplace();
      onNotifySuccess(
        isHindi
          ? `परचेज ऑर्डर ${res.data.data.order.orderNumber} सफलतापूर्वक दर्ज किया गया। GRN तक स्टॉक नहीं बढ़ेगा।`
          : `PO ${res.data.data.order.orderNumber} placed! Retailer stock stays unchanged until Goods Receipt (GRN).`
      );
      onNavigateSection('b2b_mkt_purchase_orders');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const activeGrnOrder = useMemo(
    () => ordersData.find((o: any) => String(o._id) === grnOrderId) || ordersData[0] || null,
    [ordersData, grnOrderId]
  );

  const openOrderForGrn = (o: any, partial = false) => {
    setGrnOrderId(String(o._id));
    const next: Record<string, { acceptedQty: number; damagedQty: number; missingQty: number; rejectedQty: number; batchNo: string; expiryDate: string }> = {};
    (o.grnItemsSummary || o.items || []).forEach((it: any) => {
      const rem = typeof it.remainingQty === 'number' ? it.remainingQty : it.quantity || 0;
      next[String(it.productId)] = {
        acceptedQty: partial ? Math.max(0, Math.floor(rem / 2)) : rem,
        damagedQty: 0,
        missingQty: 0,
        rejectedQty: 0,
        batchNo: '',
        expiryDate: '',
      };
    });
    setGrnInputs(next);
    onNavigateSection(partial ? 'b2b_mkt_partial_grn' : 'b2b_mkt_grn');
  };

  const handleSubmitGrn = async () => {
    if (!activeGrnOrder) return;
    const rows = (activeGrnOrder.grnItemsSummary || activeGrnOrder.items || []).map((it: any) => {
      const pid = String(it.productId);
      const val = grnInputs[pid] || { acceptedQty: 0, damagedQty: 0, missingQty: 0, rejectedQty: 0, batchNo: '', expiryDate: '' };
      return {
        wholesalerProductId: pid,
        acceptedQty: Math.max(0, Number(val.acceptedQty || 0)),
        damagedQty: Math.max(0, Number(val.damagedQty || 0)),
        missingQty: Math.max(0, Number(val.missingQty || 0)),
        rejectedQty: Math.max(0, Number(val.rejectedQty || 0)),
        batchNo: val.batchNo || undefined,
        expiryDate: val.expiryDate || undefined,
      };
    }).filter((r: any) => r.acceptedQty + r.damagedQty + r.missingQty + r.rejectedQty > 0);

    if (!rows.length) {
      onNotifyError(isHindi ? 'कम से कम 1 आइटम की मात्रा दर्ज करें।' : 'Enter accepted/damaged/missing quantities for at least 1 item.');
      return;
    }

    setBusy(true);
    try {
      const res = await api.post(`/retailer/marketplace/orders/${activeGrnOrder._id}/grn`, {
        createMissingShopProducts: true,
        notes: grnNotes.trim() || undefined,
        idempotencyKey: `GRN-${activeGrnOrder._id}-${Date.now()}`,
        items: rows,
      });
      await invalidateAllMarketplace();
      onNotifySuccess(res.data.message || 'GRN recorded & accepted stock synced to Retail Inventory');
      setGrnNotes('');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCancelOrder = async (orderId: string) => {
    const reason = window.prompt(isHindi ? 'ऑर्डर रद्द करने का कारण लिखें:' : 'Enter cancellation reason:');
    if (!reason || reason.trim().length < 3) return;
    setBusy(true);
    try {
      await api.post(`/retailer/marketplace/orders/${orderId}/cancel`, { reason });
      await invalidateAllMarketplace();
      onNotifySuccess(isHindi ? 'परचेज ऑर्डर रद्द किया गया।' : 'Purchase order cancelled.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitReturn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!returnOrderId || returnNotes.trim().length < 5) {
      onNotifyError(isHindi ? 'ऑर्डर और विवरण (कम से कम 5 अक्षर) भरें।' : 'Select PO and provide return details (min 5 chars).');
      return;
    }
    setBusy(true);
    try {
      await api.post('/retailer/marketplace/returns', {
        orderId: returnOrderId,
        type: returnType,
        notes: returnNotes.trim(),
      });
      await invalidateAllMarketplace();
      setReturnNotes('');
      onNotifySuccess(isHindi ? 'परचेज रिटर्न अनुरोध भेजा गया।' : 'Purchase return request submitted to wholesaler.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePayInvoice = async (invoiceId: string) => {
    const amountPaise = payAmountRupees ? Math.round(Number(payAmountRupees) * 100) : undefined;
    setBusy(true);
    try {
      await api.post(`/retailer/marketplace/purchase-invoices/${invoiceId}/pay`, {
        amountPaise,
        method: payMethod,
      });
      await invalidateAllMarketplace();
      setPayInvoiceId('');
      setPayAmountRupees('');
      onNotifySuccess(isHindi ? 'चालान भुगतान सफलतापूर्वक दर्ज किया गया।' : 'Invoice payment recorded.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetWs = creditApplyWsId || wholesalers.find((w: any) => w.supplierCreditEnabled)?._id || wholesalers[0]?._id;
    if (!targetWs) return;
    setBusy(true);
    try {
      await api.post('/retailer/marketplace/credit/apply', {
        wholesalerId: targetWs,
        requestedLimitPaise: Math.round(Number(creditApplyLimitRupees || 50000) * 100),
        durationDays: 30,
        reason: creditApplyReason.trim() || 'Working capital wholesale credit line request',
      });
      await invalidateAllMarketplace();
      setCreditApplyReason('');
      onNotifySuccess(isHindi ? 'होलसेलर क्रेडिट अनुरोध भेजा गया।' : 'Wholesaler credit application submitted.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRepayCredit = async (accountId: string) => {
    const amountPaise = Math.round(Number(repayRupees || 0) * 100);
    if (amountPaise <= 0) return;
    setBusy(true);
    try {
      await api.post(`/retailer/marketplace/credit/${accountId}/repay`, {
        amountPaise,
        paymentMode: 'upi',
        idempotencyKey: `MKT-REP-${accountId}-${Date.now()}`,
      });
      await invalidateAllMarketplace();
      setRepayAcctId('');
      setRepayRupees('');
      onNotifySuccess(isHindi ? 'सप्लायर क्रेडिट पुनर्भुगतान दर्ज किया गया।' : 'Supplier credit repayment recorded.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settingsDraft) return;
    setBusy(true);
    try {
      await api.put('/retailer/marketplace/settings', settingsDraft);
      await invalidateAllMarketplace();
      onNotifySuccess(isHindi ? 'मार्केटप्लेस सेटिंग्स सहेजी गईं।' : 'B2B Marketplace settings saved.');
    } catch (err) {
      onNotifyError(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  // ==================== HEADER TOOLBAR ====================
  const cartBadgeCount = cartData?.items?.length || 0;

  return (
    <div className="space-y-5">
      {/* Top Marketplace Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-4 rounded-2xl bg-gradient-to-r from-[#0F244D] via-[#1A3977] to-[#2563EB] text-white shadow-sm">
        <div>
          <div className="text-[11px] font-bold uppercase tracking-widest text-blue-200">
            {isHindi ? 'मॉड्यूल 10 • B2B थोक बाज़ार' : 'Module 10 • Enterprise B2B Procurement'}
          </div>
          <h2 className="text-lg font-black tracking-tight">
            {isHindi ? 'B2B होलसेलर मार्केटप्लेस एवं GRN सिस्टम' : 'B2B Wholesaler Marketplace & GRN Fulfillment'}
          </h2>
          <p className="text-xs text-blue-100 mt-0.5">
            {isHindi
              ? `स्टोर पिनकोड ${storePincode || '—'} पर लाइव सर्विस जांच • केवल सत्यापित GRN पर ही रिटेल स्टॉक अपडेट होता है`
              : `Live serviceability for Store PIN ${storePincode || '—'} • Inventory increases strictly on confirmed GRN only`}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" className="bg-white/10 border-white/25 text-white hover:bg-white/20" onClick={() => onNavigateSection('b2b_mkt_price_comparison')}>
            <ArrowLeftRight className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'कीमत तुलना' : 'Compare Prices'}
          </Button>
          <Button size="sm" variant="outline" className="bg-white/10 border-white/25 text-white hover:bg-white/20" onClick={() => onNavigateSection('b2b_mkt_grn')}>
            <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'GRN प्राप्त करें' : 'Receive GRN'}
          </Button>
          <Button size="sm" className="bg-white text-blue-900 hover:bg-blue-50 font-extrabold" onClick={() => onNavigateSection('b2b_mkt_cart')}>
            <ShoppingCart className="w-3.5 h-3.5 mr-1.5" />
            {isHindi ? 'थोक कार्ट' : 'B2B Cart'} ({cartBadgeCount})
          </Button>
        </div>
      </div>

      {/* 1. MARKETPLACE DASHBOARD (16 KPIs + 9 CHARTS + 6 DATE FILTERS) */}
      {activeSection === 'b2b_mkt_dashboard' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                    preset === p.id ? 'bg-blue-600 text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  {isHindi ? p.hi : p.en}
                </button>
              ))}
            </div>
            {preset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <input type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} className="h-9 px-2.5 rounded-xl border border-slate-300" />
                <span>to</span>
                <input type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} className="h-9 px-2.5 rounded-xl border border-slate-300" />
              </div>
            )}
          </Card>

          {/* 16 Live KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {[
              { k: isHindi ? 'सक्रिय होलसेलर' : 'Active Wholesalers', v: dashData?.kpis?.activeWholesalersInArea ?? 0, tone: 'text-slate-900', go: 'b2b_mkt_discover' as B2bMktSubTab },
              { k: isHindi ? 'पिनकोड पर सेवा योग्य' : 'Serviceable Wholesalers', v: dashData?.kpis?.serviceableWholesalersCount ?? 0, tone: 'text-emerald-700', go: 'b2b_mkt_nearby' as B2bMktSubTab },
              { k: isHindi ? 'कुल परचेज ऑर्डर' : 'Total Purchase Orders', v: dashData?.kpis?.totalPurchaseOrdersCount ?? 0, tone: 'text-blue-700', go: 'b2b_mkt_purchase_orders' as B2bMktSubTab },
              { k: isHindi ? 'लंबित ऑर्डर' : 'Pending Orders', v: dashData?.kpis?.pendingOrdersCount ?? 0, tone: 'text-amber-700', go: 'b2b_mkt_purchase_orders' as B2bMktSubTab },
              { k: isHindi ? 'रास्ते में (In-Transit)' : 'In-Transit Orders', v: dashData?.kpis?.inTransitOrdersCount ?? 0, tone: 'text-indigo-700', go: 'b2b_mkt_order_tracking' as B2bMktSubTab },
              { k: isHindi ? 'GRN प्रतीक्षारत' : 'Delivered (GRN Pending)', v: dashData?.kpis?.deliveredGrnPendingCount ?? 0, tone: 'text-rose-700', go: 'b2b_mkt_grn' as B2bMktSubTab },
              { k: isHindi ? 'पूर्ण GRN' : 'Completed GRNs', v: dashData?.kpis?.completedGrnCount ?? 0, tone: 'text-emerald-700', go: 'b2b_mkt_grn' as B2bMktSubTab },
              { k: isHindi ? 'कुल थोक खर्च' : 'Total Wholesale Spend', v: formatINR(dashData?.kpis?.totalWholesaleSpendPaise ?? 0), tone: 'text-slate-900', go: 'b2b_mkt_purchase_history' as B2bMktSubTab },
              { k: isHindi ? 'इस माह की खरीद' : "This Month's Purchases", v: formatINR(dashData?.kpis?.thisMonthPurchaseValuePaise ?? 0), tone: 'text-blue-700', go: 'b2b_mkt_reports' as B2bMktSubTab },
              { k: isHindi ? 'होलसेलर क्रेडिट सीमा' : 'Wholesaler Credit Limit', v: formatINR(dashData?.kpis?.wholesalerCreditLimitPaise ?? 0), tone: 'text-indigo-700', go: 'b2b_mkt_wholesaler_credit' as B2bMktSubTab },
              { k: isHindi ? 'प्रयुक्त सप्लायर क्रेडिट' : 'Wholesaler Credit Used', v: formatINR(dashData?.kpis?.wholesalerCreditUsedPaise ?? 0), tone: 'text-amber-700', go: 'b2b_mkt_wholesaler_credit' as B2bMktSubTab },
              { k: isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit', v: formatINR(dashData?.kpis?.availableWholesalerCreditPaise ?? 0), tone: 'text-emerald-700', go: 'b2b_mkt_wholesaler_credit' as B2bMktSubTab },
              { k: isHindi ? 'अतिदेय बकाया' : 'Overdue Balance', v: formatINR(dashData?.kpis?.overdueSupplierBalancePaise ?? 0), tone: 'text-rose-700', go: 'b2b_mkt_payments' as B2bMktSubTab },
              { k: isHindi ? 'लंबित रिटर्न' : 'Pending Returns', v: dashData?.kpis?.pendingReturnsCount ?? 0, tone: 'text-orange-700', go: 'b2b_mkt_purchase_returns' as B2bMktSubTab },
              { k: isHindi ? 'औसत ऑर्डर मूल्य' : 'Avg Purchase Order Value', v: formatINR(dashData?.kpis?.avgOrderValuePaise ?? 0), tone: 'text-slate-900', go: 'b2b_mkt_reports' as B2bMktSubTab },
              { k: isHindi ? 'कम स्टॉक रीऑर्डर आइटम' : 'Low-Stock Reorder Items', v: dashData?.kpis?.lowStockReorderCandidatesCount ?? 0, tone: 'text-purple-700', go: 'b2b_mkt_catalogue' as B2bMktSubTab },
            ].map((card) => (
              <button
                key={card.k}
                type="button"
                onClick={() => onNavigateSection(card.go)}
                className="text-left p-4 rounded-2xl bg-white border border-slate-200/80 shadow-sm hover:border-blue-400 hover:shadow-md transition-all"
              >
                <div className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{card.k}</div>
                <div className={`text-xl font-black mt-1 ${card.tone}`}>{card.v}</div>
              </button>
            ))}
          </div>

          {/* 9 Live Analytics Charts */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            <SimpleBarChart
              title={isHindi ? '1. मासिक खरीद रुझान' : '1. Monthly Purchase Trend'}
              rows={(dashData?.charts?.monthlyPurchaseTrend || []).map((r: any) => ({ label: r.month, value: r.spendPaise, sub: `${r.ordersCount} POs` }))}
              valueFormatter={(v) => formatINR(v)}
            />
            <SimpleBarChart
              title={isHindi ? '2. होलसेलर-वार खर्च' : '2. Spend by Wholesaler'}
              rows={(dashData?.charts?.spendByWholesaler || []).map((r: any) => ({ label: r.wholesalerName, value: r.spendPaise, sub: `${r.orderCount} POs` }))}
              valueFormatter={(v) => formatINR(v)}
              colorClass="bg-indigo-600"
            />
            <SimpleBarChart
              title={isHindi ? '3. श्रेणी-वार खरीद' : '3. Category-Wise Procurement'}
              rows={(dashData?.charts?.categoryWiseProcurement || []).map((r: any) => ({ label: r.category, value: r.spendPaise, sub: `${r.units} units` }))}
              valueFormatter={(v) => formatINR(v)}
              colorClass="bg-emerald-600"
            />
            <SimpleBarChart
              title={isHindi ? '4. ऑर्डर स्थिति वितरण' : '4. Order Status Breakdown'}
              rows={(dashData?.charts?.orderStatusBreakdown || []).map((r: any) => ({ label: r.status.replace(/_/g, ' '), value: r.count }))}
              valueFormatter={(v) => `${v}`}
              colorClass="bg-sky-600"
            />
            <SimpleBarChart
              title={isHindi ? '5. GRN पूर्ण बनाम क्षतिग्रस्त' : '5. GRN Acceptance vs Damage'}
              rows={(dashData?.charts?.grnCompletionRatio || []).map((r: any) => ({ label: r.label, value: r.value }))}
              valueFormatter={(v) => `${v} units`}
              colorClass="bg-teal-600"
            />
            <SimpleBarChart
              title={isHindi ? '6. क्रेडिट बनाम प्रीपेड' : '6. Credit vs Prepaid Purchases'}
              rows={(dashData?.charts?.creditVsPrepaidBreakdown || []).map((r: any) => ({ label: r.mode, value: r.amountPaise }))}
              valueFormatter={(v) => formatINR(v)}
              colorClass="bg-amber-600"
            />
            <SimpleBarChart
              title={isHindi ? '7. बल्क स्लैब और ऑफर बचत' : '7. Bulk Slab & Promo Savings'}
              rows={(dashData?.charts?.priceSavingsThroughSlabs || []).map((r: any) => ({ label: r.orderNumber, value: r.discountPaise, sub: `of ${formatINR(r.subtotalPaise)}` }))}
              valueFormatter={(v) => formatINR(v)}
              colorClass="bg-violet-600"
            />
            <SimpleBarChart
              title={isHindi ? '8. रिटर्न और विवाद' : '8. Return & Dispute Summary'}
              rows={(dashData?.charts?.returnDisputeTrend || []).map((r: any) => ({ label: r.kind, value: r.count, sub: r.amountPaise ? formatINR(r.amountPaise) : undefined }))}
              valueFormatter={(v) => `${v}`}
              colorClass="bg-rose-600"
            />
            <SimpleBarChart
              title={isHindi ? '9. शीर्ष खरीदे गए उत्पाद' : '9. Top Ordered Wholesale SKUs'}
              rows={(dashData?.charts?.topOrderedWholesaleProducts || []).map((r: any) => ({ label: r.name, value: r.spendPaise, sub: `${r.totalQty} units` }))}
              valueFormatter={(v) => formatINR(v)}
              colorClass="bg-blue-700"
            />
          </div>
        </div>
      )}

      {/* 2 & 3. DISCOVER & NEARBY WHOLESALERS */}
      {(activeSection === 'b2b_mkt_discover' || activeSection === 'b2b_mkt_nearby') && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[220px] relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                value={wsQuery}
                onChange={(e) => setWsQuery(e.target.value)}
                placeholder={isHindi ? 'होलसेलर नाम, शहर, पिनकोड, ब्रांड या उत्पाद खोजें...' : 'Search company, city, PIN code, brand, product, or warehouse...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            {activeSection === 'b2b_mkt_discover' && (
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input type="checkbox" checked={onlyServiceable} onChange={(e) => setOnlyServiceable(e.target.checked)} />
                {isHindi ? `मेरे पिन (${storePincode}) पर डिलीवरी` : `Serviceable at ${storePincode}`}
              </label>
            )}
            <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={creditEnabledOnly} onChange={(e) => setCreditEnabledOnly(e.target.checked)} />
              {isHindi ? 'क्रेडिट समर्थित' : 'Credit Available'}
            </label>
            <select value={wsSort} onChange={(e) => setWsSort(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="recommended">{isHindi ? 'अनुशंसित' : 'Recommended'}</option>
              <option value="nearest">{isHindi ? 'सबसे नजदीक' : 'Nearest First'}</option>
              <option value="rating">{isHindi ? 'शीर्ष रेटिंग' : 'Highest Rating'}</option>
              <option value="lowest_min_order">{isHindi ? 'न्यूनतम ऑर्डर राशि' : 'Lowest Min Order'}</option>
              <option value="fastest_dispatch">{isHindi ? 'सबसे तेज डिस्पैच' : 'Fastest Dispatch'}</option>
            </select>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {wholesalers.map((w: any) => (
              <Card key={w._id} className="p-5 flex flex-col justify-between gap-4 border border-slate-200 hover:border-blue-400 transition-all">
                <div className="space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-black text-slate-900">{w.companyName}</h3>
                      <div className="text-xs text-slate-500">
                        {w.city}, {w.state} • {w.pincode} {w.distanceKm !== null ? `• ${w.distanceKm} km` : ''}
                      </div>
                    </div>
                    <Badge tone={w.servesTargetPincode ? 'green' : 'amber'}>
                      {w.servesTargetPincode ? (isHindi ? 'सेवा योग्य' : 'Delivers Here') : isHindi ? 'पिकअप / अन्य क्षेत्र' : 'Out of Zone'}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-lg bg-slate-100 font-semibold text-slate-700">
                      <Star className="w-3 h-3 inline text-amber-500 mr-0.5" /> {(w.ratingAvg || 4.5).toFixed(1)}
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-blue-50 font-semibold text-blue-700">
                      {w.productCount} SKUs • {w.slabCount} Slabs
                    </span>
                    {w.supplierCreditEnabled && (
                      <span className="px-2 py-0.5 rounded-lg bg-emerald-50 font-semibold text-emerald-700">
                        {isHindi ? 'क्रेडिट उपलब्ध' : 'Credit Line'}
                      </span>
                    )}
                    {w.gstinVerified && (
                      <span className="px-2 py-0.5 rounded-lg bg-indigo-50 font-semibold text-indigo-700">GST Verified</span>
                    )}
                  </div>
                  <div className="text-xs text-slate-600 grid grid-cols-2 gap-1.5 pt-1 border-t border-slate-100">
                    <div>Min Order: <strong>{formatINR(w.effectiveMinOrderPaise || 0)}</strong></div>
                    <div>Delivery: <strong>{formatINR(w.effectiveDeliveryChargePaise || 0)}</strong></div>
                    <div>Dispatch: <strong>{w.estimatedDispatchHours || 24}h</strong></div>
                    <div>Warehouses: <strong>{w.warehouses?.length || 1}</strong></div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    className="flex-1"
                    onClick={() => {
                      setSelectedWsId(w._id);
                      onNavigateSection('b2b_mkt_profiles');
                    }}
                  >
                    {isHindi ? 'प्रोफ़ाइल देखें' : 'View Profile'}
                  </Button>
                  <Button
                    size="sm"
                    className="flex-1"
                    onClick={() => {
                      setSelectedWsId(w._id);
                      onNavigateSection('b2b_mkt_catalogue');
                    }}
                  >
                    {isHindi ? 'कैटलॉग देखें' : 'Browse Products'}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 4. WHOLESALER FULL PROFILE & WAREHOUSE DETAILS */}
      {activeSection === 'b2b_mkt_profiles' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <label className="text-xs font-bold text-slate-700">{isHindi ? 'होलसेलर चुनें:' : 'Select Wholesaler:'}</label>
            <select
              value={effectiveProfileWsId}
              onChange={(e) => setSelectedWsId(e.target.value)}
              className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white min-w-[260px]"
            >
              {wholesalers.map((w: any) => (
                <option key={w._id} value={w._id}>
                  {w.companyName} ({w.city} • {w.pincode})
                </option>
              ))}
            </select>
          </Card>

          {profileData?.wholesaler && (
            <div className="space-y-4">
              <Card className="p-5 grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="md:col-span-2 space-y-2">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-5 h-5 text-blue-600" />
                    <h3 className="text-lg font-black text-slate-900">{profileData.wholesaler.companyName}</h3>
                    <Badge tone={profileData.wholesaler.servesTargetPincode ? 'green' : 'amber'}>
                      {profileData.wholesaler.servesTargetPincode ? 'Serviceable' : 'Pickup Only'}
                    </Badge>
                  </div>
                  <p className="text-xs text-slate-600">{profileData.wholesaler.description || profileData.wholesaler.address}</p>
                  <div className="flex flex-wrap gap-3 text-xs text-slate-700 pt-1">
                    <span>GSTIN: <strong>{profileData.wholesaler.gstin || 'N/A'}</strong></span>
                    <span>Dispatch SLA: <strong>{profileData.wholesaler.estimatedDispatchHours}h</strong></span>
                    <span>Min Order: <strong>{formatINR(profileData.wholesaler.effectiveMinOrderPaise)}</strong></span>
                    <span>Free Delivery Above: <strong>{formatINR(profileData.wholesaler.freeDeliveryAbovePaise || 0)}</strong></span>
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                  <div className="font-bold text-slate-900">{isHindi ? 'गोदाम और पिकअप स्थान' : 'Active Warehouses'}</div>
                  {(profileData.warehouses || []).map((wh: any) => (
                    <div key={wh._id} className="p-2 rounded-lg bg-white border border-slate-100">
                      <div className="font-bold">{wh.name} ({wh.code})</div>
                      <div className="text-slate-500">{wh.address}, {wh.city} - {wh.pincode}</div>
                      <div className="text-[11px] text-slate-500">Hours: {wh.operatingHours?.open || '08:00'}–{wh.operatingHours?.close || '20:00'} • Cutoff {wh.dispatchCutoffTime || '17:00'}</div>
                    </div>
                  ))}
                </div>
              </Card>

              <Card className="p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <h4 className="text-sm font-black text-slate-900">{isHindi ? 'उपलब्ध थोक उत्पाद' : 'Available Wholesale Products'} ({profileData.products?.length || 0})</h4>
                  <Button size="sm" onClick={() => onNavigateSection('b2b_mkt_catalogue')}>Open Full Catalogue</Button>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {(profileData.products || []).slice(0, 9).map((p: any) => (
                    <div key={p._id} className="p-3.5 rounded-xl border border-slate-200 text-xs space-y-2">
                      <div className="flex justify-between font-bold text-slate-900">
                        <span>{p.name}</span>
                        <span>{formatINR(p.contractPricePaise ?? p.wholesalePricePaise ?? p.sellingPricePaise)}</span>
                      </div>
                      <div className="text-slate-500">MOQ: {p.moq || 1} • Stock: {p.availableStock} • GST: {((p.gstBps || 0) / 100).toFixed(1)}%</div>
                      <Button size="sm" className="w-full" disabled={busy || p.availableStock < (p.moq || 1)} onClick={() => void handleAddToCart(p)}>
                        Add {p.moq || 1} to B2B Cart
                      </Button>
                    </div>
                  ))}
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* 5. WHOLESALE PRODUCT CATALOGUE */}
      {activeSection === 'b2b_mkt_catalogue' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[200px] relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3" />
              <input
                value={catQuery}
                onChange={(e) => setCatQuery(e.target.value)}
                placeholder={isHindi ? 'उत्पाद, ब्रांड या SKU खोजें...' : 'Search product name, brand or SKU...'}
                className="w-full h-10 pl-9 pr-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <select value={selectedWsId} onChange={(e) => setSelectedWsId(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="">{isHindi ? 'सभी होलसेलर' : 'All Approved Wholesalers'}</option>
              {wholesalers.map((w: any) => (
                <option key={w._id} value={w._id}>{w.companyName}</option>
              ))}
            </select>
            <select value={catCategoryId} onChange={(e) => setCatCategoryId(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="">{isHindi ? 'सभी श्रेणियां' : 'All Categories'}</option>
              {(catalogueData?.categories || []).map((c: any) => (
                <option key={c._id} value={c._id}>{c.name}</option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs font-semibold">
              <input type="checkbox" checked={inStockOnly} onChange={(e) => setInStockOnly(e.target.checked)} />
              In Stock
            </label>
            <select value={catSort} onChange={(e) => setCatSort(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="price_asc">Price: Low to High</option>
              <option value="price_desc">Price: High to Low</option>
              <option value="lowest_moq">Lowest MOQ</option>
              <option value="fastest_dispatch">Fastest Dispatch</option>
            </select>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(catalogueData?.items || []).map((p: any) => (
              <Card key={p._id} className="p-4 flex flex-col justify-between gap-3 border border-slate-200">
                <div className="space-y-1.5">
                  <div className="flex justify-between items-start gap-2">
                    <div>
                      <div className="text-sm font-black text-slate-900">{p.name}</div>
                      <div className="text-[11px] text-slate-500">{p.brand || 'Brand'} • {p.packSize} {p.unit} • SKU: {p.sku}</div>
                    </div>
                    <Badge tone={p.availableStock > 0 ? 'green' : 'red'}>Stock: {p.availableStock}</Badge>
                  </div>
                  <div className="text-xs text-slate-600">
                    Wholesaler: <strong>{p.wholesaler?.companyName}</strong>
                    {p.wholesaler?.servesTargetPincode ? <span className="ml-1 text-emerald-700 font-bold">• Delivers</span> : null}
                  </div>
                  <div className="flex items-baseline gap-2 pt-1">
                    <span className="text-lg font-black text-blue-700">{formatINR(p.effectiveUnitPricePaise)}</span>
                    <span className="text-xs line-through text-slate-400">{formatINR(p.mrpPaise)}</span>
                    <span className="text-[11px] text-slate-500">+ {((p.gstBps || 0) / 100).toFixed(1)}% GST</span>
                  </div>
                  <div className="text-[11px] text-slate-500">MOQ: <strong>{p.moq || 1}</strong> {p.slabs?.length ? `• ${p.slabs.length} Bulk Slabs` : ''}</div>
                  {p.retailerShopStock?.isLowStock && (
                    <div className="px-2 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                      Low Stock in Your Store ({p.retailerShopStock.availableStock} left) — Reorder Recommended
                    </div>
                  )}
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                  <input
                    type="number"
                    min={p.moq || 1}
                    value={qtyInputs[p._id] ?? p.moq ?? 1}
                    onChange={(e) => setQtyInputs((prev) => ({ ...prev, [p._id]: Math.max(p.moq || 1, Number(e.target.value || p.moq || 1)) }))}
                    className="w-20 h-9 px-2 rounded-xl border border-slate-300 text-xs font-bold"
                  />
                  <Button size="sm" className="flex-1" disabled={busy || p.availableStock < (p.moq || 1)} onClick={() => void handleAddToCart(p)}>
                    {isHindi ? 'कार्ट में जोड़ें' : 'Add to Cart'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setCompareProductId(p._id);
                      setCompareQuery('');
                      onNavigateSection('b2b_mkt_price_comparison');
                    }}
                  >
                    Compare
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 6. PRODUCT PRICE COMPARISON */}
      {activeSection === 'b2b_mkt_price_comparison' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <div className="flex-1 min-w-[200px]">
              <input
                value={compareQuery}
                onChange={(e) => {
                  setCompareProductId('');
                  setCompareQuery(e.target.value);
                }}
                placeholder={isHindi ? 'तुलना के लिए उत्पाद नाम/SKU लिखें...' : 'Enter product name or SKU to compare across wholesalers...'}
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-xs"
              />
            </div>
            <div className="flex items-center gap-2 text-xs">
              <span className="font-bold">Qty:</span>
              <input
                type="number"
                min={1}
                value={compareQty}
                onChange={(e) => setCompareQty(Math.max(1, Number(e.target.value || 10)))}
                className="w-20 h-10 px-2.5 rounded-xl border border-slate-300 font-bold"
              />
            </div>
            <select value={compareSort} onChange={(e) => setCompareSort(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="lowest_effective_cost">Lowest Effective Landed Cost</option>
              <option value="lowest_unit_price">Lowest Unit Price</option>
              <option value="fastest_dispatch">Fastest Dispatch</option>
              <option value="highest_rating">Highest Rating</option>
              <option value="nearest">Nearest Wholesaler</option>
            </select>
          </Card>

          {compareData?.bestOffer && (
            <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-black text-emerald-900">Best Landed Offer for {compareData.bestOffer.productName} ({compareData.bestOffer.evaluatedQty} units)</div>
                <div className="text-emerald-700">
                  {compareData.bestOffer.wholesaler.companyName} • Effective Landed Cost: <strong>{formatINR(compareData.bestOffer.effectivePerUnitLandedPaise)}/unit</strong> (Total {formatINR(compareData.bestOffer.finalLandedPaise)})
                </div>
              </div>
              <Button size="sm" onClick={() => void handleAddToCart({ _id: compareData.bestOffer.productId, moq: compareData.bestOffer.moq, name: compareData.bestOffer.productName }, compareData.bestOffer.evaluatedQty)}>
                Add Best Offer to Cart
              </Button>
            </div>
          )}

          <Card className="p-0 overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 border-b border-slate-200 text-slate-600 font-bold">
                <tr>
                  <th className="p-3">Wholesaler</th>
                  <th className="p-3">Product / Pack</th>
                  <th className="p-3">Unit Rate</th>
                  <th className="p-3">GST</th>
                  <th className="p-3">Delivery</th>
                  <th className="p-3">Effective / Unit</th>
                  <th className="p-3">Total Landed</th>
                  <th className="p-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(compareData?.offers || []).map((o: any, idx: number) => (
                  <tr key={`${o.productId}-${idx}`} className="hover:bg-slate-50/70">
                    <td className="p-3">
                      <div className="font-bold text-slate-900">{o.wholesaler.companyName}</div>
                      <div className="text-[11px] text-slate-500">
                        {o.wholesaler.city} • Dispatch {o.wholesaler.estimatedDispatchHours}h • {o.wholesaler.servesTargetPincode ? 'Serviceable' : 'Pickup'}
                      </div>
                    </td>
                    <td className="p-3">
                      <div className="font-semibold">{o.productName}</div>
                      <div className="text-[11px] text-slate-500">MOQ {o.moq} • Stock {o.availableStock}</div>
                    </td>
                    <td className="p-3 font-bold text-slate-900">{formatINR(o.unitPricePaise)}</td>
                    <td className="p-3">{formatINR(o.gstPaise)}</td>
                    <td className="p-3">{formatINR(o.deliveryChargePaise)}</td>
                    <td className="p-3 font-black text-blue-700">{formatINR(o.effectivePerUnitLandedPaise)}</td>
                    <td className="p-3 font-black text-slate-900">{formatINR(o.finalLandedPaise)}</td>
                    <td className="p-3">
                      <Button size="sm" disabled={!o.stockSufficient || busy} onClick={() => void handleAddToCart({ _id: o.productId, moq: o.moq, name: o.productName }, o.evaluatedQty)}>
                        Add {o.evaluatedQty}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* 7. BULK OFFERS & PRICE SLABS */}
      {activeSection === 'b2b_mkt_bulk_slabs' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(bulkOffersData?.productSlabs || []).map((row: any) => (
              <Card key={row.product._id} className="p-4 space-y-3">
                <div className="flex justify-between items-start">
                  <div>
                    <div className="font-black text-sm text-slate-900">{row.product.name}</div>
                    <div className="text-xs text-slate-500">{row.wholesaler?.companyName} • Base {formatINR(row.product.wholesalePricePaise || row.product.sellingPricePaise)}</div>
                  </div>
                  <Badge tone="blue">{row.slabs.length} Slabs</Badge>
                </div>
                <div className="flex flex-wrap gap-2">
                  {row.slabs.map((s: any) => (
                    <button
                      key={s._id}
                      type="button"
                      onClick={() => void handleAddToCart(row.product, s.minQty)}
                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-xs font-bold text-blue-900"
                    >
                      {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} units @ {formatINR(s.pricePaise)}
                    </button>
                  ))}
                </div>
              </Card>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2">
              <div className="text-xs font-black uppercase text-slate-700">Active Bulk & Category Promotions</div>
              {[...(bulkOffersData?.bulkRules || []), ...(bulkOffersData?.categoryOffers || [])].map((r: any) => (
                <div key={r._id} className="p-2.5 rounded-xl bg-slate-50 text-xs flex justify-between">
                  <span className="font-bold">{r.name || r.title}</span>
                  <Badge tone="green">{r.discountPercent ? `${r.discountPercent}% OFF` : formatINR(r.discountPaise || 0)}</Badge>
                </div>
              ))}
              {!bulkOffersData?.bulkRules?.length && !bulkOffersData?.categoryOffers?.length && (
                <p className="text-xs text-slate-400">No additional bulk discount campaigns active right now.</p>
              )}
            </Card>
            <Card className="p-4 space-y-2">
              <div className="text-xs font-black uppercase text-slate-700">Retailer-Specific & Flash Offers</div>
              {[...(bulkOffersData?.retailerOffers || []), ...(bulkOffersData?.flashSales || [])].map((r: any) => (
                <div key={r._id} className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs flex justify-between">
                  <span className="font-bold">{r.name || r.title}</span>
                  <Badge tone="amber">{r.wholesalerName || 'Special Offer'}</Badge>
                </div>
              ))}
              {!bulkOffersData?.retailerOffers?.length && !bulkOffersData?.flashSales?.length && (
                <p className="text-xs text-slate-400">No retailer-exclusive offers active currently.</p>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 8 & 9. WHOLESALE CART & CHECKOUT */}
      {(activeSection === 'b2b_mkt_cart' || activeSection === 'b2b_mkt_checkout') && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card className="lg:col-span-2 p-5 space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-black text-slate-900">
                {activeSection === 'b2b_mkt_cart' ? (isHindi ? 'थोक शॉपिंग कार्ट' : 'Wholesale Shopping Cart') : isHindi ? 'परचेज ऑर्डर समीक्षा' : 'Purchase Order Line Review'}
                {cartData?.wholesaler ? ` • ${cartData.wholesaler.companyName}` : ''}
              </h3>
              {cartData?.items?.length > 0 && (
                <Button size="sm" variant="outline" onClick={() => void handleClearCart()}>
                  <Trash2 className="w-3.5 h-3.5 mr-1" /> Clear Cart
                </Button>
              )}
            </div>

            {!cartData?.items?.length ? (
              <div className="py-10 text-center space-y-3">
                <p className="text-xs text-slate-500">{isHindi ? 'आपका B2B थोक कार्ट खाली है।' : 'Your wholesale cart is currently empty.'}</p>
                <Button size="sm" onClick={() => onNavigateSection('b2b_mkt_catalogue')}>Browse Wholesale Catalogue</Button>
              </div>
            ) : (
              <div className="space-y-3">
                {cartData.items.map((item: any) => (
                  <div key={item.productId} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div>
                      <div className="font-black text-slate-900">{item.name}</div>
                      <div className="text-slate-500">
                        Unit: {formatINR(item.unitPricePaise)} ({item.appliedPricingTier}) • GST {((item.gstBps || 0) / 100).toFixed(1)}% • MOQ {item.moq}
                      </div>
                      {item.nextSlab && (
                        <div className="text-[11px] text-blue-700 font-semibold mt-0.5">
                          Buy {item.nextSlab.minQty}+ units to unlock {formatINR(item.nextSlab.pricePaise)}/unit!
                        </div>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="number"
                        min={item.moq}
                        value={item.quantity}
                        onChange={(e) => void handleUpdateCartQty(item.productId, Math.max(0, Number(e.target.value || 0)))}
                        className="w-20 h-9 px-2 rounded-xl border border-slate-300 font-bold"
                      />
                      <div className="w-24 text-right font-black text-slate-900">{formatINR(item.lineTotalPaise)}</div>
                      <button type="button" onClick={() => void handleUpdateCartQty(item.productId, 0)} className="p-1.5 text-rose-600 hover:bg-rose-50 rounded-lg">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {activeSection === 'b2b_mkt_checkout' && cartData?.items?.length > 0 && (
              <div className="pt-4 border-t border-slate-200 space-y-3 text-xs">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Delivery Address</label>
                    <select value={selectedAddressId} onChange={(e) => setSelectedAddressId(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                      <option value="store_primary">{addrData?.storePrimary?.label || 'Primary Store Address'}</option>
                      {(addrData?.savedAddresses || []).map((a: any) => (
                        <option key={a._id} value={a._id}>{a.label}: {a.line1}, {a.pincode}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Delivery Mode</label>
                    <select value={fulfillmentType} onChange={(e) => setFulfillmentType(e.target.value as any)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                      <option value="wholesaler_delivery">Wholesaler Delivery</option>
                      <option value="third_party_transport">Transport / Courier</option>
                      <option value="buyer_pickup">Store Self-Pickup from Warehouse</option>
                    </select>
                  </div>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Payment Mode (B2B)</label>
                    <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as any)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                      <option value="upi">UPI / Instant Bank</option>
                      <option value="netbanking">NetBanking / NEFT</option>
                      <option value="card">Corporate Card</option>
                      {cartData?.creditAccount?.status === 'active' && (
                        <option value="supplier_credit">
                          {isHindi ? 'होलसेलर क्रेडिट से भुगतान करें (Pay Using Wholesaler Credit)' : 'Pay Using Wholesaler Credit'}
                        </option>
                      )}
                    </select>
                    {cartData?.creditAccount?.status === 'active' && paymentMode === 'supplier_credit' && (
                      <div className="mt-1.5 p-2 rounded-lg bg-indigo-50 border border-indigo-200 text-[11px] text-indigo-900 font-semibold">
                        Available Credit: {formatINR(Math.max(0, (cartData.creditAccount.creditLimitPaise || 0) - (cartData.creditAccount.outstandingPaise || 0) - (cartData.creditAccount.reservedPaise || 0)))} • Tenure {cartData.creditAccount.creditPeriodDays || cartData.creditAccount.durationDays || 30}d
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="font-bold text-slate-700 block mb-1">Coupon / Promo Code (Optional)</label>
                    <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} placeholder="Wholesale coupon" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                  </div>
                </div>
                <input value={poNotes} onChange={(e) => setPoNotes(e.target.value)} placeholder="Purchase order instructions / vehicle timing note" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3 h-fit">
            <h3 className="text-sm font-black text-slate-900">Tax & Order Summary ({cartData?.summary?.supplyType === 'inter_state' ? 'IGST' : 'CGST + SGST'})</h3>
            <div className="space-y-1.5 text-xs text-slate-700">
              <div className="flex justify-between"><span>Subtotal</span><strong>{formatINR(cartData?.summary?.subtotalPaise || 0)}</strong></div>
              <div className="flex justify-between text-emerald-700"><span>Slab / Promo Discount</span><strong>-{formatINR(cartData?.summary?.discountPaise || 0)}</strong></div>
              {cartData?.summary?.supplyType === 'inter_state' ? (
                <div className="flex justify-between"><span>IGST</span><strong>{formatINR(cartData?.summary?.igstPaise || 0)}</strong></div>
              ) : (
                <>
                  <div className="flex justify-between"><span>CGST</span><strong>{formatINR(cartData?.summary?.cgstPaise || 0)}</strong></div>
                  <div className="flex justify-between"><span>SGST</span><strong>{formatINR(cartData?.summary?.sgstPaise || 0)}</strong></div>
                </>
              )}
              <div className="flex justify-between"><span>Delivery Fee</span><strong>{formatINR(cartData?.summary?.deliveryChargePaise || 0)}</strong></div>
              <div className="flex justify-between text-sm font-black text-slate-900 pt-2 border-t border-slate-200">
                <span>Grand Total</span>
                <span>{formatINR(cartData?.summary?.totalPaise || 0)}</span>
              </div>
            </div>

            {!cartData?.summary?.minOrderMet && cartData?.items?.length > 0 && (
              <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-800">
                Add {formatINR(cartData.summary.shortfallToMinOrderPaise)} more to meet wholesaler minimum order ({formatINR(cartData.summary.minOrderPaise)}).
              </div>
            )}

            {activeSection === 'b2b_mkt_cart' ? (
              <Button className="w-full" disabled={!cartData?.items?.length || !cartData?.summary?.minOrderMet} onClick={() => onNavigateSection('b2b_mkt_checkout')}>
                Proceed to B2B Checkout
              </Button>
            ) : (
              <Button className="w-full" loading={busy} disabled={!cartData?.items?.length || !cartData?.summary?.minOrderMet} onClick={() => void handleCheckout()}>
                Place Wholesale Purchase Order
              </Button>
            )}
          </Card>
        </div>
      )}

      {/* 10 & 11 & 18. PURCHASE ORDERS, ORDER TRACKING & PURCHASE HISTORY */}
      {(activeSection === 'b2b_mkt_purchase_orders' || activeSection === 'b2b_mkt_order_tracking' || activeSection === 'b2b_mkt_purchase_history') && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-3">
            <input
              value={orderSearch}
              onChange={(e) => setOrderSearch(e.target.value)}
              placeholder="Search PO Number, Invoice, SKU..."
              className="flex-1 min-w-[200px] h-10 px-3 rounded-xl border border-slate-300 text-xs"
            />
            <select value={orderStatusFilter} onChange={(e) => setOrderStatusFilter(e.target.value)} className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white">
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="processing">Processing</option>
              <option value="packed">Packed</option>
              <option value="dispatched">Dispatched</option>
              <option value="partially_received">Partially Received</option>
              <option value="received">Received</option>
              <option value="cancelled">Cancelled</option>
            </select>
          </Card>

          <div className="space-y-3">
            {ordersData.map((o: any) => {
              const stepIdx = TRACKING_STEPS.indexOf(normalizeStepKey(o.status));
              const isSelectedTrack = activeSection === 'b2b_mkt_order_tracking' && (selectedTrackOrderId === o._id || (!selectedTrackOrderId && ordersData[0]?._id === o._id));
              return (
                <Card key={o._id} className="p-4 space-y-3 border border-slate-200">
                  <div className="flex flex-wrap justify-between items-start gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-black text-slate-900">{o.orderNumber}</span>
                        <StatusPill status={o.status} />
                        <Badge tone={o.paymentStatus === 'paid' ? 'green' : 'amber'}>{o.paymentMode} • {o.paymentStatus}</Badge>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {o.sellerId?.companyName || 'Wholesaler'} • {formatDateIST(o.createdAt)} • Invoice: {o.invoiceNumber || 'Pending'}
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-base font-black text-slate-900">{formatINR(o.totalPaise)}</div>
                      <div className="text-[11px] text-slate-500">
                        Remaining GRN Qty: <strong>{o.totalRemainingForGrnQty}</strong> / {o.totalOrderedQty}
                      </div>
                    </div>
                  </div>

                  {/* Stepper for Order Tracking */}
                  {activeSection === 'b2b_mkt_order_tracking' && (
                    <div className="pt-2">
                      <div className="grid grid-cols-7 gap-1 text-[10px] font-bold">
                        {TRACKING_STEPS.map((st, idx) => (
                          <div
                            key={st}
                            className={`p-1.5 rounded-lg text-center capitalize ${
                              idx <= stepIdx && stepIdx >= 0 ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-500'
                            }`}
                          >
                            {st.replace(/_/g, ' ')}
                          </div>
                        ))}
                      </div>
                      {isSelectedTrack && o.statusHistory?.length > 0 && (
                        <div className="mt-2 p-2.5 rounded-xl bg-slate-50 text-[11px] space-y-1">
                          {o.statusHistory.slice(-4).map((h: any, idx: number) => (
                            <div key={idx} className="flex justify-between text-slate-600">
                              <span><strong>{h.status}</strong> — {h.note || h.actorName || 'Updated'}</span>
                              <span>{formatDateIST(h.timestamp)}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-100">
                    {o.totalRemainingForGrnQty > 0 && !['cancelled', 'rejected'].includes(o.status) && (
                      <>
                        <Button size="sm" onClick={() => openOrderForGrn(o, false)}>
                          <ClipboardCheck className="w-3.5 h-3.5 mr-1" /> Full GRN Receive
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => openOrderForGrn(o, true)}>
                          <PackageCheck className="w-3.5 h-3.5 mr-1" /> Partial GRN
                        </Button>
                      </>
                    )}
                    {activeSection !== 'b2b_mkt_order_tracking' && (
                      <Button size="sm" variant="outline" onClick={() => { setSelectedTrackOrderId(o._id); onNavigateSection('b2b_mkt_order_tracking'); }}>
                        <Truck className="w-3.5 h-3.5 mr-1" /> Track
                      </Button>
                    )}
                    {['pending', 'pending_acceptance', 'accepted'].includes(o.status) && (
                      <Button size="sm" variant="outline" className="text-rose-600 border-rose-200" onClick={() => void handleCancelOrder(o._id)}>
                        Cancel PO
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => { setReturnOrderId(o._id); onNavigateSection('b2b_mkt_purchase_returns'); }}>
                      Raise Return
                    </Button>
                  </div>
                </Card>
              );
            })}
            {ordersData.length === 0 && <Card className="p-8 text-center text-xs text-slate-400">No wholesale purchase orders match the selected filter.</Card>}
          </div>
        </div>
      )}

      {/* 12 & 13. GOODS RECEIPT / GRN & PARTIAL GRN */}
      {(activeSection === 'b2b_mkt_grn' || activeSection === 'b2b_mkt_partial_grn') && (
        <div className="space-y-5">
          <div className="p-4 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-950 font-semibold">
            {isHindi
              ? 'नियम: केवल यहाँ "Accepted Qty" सत्यापित करने पर ही आपका रिटेल इन्वेंटरी स्टॉक बढ़ेगा। Damaged / Missing / Rejected मात्रा अलग दर्ज होती है और बिक्री योग्य स्टॉक में नहीं जुड़ती।'
              : 'Strict Inventory Integrity: Retail inventory increases ONLY by the verified Accepted Qty submitted on a GRN. Damaged, Missing, and Rejected units never inflate sellable stock.'}
          </div>

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-black text-slate-900">
                {activeSection === 'b2b_mkt_partial_grn' ? 'Partial Goods Receipt (Remaining PO Quantities)' : 'Goods Receipt Note (GRN Verification)'}
              </div>
              <select
                value={activeGrnOrder?._id || ''}
                onChange={(e) => {
                  const found = ordersData.find((o: any) => String(o._id) === e.target.value);
                  if (found) openOrderForGrn(found, activeSection === 'b2b_mkt_partial_grn');
                }}
                className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white min-w-[260px]"
              >
                {ordersData.map((o: any) => (
                  <option key={o._id} value={o._id}>
                    {o.orderNumber} • Remaining: {o.totalRemainingForGrnQty} units
                  </option>
                ))}
              </select>
            </div>

            {!activeGrnOrder ? (
              <p className="text-xs text-slate-400 py-6 text-center">No pending B2B orders available for GRN entry.</p>
            ) : (
              <div className="space-y-3">
                {(activeGrnOrder.grnItemsSummary || []).map((item: any) => {
                  const val = grnInputs[item.productId] || {
                    acceptedQty: item.remainingQty,
                    damagedQty: 0,
                    missingQty: 0,
                    rejectedQty: 0,
                    batchNo: '',
                    expiryDate: '',
                  };
                  return (
                    <div key={item.productId} className="p-3.5 rounded-xl border border-slate-200 space-y-2 text-xs">
                      <div className="flex justify-between font-bold text-slate-900">
                        <span>{item.name} ({item.sku})</span>
                        <span>Ordered: {item.orderedQty} • Prev Accepted: {item.acceptedQty} • Remaining: <strong>{item.remainingQty}</strong></span>
                      </div>
                      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                        <div>
                          <label className="text-[11px] font-bold text-emerald-700">Accepted Qty</label>
                          <input
                            type="number"
                            min={0}
                            max={item.remainingQty}
                            value={val.acceptedQty}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, acceptedQty: Number(e.target.value || 0) } }))}
                            className="w-full h-9 px-2 rounded-lg border border-slate-300 font-bold"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-rose-700">Damaged Qty</label>
                          <input
                            type="number"
                            min={0}
                            value={val.damagedQty}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, damagedQty: Number(e.target.value || 0) } }))}
                            className="w-full h-9 px-2 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-amber-700">Missing Qty</label>
                          <input
                            type="number"
                            min={0}
                            value={val.missingQty}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, missingQty: Number(e.target.value || 0) } }))}
                            className="w-full h-9 px-2 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-700">Rejected Qty</label>
                          <input
                            type="number"
                            min={0}
                            value={val.rejectedQty}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, rejectedQty: Number(e.target.value || 0) } }))}
                            className="w-full h-9 px-2 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-700">Batch No</label>
                          <input
                            value={val.batchNo}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, batchNo: e.target.value } }))}
                            placeholder="Auto"
                            className="w-full h-9 px-2 rounded-lg border border-slate-300"
                          />
                        </div>
                        <div>
                          <label className="text-[11px] font-bold text-slate-700">Expiry Date</label>
                          <input
                            type="date"
                            value={val.expiryDate}
                            onChange={(e) => setGrnInputs((p) => ({ ...p, [item.productId]: { ...val, expiryDate: e.target.value } }))}
                            className="w-full h-9 px-2 rounded-lg border border-slate-300"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div className="flex flex-wrap gap-3">
                  <input value={grnNotes} onChange={(e) => setGrnNotes(e.target.value)} placeholder="GRN inspection notes / shortage remarks" className="flex-1 h-10 px-3 rounded-xl border border-slate-300 text-xs" />
                  <Button loading={busy} onClick={() => void handleSubmitGrn()}>Confirm GRN & Add Accepted Stock</Button>
                </div>
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-2">
            <div className="text-sm font-black text-slate-900">Recorded GRNs ({grnList.length})</div>
            {grnList.map((g: any) => (
              <div key={g._id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs flex flex-wrap justify-between gap-2">
                <div>
                  <strong>{g.grnNumber}</strong> • PO {g.orderNumber} • {g.wholesalerId?.companyName}
                  <div className="text-slate-500">
                    Accepted: <strong className="text-emerald-700">{g.totalAcceptedQty}</strong> • Damaged: {g.totalDamagedQty} • Missing: {g.totalMissingQty || 0} • Rejected: {g.totalRejectedQty || 0}
                  </div>
                </div>
                <Badge tone={g.grnType === 'full' ? 'green' : 'amber'}>{g.grnType || 'full'}</Badge>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 14. PURCHASE RETURNS */}
      {activeSection === 'b2b_mkt_purchase_returns' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">Request B2B Return / Claim</h3>
            <form onSubmit={handleSubmitReturn} className="space-y-3 text-xs">
              <select value={returnOrderId} onChange={(e) => setReturnOrderId(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                <option value="">Select Purchase Order...</option>
                {ordersData.map((o: any) => (
                  <option key={o._id} value={o._id}>{o.orderNumber} ({formatINR(o.totalPaise)})</option>
                ))}
              </select>
              <select value={returnType} onChange={(e) => setReturnType(e.target.value as any)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                <option value="damaged">Damaged Goods</option>
                <option value="short_qty">Short Supply</option>
                <option value="replacement">Replacement Request</option>
                <option value="return">Full / Partial Return</option>
              </select>
              <textarea value={returnNotes} onChange={(e) => setReturnNotes(e.target.value)} rows={3} placeholder="Explain damaged/short items or batch issue..." className="w-full p-3 rounded-xl border border-slate-300" />
              <Button size="sm" type="submit" loading={busy} className="w-full">Submit Return Claim</Button>
            </form>
          </Card>
          <Card className="lg:col-span-2 p-5 space-y-2.5">
            <h3 className="text-sm font-black text-slate-900">Purchase Return History ({returnsList.length})</h3>
            {returnsList.map((r: any) => (
              <div key={r._id} className="p-3 rounded-xl border border-slate-200 text-xs flex justify-between items-center">
                <div>
                  <div className="font-bold text-slate-900">{r.returnNumber} • PO {r.orderNumber}</div>
                  <div className="text-slate-500">{r.wholesalerId?.companyName} • {r.type} — {r.notes}</div>
                </div>
                <div className="text-right">
                  <StatusPill status={r.status} />
                  <div className="font-bold mt-1">{formatINR(r.requestedAmountPaise || 0)}</div>
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 15 & 16. PURCHASE INVOICES & PAYMENT MANAGEMENT */}
      {(activeSection === 'b2b_mkt_purchase_invoices' || activeSection === 'b2b_mkt_payments') && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {invoicesList.map((inv: any) => (
              <Card key={inv._id} className="p-4 space-y-2.5 text-xs">
                <div className="flex justify-between font-black text-slate-900">
                  <span>{inv.invoiceNumber}</span>
                  <Badge tone={inv.paymentStatus === 'paid' ? 'green' : 'amber'}>{inv.paymentStatus}</Badge>
                </div>
                <div className="text-slate-600">{inv.wholesalerId?.companyName || inv.sellerTaxInfo?.companyName || 'Wholesaler'} • PO {inv.orderNumber}</div>
                <div className="grid grid-cols-2 gap-1 text-[11px] bg-slate-50 p-2 rounded-lg">
                  <span>Total: <strong>{formatINR(inv.totalPaise)}</strong></span>
                  <span>GST ({inv.supplyType}): <strong>{formatINR(inv.taxPaise)}</strong></span>
                  <span>Paid: <strong>{formatINR(inv.amountPaidPaise)}</strong></span>
                  <span className="text-rose-700">Due: <strong>{formatINR(inv.outstandingPaise)}</strong></span>
                </div>
                {inv.outstandingPaise > 0 && (
                  <div className="flex gap-2 pt-1">
                    <input
                      type="number"
                      placeholder="Amount ₹"
                      value={payInvoiceId === inv._id ? payAmountRupees : ''}
                      onChange={(e) => { setPayInvoiceId(inv._id); setPayAmountRupees(e.target.value); }}
                      className="flex-1 h-8 px-2 rounded-lg border border-slate-300"
                    />
                    <select value={payMethod} onChange={(e) => setPayMethod(e.target.value as any)} className="h-8 px-2 rounded-lg border border-slate-300 bg-white">
                      <option value="upi">UPI</option>
                      <option value="netbanking">Bank</option>
                      <option value="card">Card</option>
                    </select>
                    <Button size="sm" loading={busy} onClick={() => void handlePayInvoice(inv._id)}>Pay</Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
          {activeSection === 'b2b_mkt_payments' && reportsData?.payments?.length > 0 && (
            <Card className="p-5 space-y-2">
              <h4 className="text-sm font-black text-slate-900">B2B Payment Ledger</h4>
              {reportsData.payments.map((p: any) => (
                <div key={p._id} className="p-2.5 rounded-xl bg-slate-50 text-xs flex justify-between">
                  <span>{p.paymentRef} • {p.method} • {formatDateIST(p.createdAt)}</span>
                  <strong>{formatINR(p.amountPaise)}</strong>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {/* 17. WHOLESALER CREDIT / UDHAAR */}
      {activeSection === 'b2b_mkt_wholesaler_credit' && (
        <div className="space-y-4">
          <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs font-semibold text-indigo-950">
            {isHindi
              ? 'यह होलसेलर-टू-रिटेलर सप्लायर क्रेडिट है — मॉड्यूल 9 (कस्टमर उधार) से पूरी तरह अलग।'
              : 'Strictly Isolated B2B Wholesaler-to-Retailer Credit Ledger (completely separate from Module 9 Customer-to-Retailer Khata).'}
          </div>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-black text-slate-900">Apply for Wholesaler Credit Facility</h3>
              <form onSubmit={handleApplyCredit} className="space-y-3 text-xs">
                <select value={creditApplyWsId || wholesalers[0]?._id || ''} onChange={(e) => setCreditApplyWsId(e.target.value)} className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white">
                  {wholesalers.map((w: any) => (
                    <option key={w._id} value={w._id}>{w.companyName} ({w.supplierCreditEnabled ? 'Credit Enabled' : 'Prepaid'})</option>
                  ))}
                </select>
                <input type="number" min={1000} value={creditApplyLimitRupees} onChange={(e) => setCreditApplyLimitRupees(e.target.value)} placeholder="Requested Credit Limit (₹)" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                <input value={creditApplyReason} onChange={(e) => setCreditApplyReason(e.target.value)} placeholder="Business purpose" className="w-full h-10 px-3 rounded-xl border border-slate-300" />
                <Button size="sm" type="submit" loading={busy}>Submit Application</Button>
              </form>
            </Card>
            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-black text-slate-900">Active Wholesaler Credit Accounts</h3>
              {(creditData?.accounts || []).map((a: any) => (
                <div key={a._id} className="p-3 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between font-bold">
                    <span>{a.wholesalerId?.companyName || 'Wholesaler'}</span>
                    <Badge tone={a.status === 'active' ? 'green' : 'amber'}>{a.status}</Badge>
                  </div>
                  <div className="flex justify-between">
                    <span>Limit: {formatINR(a.creditLimitPaise)}</span>
                    <span className="font-black text-rose-700">Outstanding: {formatINR(a.outstandingPaise)}</span>
                  </div>
                  {a.outstandingPaise > 0 && (
                    <div className="flex gap-2">
                      <input
                        type="number"
                        placeholder="Repay ₹"
                        value={repayAcctId === a._id ? repayRupees : ''}
                        onChange={(e) => { setRepayAcctId(a._id); setRepayRupees(e.target.value); }}
                        className="flex-1 h-8 px-2 rounded-lg border border-slate-300"
                      />
                      <Button size="sm" loading={busy} onClick={() => void handleRepayCredit(a._id)}>Repay</Button>
                    </div>
                  )}
                </div>
              ))}
            </Card>
          </div>
        </div>
      )}

      {/* 19. WHOLESALE REPORTS & ANALYTICS */}
      {activeSection === 'b2b_mkt_reports' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {DATE_PRESETS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setPreset(p.id)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold ${preset === p.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  {isHindi ? p.hi : p.en}
                </button>
              ))}
            </div>
            <a
              href={`/api/retailer/marketplace/reports?preset=${encodeURIComponent(preset)}&export=csv`}
              className="inline-flex items-center px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800"
            >
              <Download className="w-3.5 h-3.5 mr-1.5" /> Export B2B Report (CSV)
            </a>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Total GST Input Tax Credit</div><div className="text-lg font-black text-blue-700 mt-1">{formatINR(reportsData?.taxSummary?.totalGstInputCreditPaise || 0)}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">CGST + SGST</div><div className="text-lg font-black text-slate-900 mt-1">{formatINR((reportsData?.taxSummary?.totalCgstPaise || 0) + (reportsData?.taxSummary?.totalSgstPaise || 0))}</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">GRN Accuracy Rate</div><div className="text-lg font-black text-emerald-700 mt-1">{reportsData?.grnMetrics?.grnAccuracyPercent ?? 100}%</div></Card>
            <Card className="p-4"><div className="text-xs text-slate-500 font-bold">Slab & Offer Savings</div><div className="text-lg font-black text-violet-700 mt-1">{formatINR(reportsData?.kpis?.totalDiscountSavingsPaise || 0)}</div></Card>
          </div>
        </div>
      )}

      {/* 20. MARKETPLACE SETTINGS */}
      {activeSection === 'b2b_mkt_settings' && settingsDraft && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600" />
            {isHindi ? 'B2B मार्केटप्लेस प्राथमिकताएं और GRN नियम' : 'B2B Marketplace & GRN Preferences'}
          </h3>
          <form onSubmit={handleSaveSettings} className="space-y-3 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Default Fulfillment Type</label>
                <select
                  value={String(settingsDraft.preferredFulfillmentType || 'wholesaler_delivery')}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, preferredFulfillmentType: e.target.value }))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="wholesaler_delivery">Wholesaler Delivery</option>
                  <option value="third_party_transport">Transport / Courier</option>
                  <option value="buyer_pickup">Store Pickup</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">Default Payment Mode</label>
                <select
                  value={String(settingsDraft.preferredPaymentMethod || 'upi')}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, preferredPaymentMethod: e.target.value }))}
                  className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
                >
                  <option value="upi">UPI</option>
                  <option value="netbanking">NetBanking</option>
                  <option value="supplier_credit">Wholesaler Credit</option>
                </select>
              </div>
            </div>
            {[
              { key: 'autoCreateMissingProducts', label: 'Auto-create missing Store Product SKU during verified GRN sync' },
              { key: 'allowPartialGrn', label: 'Allow multiple partial GRN receipts per Purchase Order' },
              { key: 'requireDamageNotesOnGrn', label: 'Require inspection notes when reporting damaged/missing units' },
              { key: 'lowStockAutoReorderAlert', label: 'Highlight low-stock store SKUs inside Wholesale Catalogue' },
              { key: 'notifyOrderUpdates', label: 'Real-time alerts when wholesaler accepts, packs, or dispatches POs' },
            ].map((opt) => (
              <label key={opt.key} className="flex items-center gap-2 font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(settingsDraft[opt.key])}
                  onChange={(e) => setSettingsDraft((s) => ({ ...s, [opt.key]: e.target.checked }))}
                />
                {opt.label}
              </label>
            ))}
            <Button type="submit" loading={busy}>Save Marketplace Settings</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
