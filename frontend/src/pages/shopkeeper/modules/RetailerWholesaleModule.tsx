import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, CreditCard, FileText, Package, Plus, ShoppingCart, Star, Trash2, Warehouse } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';
import { formatINR } from '../../../utils/format';
import { Badge, Button, Card } from '../../../components/ui/Primitives';

export function RetailerWholesaleModule({
  activeView,
  onNavigate,
  onSuccess,
  onError,
}: {
  activeView: 'wholesale_discover' | 'wholesale_catalog' | 'wholesale_orders' | 'wholesale_invoices' | 'wholesale_credit';
  onNavigate: (tab: string) => void;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [wsSearch, setWsSearch] = useState('');
  const [onlyServiceable, setOnlyServiceable] = useState(false);
  const [selectedWholesalerId, setSelectedWholesalerId] = useState<string>('');
  const [qtyMap, setQtyMap] = useState<Record<string, number>>({});
  const [paymentMode, setPaymentMode] = useState<'upi' | 'card' | 'netbanking' | 'gateway' | 'supplier_credit'>('upi');
  const [fulfillmentType, setFulfillmentType] = useState<'wholesaler_delivery' | 'third_party_transport' | 'buyer_pickup'>('wholesaler_delivery');
  const [couponCode, setCouponCode] = useState('');
  const [busy, setBusy] = useState(false);

  // GRN Receive modal state
  const [grnOrder, setGrnOrder] = useState<any | null>(null);
  const [grnLines, setGrnLines] = useState<Record<string, { receivedQty: number; damagedQty: number; batchNo: string; expiryDate: string }>>({});
  const [grnNotes, setGrnNotes] = useState('');

  // Credit application & repayment state
  const [creditApplyWsId, setCreditApplyWsId] = useState('');
  const [creditLimitRupees, setCreditLimitRupees] = useState('50000');
  const [repayAcctId, setRepayAcctId] = useState('');
  const [repayRupees, setRepayRupees] = useState('');

  const { data: wholesalers = [] } = useQuery({
    queryKey: ['retailer-erp-wholesalers', wsSearch, onlyServiceable],
    queryFn: async () =>
      (await api.get(`/shopkeeper/erp/wholesale/wholesalers?q=${encodeURIComponent(wsSearch)}&onlyServiceable=${onlyServiceable}`)).data.data,
  });

  const activeWholesalerId = selectedWholesalerId || wholesalers[0]?._id || '';

  const { data: wsCatalogData } = useQuery({
    queryKey: ['retailer-erp-ws-catalog', activeWholesalerId],
    queryFn: async () => (await api.get(`/shopkeeper/erp/wholesale/wholesalers/${activeWholesalerId}/catalog`)).data.data,
    enabled: Boolean(activeWholesalerId) && activeView === 'wholesale_catalog',
  });

  const { data: cartData } = useQuery({
    queryKey: ['retailer-erp-ws-cart'],
    queryFn: async () => (await api.get('/shopkeeper/erp/wholesale/cart')).data.data,
  });

  const { data: b2bOrders = [] } = useQuery({
    queryKey: ['retailer-erp-ws-orders'],
    queryFn: async () => (await api.get('/shopkeeper/erp/wholesale/orders')).data.data,
    enabled: activeView === 'wholesale_orders' || activeView === 'wholesale_invoices',
  });

  const { data: invoices = [] } = useQuery({
    queryKey: ['retailer-erp-ws-invoices'],
    queryFn: async () => (await api.get('/shopkeeper/erp/wholesale/invoices')).data.data,
    enabled: activeView === 'wholesale_invoices',
  });

  const { data: creditData } = useQuery({
    queryKey: ['retailer-erp-ws-credit'],
    queryFn: async () => (await api.get('/shopkeeper/erp/wholesale/credit')).data.data,
    enabled: activeView === 'wholesale_credit',
  });

  const handleAddToCart = async (product: { _id: string; moq?: number }) => {
    const qty = Math.max(product.moq || 1, qtyMap[product._id] || product.moq || 1);
    setBusy(true);
    try {
      await api.post('/shopkeeper/erp/wholesale/cart/items', { productId: product._id, quantity: qty });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-cart'] });
      onSuccess(isHindi ? 'थोक उत्पाद कार्ट में जोड़ा गया।' : 'Wholesale item added to B2B cart.');
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const handlePlaceB2bOrder = async () => {
    if (!cartData?.wholesaler?._id || !cartData?.items?.length) return;
    setBusy(true);
    try {
      await api.post('/shopkeeper/erp/wholesale/orders/checkout', {
        wholesalerId: cartData.wholesaler._id,
        items: cartData.items.map((i: { productId: string; quantity: number }) => ({ productId: i.productId, quantity: i.quantity })),
        paymentMode,
        fulfillmentType,
        couponCode: couponCode.trim() || undefined,
        idempotencyKey: `RET-B2B-${Date.now()}`,
      });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-cart'] });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-orders'] });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-dashboard'] });
      onSuccess(isHindi ? 'थोक खरीद ऑर्डर (PO) सफलतापूर्वक सबमिट हो गया।' : 'Wholesale Purchase Order submitted successfully.');
      onNavigate('wholesale_orders');
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const openGrnModal = (order: any) => {
    const init: Record<string, { receivedQty: number; damagedQty: number; batchNo: string; expiryDate: string }> = {};
    for (const item of order.items || []) {
      init[String(item.productId)] = {
        receivedQty: item.quantity,
        damagedQty: 0,
        batchNo: `GRN-${order.orderNumber.slice(-4)}`,
        expiryDate: '',
      };
    }
    setGrnLines(init);
    setGrnNotes('');
    setGrnOrder(order);
  };

  const handleSubmitGrn = async () => {
    if (!grnOrder) return;
    setBusy(true);
    try {
      const items = Object.entries(grnLines).map(([wholesalerProductId, row]) => ({
        wholesalerProductId,
        receivedQty: Number(row.receivedQty) || 0,
        damagedQty: Number(row.damagedQty) || 0,
        batchNo: row.batchNo,
        expiryDate: row.expiryDate || undefined,
      }));
      await api.post(`/shopkeeper/erp/wholesale/orders/${grnOrder._id}/receive-grn`, {
        createMissingShopProducts: true,
        notes: grnNotes,
        items,
      });
      setGrnOrder(null);
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-orders'] });
      await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-inventory'] });
      onSuccess(isHindi ? 'माल प्राप्त (GRN) हुआ और स्टोर इन्वेंटरी अपडेट हो गई।' : 'Goods Received (GRN) and synced into Store Inventory!');
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRaiseDispute = async (orderId: string) => {
    const description = window.prompt(isHindi ? 'समस्या/नुकसान का विवरण दर्ज करें:' : 'Describe short/damaged quantity or dispute:');
    if (!description || description.trim().length < 5) return;
    try {
      await api.post(`/shopkeeper/erp/wholesale/orders/${orderId}/dispute`, {
        category: 'damaged_goods',
        description: description.trim(),
      });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-orders'] });
      onSuccess(isHindi ? 'थोक विवाद दर्ज किया गया।' : 'B2B dispute submitted.');
    } catch (e) {
      onError(getApiError(e));
    }
  };

  const handleApplyCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetWs = creditApplyWsId || wholesalers[0]?._id;
    if (!targetWs) return;
    setBusy(true);
    try {
      await api.post('/shopkeeper/erp/wholesale/credit/apply', {
        wholesalerId: targetWs,
        requestedLimitPaise: Math.max(100000, Math.round((Number(creditLimitRupees) || 50000) * 100)),
        durationDays: 30,
        reason: 'Retailer working capital stock credit request',
      });
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-credit'] });
      onSuccess(isHindi ? 'सप्लायर क्रेडिट आवेदन भेजा गया।' : 'Wholesaler credit application submitted.');
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleRepayCredit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!repayAcctId || !repayRupees) return;
    setBusy(true);
    try {
      await api.post(`/shopkeeper/erp/wholesale/credit/${repayAcctId}/repay`, {
        amountPaise: Math.round(Number(repayRupees) * 100),
        paymentMethod: 'upi',
      });
      setRepayRupees('');
      setRepayAcctId('');
      await qc.invalidateQueries({ queryKey: ['retailer-erp-ws-credit'] });
      onSuccess(isHindi ? 'होलसेलर क्रेडिट भुगतान दर्ज हुआ।' : 'Wholesaler credit repayment recorded.');
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (activeView === 'wholesale_discover') {
    return (
      <div className="space-y-5">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
          <input
            value={wsSearch}
            onChange={(e) => setWsSearch(e.target.value)}
            placeholder={isHindi ? 'नाम, शहर, पिनकोड या श्रेणी से होलसेलर खोजें...' : 'Search verified wholesalers by name, city, category, or PIN...'}
            className="flex-1 min-w-[240px] h-10 px-3.5 rounded-xl border border-slate-300 text-sm"
          />
          <label className="flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input type="checkbox" checked={onlyServiceable} onChange={(e) => setOnlyServiceable(e.target.checked)} />
            {isHindi ? 'केवल मेरे पिनकोड वाले सप्लायर' : 'Only serving my store PIN'}
          </label>
        </Card>

        {wholesalers.length === 0 ? (
          <Card className="p-8 text-center text-sm text-slate-500">
            {isHindi ? 'फ़िल्टर के अनुसार कोई स्वीकृत होलसेलर नहीं मिला।' : 'No approved wholesalers matched the current filter.'}
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {wholesalers.map((w: any) => (
              <Card key={w._id} className="p-5 flex flex-col justify-between gap-4 border border-slate-200 hover:border-blue-400 transition">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-black text-slate-900 text-base">{w.companyName}</h3>
                      <p className="text-xs text-slate-500">{w.category} • {w.city} ({w.pincode})</p>
                    </div>
                    <Badge tone={w.servesMyPincode ? 'green' : 'slate'}>
                      {w.servesMyPincode ? (isHindi ? 'पिन सेवा योग्य' : 'Serves PIN') : 'All-Area'}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-2 pt-2 text-[11px]">
                    <div className="p-2 rounded-xl bg-slate-50">
                      <div className="text-slate-500">{isHindi ? 'उत्पाद' : 'Catalog'}</div>
                      <div className="font-black text-slate-900">{w.productCount || 0} SKUs</div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50">
                      <div className="text-slate-500">{isHindi ? 'न्यूनतम ऑर्डर' : 'Min Order'}</div>
                      <div className="font-black text-slate-900">{formatINR(w.minOrderPaise || 0)}</div>
                    </div>
                    <div className="p-2 rounded-xl bg-slate-50">
                      <div className="text-slate-500">{isHindi ? 'रेटिंग' : 'Rating'}</div>
                      <div className="font-black text-amber-600 flex items-center gap-1"><Star className="w-3 h-3 fill-amber-500" /> {w.ratingAvg || 4.5}</div>
                    </div>
                  </div>
                </div>
                <div className="flex items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <Badge tone={w.supplierCreditEnabled ? 'blue' : 'slate'}>
                    {w.supplierCreditEnabled ? (isHindi ? 'थोक क्रेडिट उपलब्ध' : 'Credit Available') : isHindi ? 'तत्काल भुगतान' : 'Prepaid'}
                  </Badge>
                  <Button
                    size="sm"
                    onClick={() => {
                      setSelectedWholesalerId(w._id);
                      onNavigate('wholesale_catalog');
                    }}
                  >
                    {isHindi ? 'कैटलॉग देखें' : 'Browse Catalog'}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (activeView === 'wholesale_catalog') {
    const ws = wsCatalogData?.wholesaler;
    const products = wsCatalogData?.products || [];
    const cartItems = cartData?.items || [];

    return (
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Warehouse className="w-4 h-4 text-blue-600" />
              <select
                value={activeWholesalerId}
                onChange={(e) => setSelectedWholesalerId(e.target.value)}
                className="h-10 px-3 rounded-xl border border-slate-300 text-sm font-bold bg-white"
              >
                {wholesalers.map((w: any) => (
                  <option key={w._id} value={w._id}>
                    {w.companyName} ({w.city})
                  </option>
                ))}
              </select>
            </div>
            {ws && (
              <div className="text-xs text-slate-600">
                {isHindi ? 'न्यूनतम PO:' : 'Min PO:'} <strong>{formatINR(ws.minOrderPaise || 0)}</strong> • {isHindi ? 'डिस्पैच:' : 'Dispatch:'}{' '}
                <strong>{ws.dispatchTimeHours || 24}h</strong>
              </div>
            )}
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {products.map((p: any) => {
              const basePrice = p.contractPricePaise ?? p.wholesalePricePaise ?? p.sellingPricePaise;
              const qtyVal = qtyMap[p._id] ?? p.moq ?? 1;
              return (
                <Card key={p._id} className="p-4 space-y-3 border border-slate-200">
                  <div className="flex justify-between gap-2">
                    <div>
                      <h4 className="font-black text-slate-900 text-sm">{p.name}</h4>
                      <p className="text-[11px] text-slate-500">{p.brand} • {p.packSize} • SKU: {p.sku}</p>
                    </div>
                    <Badge tone={p.availableStock > 0 ? 'green' : 'red'}>
                      {isHindi ? `स्टॉक: ${p.availableStock}` : `Stock: ${p.availableStock}`}
                    </Badge>
                  </div>

                  <div className="flex items-baseline justify-between">
                    <div>
                      <span className="text-lg font-black text-blue-700">{formatINR(basePrice)}</span>
                      <span className="text-[11px] text-slate-400 ml-1">/{p.unit}</span>
                    </div>
                    <span className="text-[11px] font-bold text-slate-600">MOQ: {p.moq || 1}</span>
                  </div>

                  {Array.isArray(p.slabs) && p.slabs.length > 0 && (
                    <div className="flex flex-wrap gap-1.5">
                      {p.slabs.map((s: any, idx: number) => (
                        <span key={idx} className="px-2 py-0.5 rounded-lg bg-amber-50 border border-amber-200 text-[10px] font-bold text-amber-900">
                          {s.minQty}+ → {formatINR(s.pricePaise)}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="number"
                      min={p.moq || 1}
                      value={qtyVal}
                      onChange={(e) => setQtyMap((prev) => ({ ...prev, [p._id]: Math.max(1, Number(e.target.value) || 1) }))}
                      className="w-24 h-9 px-2.5 rounded-xl border border-slate-300 text-xs font-bold"
                    />
                    <Button
                      size="sm"
                      disabled={busy || p.availableStock < (p.moq || 1)}
                      onClick={() => void handleAddToCart(p)}
                      className="flex-1"
                    >
                      <Plus className="w-3.5 h-3.5 mr-1" />
                      {isHindi ? 'कार्ट में जोड़ें' : 'Add to B2B Cart'}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>
        </div>

        {/* Sticky B2B Checkout Cart */}
        <Card className="p-5 h-fit sticky top-20 space-y-4 border-2 border-blue-100">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <ShoppingCart className="w-4 h-4 text-blue-600" />
              {isHindi ? 'थोक खरीद कार्ट' : 'Wholesale PO Cart'}
            </h3>
            {cartItems.length > 0 && (
              <button
                type="button"
                onClick={async () => {
                  await api.delete('/shopkeeper/erp/wholesale/cart');
                  void qc.invalidateQueries({ queryKey: ['retailer-erp-ws-cart'] });
                }}
                className="text-[11px] font-bold text-rose-600 hover:underline"
              >
                {isHindi ? 'खाली करें' : 'Clear'}
              </button>
            )}
          </div>

          {!cartItems.length ? (
            <p className="text-xs text-slate-400 py-8 text-center">
              {isHindi ? 'थोक उत्पाद जोड़ें और सीधे खरीद ऑर्डर दें।' : 'Add bulk items from an approved wholesaler to place a PO.'}
            </p>
          ) : (
            <div className="space-y-3">
              <div className="p-2.5 rounded-xl bg-sky-50 text-xs font-bold text-blue-900">
                {cartData.wholesaler?.companyName}
              </div>
              <div className="space-y-2 max-h-60 overflow-y-auto">
                {cartItems.map((it: any) => (
                  <div key={it.productId} className="p-2.5 rounded-xl border border-slate-200 text-xs flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-bold text-slate-900 truncate">{it.name}</div>
                      <div className="text-[11px] text-slate-500">
                        {it.quantity} × {formatINR(it.unitPricePaise)} ({it.appliedTier})
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-black text-slate-900">{formatINR(it.lineTotalPaise)}</span>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.delete(`/shopkeeper/erp/wholesale/cart/items/${it.productId}`);
                          void qc.invalidateQueries({ queryKey: ['retailer-erp-ws-cart'] });
                        }}
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100 text-xs">
                <div className="flex justify-between">
                  <span className="text-slate-600">Subtotal + GST:</span>
                  <strong>{formatINR(cartData.summary?.totalPaise || 0)}</strong>
                </div>
                <select value={fulfillmentType} onChange={(e) => setFulfillmentType(e.target.value as any)} className="w-full h-9 px-2.5 rounded-xl border border-slate-300 text-xs">
                  <option value="wholesaler_delivery">{isHindi ? 'होलसेलर डिलीवरी' : 'Wholesaler Delivery'}</option>
                  <option value="buyer_pickup">{isHindi ? 'स्वयं पिकअप' : 'Self Pickup'}</option>
                  <option value="third_party_transport">{isHindi ? 'ट्रांसपोर्ट डिलीवरी' : '3rd Party Transport'}</option>
                </select>
                <select value={paymentMode} onChange={(e) => setPaymentMode(e.target.value as any)} className="w-full h-9 px-2.5 rounded-xl border border-slate-300 text-xs">
                  <option value="upi">UPI / Instant</option>
                  <option value="gateway">NetBanking / Card / Gateway</option>
                  <option value="supplier_credit">{isHindi ? 'होलसेलर क्रेडिट / उधार' : 'Wholesaler Supplier Credit'}</option>
                </select>
                <input
                  value={couponCode}
                  onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                  placeholder={isHindi ? 'B2B कूपन कोड (वैकल्पिक)' : 'Wholesale Coupon Code (optional)'}
                  className="w-full h-9 px-2.5 rounded-xl border border-slate-300 text-xs uppercase"
                />
                <Button className="w-full" loading={busy} onClick={() => void handlePlaceB2bOrder()}>
                  {isHindi ? 'थोक खरीद ऑर्डर दें (PO)' : 'Place Wholesale Purchase Order'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (activeView === 'wholesale_orders') {
    return (
      <div className="space-y-4">
        <Card className="p-4 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'थोक खरीद ऑर्डर और इन्वेंटरी रिसीविंग (GRN)' : 'Wholesale Purchase Orders & Store Stock Sync (GRN)'}</h3>
            <p className="text-[11px] text-slate-500">
              {isHindi ? 'प्राप्त माल की पुष्टि (GRN) करते ही उत्पाद सीधे आपकी दुकान की B2C इन्वेंटरी में जुड़ जाते हैं।' : 'Recording a Goods Received Note (GRN) atomically adds verified units into your Store Inventory.'}
            </p>
          </div>
          <Button size="sm" onClick={() => onNavigate('wholesale_discover')}>
            <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'नया थोक ऑर्डर' : 'New Purchase Order'}
          </Button>
        </Card>

        {!b2bOrders.length ? (
          <Card className="p-8 text-center text-sm text-slate-500">{isHindi ? 'अभी तक कोई थोक खरीद ऑर्डर नहीं दिया गया है।' : 'No wholesale purchase orders placed yet.'}</Card>
        ) : (
          <div className="space-y-3">
            {b2bOrders.map((po: any) => (
              <Card key={po._id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-slate-900 text-sm">{po.orderNumber}</span>
                      <Badge tone="blue">{po.status}</Badge>
                      <Badge tone={po.paymentStatus === 'paid' ? 'green' : 'amber'}>{po.paymentMode} • {po.paymentStatus}</Badge>
                    </div>
                    <div className="text-xs text-slate-500 mt-0.5">
                      {po.sellerId?.companyName || 'Wholesaler'} • {new Date(po.createdAt).toLocaleString()}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-base font-black text-slate-900 mr-2">{formatINR(po.totalPaise)}</span>
                    {!po.grnReceipt && !['cancelled', 'rejected'].includes(po.status) && (
                      <Button size="sm" onClick={() => openGrnModal(po)}>
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                        {isHindi ? 'माल प्राप्त करें (GRN)' : 'Receive into Inventory (GRN)'}
                      </Button>
                    )}
                    {po.grnReceipt && (
                      <Badge tone="green">GRN: {po.grnReceipt.grnNumber} (+{po.grnReceipt.totalAcceptedQty})</Badge>
                    )}
                    <Button size="sm" variant="outline" onClick={() => void handleRaiseDispute(po._id)}>
                      <AlertTriangle className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'विवाद' : 'Dispute'}
                    </Button>
                  </div>
                </div>
                <div className="text-xs text-slate-600 flex flex-wrap gap-2">
                  {(po.items || []).map((it: any, idx: number) => (
                    <span key={idx} className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200">
                      {it.name} × {it.quantity} ({formatINR(it.unitPricePaise)})
                    </span>
                  ))}
                </div>
              </Card>
            ))}
          </div>
        )}

        {grnOrder && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <Card className="max-w-2xl w-full p-6 space-y-4 max-h-[88vh] overflow-y-auto bg-white">
              <h3 className="text-base font-black text-slate-900">
                {isHindi ? `GRN रसीद — ${grnOrder.orderNumber}` : `Record Goods Receipt (GRN) — ${grnOrder.orderNumber}`}
              </h3>
              <div className="space-y-3">
                {(grnOrder.items || []).map((it: any) => {
                  const key = String(it.productId);
                  const row = grnLines[key] || { receivedQty: it.quantity, damagedQty: 0, batchNo: 'GRN-1', expiryDate: '' };
                  return (
                    <div key={key} className="p-3 rounded-xl border border-slate-200 space-y-2 text-xs">
                      <div className="font-bold text-slate-900">{it.name} (Ordered: {it.quantity})</div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-500">Received Qty</label>
                          <input type="number" min={0} value={row.receivedQty} onChange={(e) => setGrnLines({ ...grnLines, [key]: { ...row, receivedQty: Number(e.target.value) } })} className="w-full h-8 px-2 rounded-lg border" />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Damaged/Short</label>
                          <input type="number" min={0} value={row.damagedQty} onChange={(e) => setGrnLines({ ...grnLines, [key]: { ...row, damagedQty: Number(e.target.value) } })} className="w-full h-8 px-2 rounded-lg border" />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Batch No.</label>
                          <input value={row.batchNo} onChange={(e) => setGrnLines({ ...grnLines, [key]: { ...row, batchNo: e.target.value } })} className="w-full h-8 px-2 rounded-lg border" />
                        </div>
                        <div>
                          <label className="block text-[10px] text-slate-500">Expiry Date</label>
                          <input type="date" value={row.expiryDate} onChange={(e) => setGrnLines({ ...grnLines, [key]: { ...row, expiryDate: e.target.value } })} className="w-full h-8 px-2 rounded-lg border" />
                        </div>
                      </div>
                    </div>
                  );
                })}
                <input
                  value={grnNotes}
                  onChange={(e) => setGrnNotes(e.target.value)}
                  placeholder={isHindi ? 'रिसीविंग टिप्पणी (वैकल्पिक)' : 'Receiving notes / discrepancy remarks'}
                  className="w-full h-10 px-3 rounded-xl border text-xs"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="outline" size="sm" onClick={() => setGrnOrder(null)}>{isHindi ? 'रद्द करें' : 'Cancel'}</Button>
                <Button size="sm" loading={busy} onClick={() => void handleSubmitGrn()}>
                  {isHindi ? 'GRN कन्फर्म कर इन्वेंटरी जोड़ें' : 'Confirm GRN & Add to Store Stock'}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (activeView === 'wholesale_invoices') {
    return (
      <Card className="p-5 space-y-4">
        <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
          <FileText className="w-4 h-4 text-blue-600" />
          {isHindi ? 'सप्लायर चालान (Wholesale Invoices)' : 'Wholesaler Tax Invoices'}
        </h3>
        {!invoices.length ? (
          <p className="text-xs text-slate-400 py-8 text-center">{isHindi ? 'कोई सप्लायर चालान उपलब्ध नहीं है।' : 'No wholesaler invoices generated yet.'}</p>
        ) : (
          <div className="space-y-2.5">
            {invoices.map((inv: any) => (
              <div key={inv._id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-black text-slate-900">{inv.invoiceNumber}</div>
                  <div className="text-slate-500">{inv.wholesalerId?.companyName || 'Wholesaler'} • PO: {inv.orderNumber}</div>
                </div>
                <div className="flex items-center gap-3">
                  <div className="text-right">
                    <div className="font-black text-slate-900">{formatINR(inv.totalAmountPaise || inv.grandTotalPaise || 0)}</div>
                    <div className="text-[11px] text-slate-500">Tax: {formatINR(inv.taxAmountPaise || inv.totalTaxPaise || 0)}</div>
                  </div>
                  <Badge tone={inv.paymentStatus === 'paid' ? 'green' : 'amber'}>{inv.paymentStatus}</Badge>
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    );
  }

  // Separated Wholesaler-to-Retailer Supplier Credit
  const accounts = creditData?.accounts || [];
  const requests = creditData?.requests || [];
  const transactions = creditData?.transactions || [];

  return (
    <div className="space-y-5">
      <div className="p-4 rounded-2xl bg-indigo-50 border border-indigo-200 text-xs text-indigo-950 font-semibold">
        {isHindi
          ? 'यह अनुभाग केवल होलसेलर से ली गई व्यापारिक थोक उधारी (B2B Credit) को दिखाता है और ग्राहक खाता से पूरी तरह अलग है।'
          : 'This B2B Supplier Credit ledger is strictly isolated from your Customer-to-Retailer Digital Khata.'}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-blue-600" />
            {isHindi ? 'होलसेलर क्रेडिट सीमा के लिए आवेदन करें' : 'Apply for Wholesaler Supplier Credit'}
          </h3>
          <form onSubmit={handleApplyCredit} className="space-y-3 text-xs">
            <select
              value={creditApplyWsId || wholesalers[0]?._id || ''}
              onChange={(e) => setCreditApplyWsId(e.target.value)}
              className="w-full h-10 px-3 rounded-xl border border-slate-300 bg-white"
            >
              {wholesalers.map((w: any) => (
                <option key={w._id} value={w._id}>
                  {w.companyName} ({w.supplierCreditEnabled ? 'Credit Enabled' : 'Disabled'})
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1000}
              value={creditLimitRupees}
              onChange={(e) => setCreditLimitRupees(e.target.value)}
              placeholder="Requested Limit (₹)"
              className="w-full h-10 px-3 rounded-xl border border-slate-300"
            />
            <Button size="sm" type="submit" loading={busy}>
              {isHindi ? 'क्रेडिट अनुरोध भेजें' : 'Submit Credit Application'}
            </Button>
          </form>
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'सक्रिय होलसेलर क्रेडिट खाते' : 'Active Wholesaler Credit Lines'}</h3>
          {!accounts.length ? (
            <p className="text-xs text-slate-400 py-4">{isHindi ? 'कोई सप्लायर क्रेडिट खाता नहीं।' : 'No wholesaler credit accounts yet.'}</p>
          ) : (
            <div className="space-y-2.5">
              {accounts.map((a: any) => (
                <div key={a._id} className="p-3 rounded-xl border border-slate-200 text-xs space-y-2">
                  <div className="flex justify-between font-bold text-slate-900">
                    <span>{a.wholesalerId?.companyName || 'Wholesaler'}</span>
                    <Badge tone={a.status === 'active' ? 'green' : 'amber'}>{a.status}</Badge>
                  </div>
                  <div className="flex justify-between text-slate-600">
                    <span>Limit: {formatINR(a.creditLimitPaise)}</span>
                    <span className="font-black text-rose-600">Due: {formatINR(a.outstandingPaise)}</span>
                  </div>
                  {a.outstandingPaise > 0 && (
                    <div className="flex gap-2">
                      <input
                        type="number"
                        placeholder="Repay ₹"
                        value={repayAcctId === a._id ? repayRupees : ''}
                        onChange={(e) => {
                          setRepayAcctId(a._id);
                          setRepayRupees(e.target.value);
                        }}
                        className="flex-1 h-8 px-2 rounded-lg border text-xs"
                      />
                      <Button size="sm" loading={busy} onClick={(e) => void handleRepayCredit(e)}>
                        {isHindi ? 'भुगतान करें' : 'Repay'}
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      {(requests.length > 0 || transactions.length > 0) && (
        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'आवेदन व लेनदेन इतिहास' : 'Recent Supplier Credit History'}</h3>
          <div className="space-y-1.5 text-xs">
            {requests.map((r: any) => (
              <div key={r._id} className="p-2.5 rounded-xl bg-slate-50 flex justify-between">
                <span>Request {r.requestNumber} • {r.counterpartyName} ({formatINR(r.requestedLimitPaise)})</span>
                <Badge tone="blue">{r.status}</Badge>
              </div>
            ))}
            {transactions.slice(0, 10).map((t: any) => (
              <div key={t._id} className="p-2.5 rounded-xl border border-slate-100 flex justify-between">
                <span>{t.transactionRef} • {t.type} ({t.notes})</span>
                <strong>{formatINR(t.amountPaise)}</strong>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
