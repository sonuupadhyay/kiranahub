import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Building2,
  CreditCard,
  FileCheck2,
  FileText,
  HelpCircle,
  Landmark,
  LayoutDashboard,
  Package,
  Printer,
  RotateCcw,
  Scale,
  ShoppingCart,
  Store,
  Trash2,
  Truck,
} from 'lucide-react';
import { DashboardShell } from '../../layouts/DashboardShell';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Button, Card, StatCard, StatusPill, Badge } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, getProductArt, getProductFallbackSvg, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode } from '../../i18n/helpers';
import { AssignedAgreementsPanel } from '../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../components/PortalSupportDisputePanel';

export type BusinessBuyerTab =
  | 'overview'
  | 'marketplace'
  | 'compare'
  | 'cart'
  | 'orders'
  | 'pos'
  | 'rfqs'
  | 'invoices'
  | 'payments'
  | 'supplier_credit'
  | 'returns'
  | 'lender'
  | 'profile'
  | 'kyc'
  | 'notifications';

export function BusinessBuyerDashboard({ defaultTab = 'overview' }: { defaultTab?: BusinessBuyerTab }) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { pincode: storePincode, user } = useAppStore();
  const [activeTab, setActiveTab] = useState<string>(defaultTab);
  const [selectedAddressId, setSelectedAddressId] = useState<string>('');
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  // Marketplace & compare state
  const [prodSearch, setProdSearch] = useState('');
  const [prodQtys, setProdQtys] = useState<Record<string, number>>({});
  const [checkoutMode, setCheckoutMode] = useState<'upi' | 'bank_transfer' | 'supplier_credit'>('upi');
  const [checkoutNotes, setCheckoutNotes] = useState('');

  // Invoices & returns modals
  const [invoiceOrderId, setInvoiceOrderId] = useState<string | null>(null);
  const [returnOrderId, setReturnOrderId] = useState<string>('');
  const [returnType, setReturnType] = useState<'damaged' | 'short_supply' | 'quality_issue' | 'wrong_item'>('damaged');
  const [returnNotes, setReturnNotes] = useState('');

  const [rfqForm, setRfqForm] = useState({
    productName: '',
    requiredQuantity: '30',
    unit: 'bag',
    requiredDeliveryDate: new Date(Date.now() + 86400000 * 4).toISOString().slice(0, 10),
    deliveryPincode: '462001',
    deliveryLocation: 'Bhopal Commercial Complex',
    expectedPriceRupees: '1850',
  });
  const [supApplyForm, setSupApplyForm] = useState({
    wholesalerId: '',
    requestedLimitRupees: '50000',
    durationDays: '30',
    expectedMonthlyPurchaseRupees: '100000',
    reason: 'Working capital grocery stock replenishment',
    remarks: '',
  });
  const [repayInput, setRepayInput] = useState<Record<string, string>>({});
  const [repayRefInput, setRepayRefInput] = useState<Record<string, string>>({});
  const [loanForm, setLoanForm] = useState({ requestedRupees: '100000', tenureDays: '60', consent: true, kyc: true });

  const isBusinessBuyerAccount = Boolean(
    user && (user.roles?.includes('business_buyer') || user.activeRole === 'business_buyer')
  );

  const profileQ = useQuery({
    queryKey: ['b2b-buyer-profile', user?.id],
    queryFn: async () => (await api.get('/business-buyers/profile')).data.data,
    enabled: isBusinessBuyerAccount,
    retry: false,
  });
  const addressesQ = useQuery({
    queryKey: ['addresses', user?.id],
    queryFn: async () => (await api.get('/addresses')).data.data,
    enabled: Boolean(user),
  });
  const savedAddresses = Array.isArray(addressesQ.data) ? addressesQ.data : (addressesQ.data?.items || []);
  const activeAddressObj = savedAddresses.find((a: { _id: string }) => a._id === selectedAddressId) || savedAddresses[0];
  const effectiveCheckoutPincode = activeAddressObj?.pincode || profileQ.data?.profile?.pincode || storePincode;

  const cartQ = useQuery({
    queryKey: ['b2b-cart', user?.id, effectiveCheckoutPincode],
    queryFn: async () => (await api.get('/b2b/cart', { params: { pincode: effectiveCheckoutPincode } })).data.data,
    enabled: Boolean(user),
  });
  const b2bPromosQ = useQuery({
    queryKey: ['b2b-eligible-promos', user?.id, effectiveCheckoutPincode],
    queryFn: async () =>
      (await api.get('/b2b/promotions/retailer-eligible', { params: { pincode: effectiveCheckoutPincode, portal: 'retailer' } })).data.data,
    enabled: Boolean(user),
  });
  const [couponDraft, setCouponDraft] = useState('');
  const productsQ = useQuery({
    queryKey: ['b2b-dashboard-products', storePincode, prodSearch],
    queryFn: async () =>
      (await api.get('/b2b/products', { params: { pincode: storePincode, q: prodSearch || undefined, limit: 24 } })).data.data,
  });
  const compareQ = useQuery({
    queryKey: ['b2b-dashboard-compare', storePincode, prodSearch],
    queryFn: async () =>
      (await api.get('/b2b/compare', { params: { pincode: storePincode, q: prodSearch || 'Atta', qty: 25 } })).data.data,
  });
  const ordersQ = useQuery({
    queryKey: ['b2b-my-orders', user?.id],
    queryFn: async () => (await api.get('/orders/my?orderType=b2b')).data.data,
    enabled: Boolean(user),
  });
  const rfqsQ = useQuery({
    queryKey: ['my-rfqs', user?.id],
    queryFn: async () => (await api.get('/b2b/rfqs')).data.data,
    enabled: Boolean(user),
  });
  const posQ = useQuery({
    queryKey: ['my-pos', user?.id],
    queryFn: async () => (await api.get('/b2b/purchase-orders')).data.data,
    enabled: Boolean(user),
  });
  const supCreditQ = useQuery({
    queryKey: ['my-supplier-credit', user?.id],
    queryFn: async () => (await api.get('/b2b/supplier-credit/my')).data.data,
    enabled: Boolean(user),
  });
  const wholesalersQ = useQuery({
    queryKey: ['b2b-wholesalers'],
    queryFn: async () => (await api.get('/b2b/wholesalers')).data.data,
  });
  const returnsQ = useQuery({
    queryKey: ['b2b-returns', user?.id],
    queryFn: async () => (await api.get('/b2b/returns')).data.data,
    enabled: Boolean(user),
  });
  const lenderQ = useQuery({
    queryKey: ['my-lender-apps', user?.id],
    queryFn: async () => (await api.get('/lender-applications/my')).data.data,
    enabled: Boolean(user),
  });
  const notifsQ = useQuery({
    queryKey: ['b2b-notifications', user?.id],
    queryFn: async () => (await api.get('/notifications')).data.data,
    enabled: Boolean(user),
  });
  const invoiceQ = useQuery({
    queryKey: ['b2b-invoice', invoiceOrderId],
    enabled: Boolean(user) && Boolean(invoiceOrderId),
    queryFn: async () => (await api.get(`/b2b/orders/${invoiceOrderId}/invoice`)).data.data,
  });

  const profile = profileQ.data?.profile;
  const metrics = profileQ.data?.metrics;

  // Enforce verification gate even if someone navigates directly to /b2b/dashboard
  useEffect(() => {
    if (profile && profile.verificationStatus !== 'approved') {
      sessionStorage.setItem('rashanhub_b2b_pending', JSON.stringify(profile));
      navigate('/b2b/pending-approval', { replace: true });
    }
  }, [profile, navigate]);

  const orders = Array.isArray(ordersQ.data) ? ordersQ.data : (ordersQ.data?.items || []);
  const rfqs = Array.isArray(rfqsQ.data) ? rfqsQ.data : (rfqsQ.data?.items || []);
  const pos = Array.isArray(posQ.data) ? posQ.data : (posQ.data?.items || []);
  const supAccounts = Array.isArray(supCreditQ.data?.accounts) ? supCreditQ.data.accounts : [];
  const wholesalers = Array.isArray(wholesalersQ.data) ? wholesalersQ.data : (wholesalersQ.data?.items || []);
  const returns = Array.isArray(returnsQ.data) ? returnsQ.data : (returnsQ.data?.items || []);
  const lenderApps = Array.isArray(lenderQ.data) ? lenderQ.data : (lenderQ.data?.applications || []);
  const b2bLoans = lenderApps.filter((l: { lendingType: string }) => l.lendingType === 'b2b_business');
  const notifications = Array.isArray(notifsQ.data) ? notifsQ.data : (notifsQ.data?.items || []);
  const compareRows = Array.isArray(compareQ.data) ? compareQ.data : (compareQ.data?.items || []);

  const supplierGroups = cartQ.data?.supplierGroups || [];
  const cartSummary = cartQ.data?.summary || {
    itemCount: 0,
    supplierCount: 0,
    subtotalPaise: 0,
    gstPaise: 0,
    deliveryFeePaise: 0,
    grandTotalPaise: 0,
    totalSavingsVsMrpPaise: 0,
    hasBlockingIssues: false,
  };

  const showOk = (text: string) => {
    setErrMsg('');
    setMsg(text);
  };
  const showErr = (error: unknown) => {
    setMsg('');
    setErrMsg(typeof error === 'string' ? error : getApiError(error));
  };

  const handleApplyB2BCoupon = async (codeOverride?: string) => {
    const code = (codeOverride ?? couponDraft).trim().toUpperCase();
    if (!code) return;
    try {
      await api.post('/b2b/cart/coupon', { couponCode: code, pincode: effectiveCheckoutPincode });
      setCouponDraft('');
      await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
      showOk(isHindi ? `थोक कूपन ${code} लागू किया गया` : `Wholesale coupon ${code} applied`);
    } catch (e) {
      showErr(e);
    }
  };

  const handleRemoveB2BCoupon = async () => {
    try {
      await api.delete('/b2b/cart/coupon', { params: { pincode: effectiveCheckoutPincode } });
      await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
      showOk(isHindi ? 'थोक कूपन हटाया गया' : 'Wholesale coupon removed');
    } catch (e) {
      showErr(e);
    }
  };

  const tabs = [
    { id: 'overview', label: t('businessBuyer:tabs.overview'), icon: <LayoutDashboard className="w-4 h-4" /> },
    { id: 'marketplace', label: t('businessBuyer:tabs.marketplace'), icon: <Store className="w-4 h-4" /> },
    { id: 'compare', label: t('businessBuyer:tabs.compare'), icon: <Scale className="w-4 h-4" /> },
    { id: 'cart', label: `${t('businessBuyer:tabs.cart')} (${cartSummary.itemCount})`, icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'orders', label: t('businessBuyer:tabs.orders'), icon: <Truck className="w-4 h-4" /> },
    { id: 'pos', label: t('businessBuyer:tabs.purchaseOrders'), icon: <FileText className="w-4 h-4" /> },
    { id: 'rfqs', label: t('businessBuyer:tabs.rfqs'), icon: <Package className="w-4 h-4" /> },
    { id: 'invoices', label: t('businessBuyer:tabs.invoices'), icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'payments', label: t('businessBuyer:tabs.payments'), icon: <CreditCard className="w-4 h-4" /> },
    { id: 'supplier_credit', label: t('businessBuyer:tabs.credit'), icon: <CreditCard className="w-4 h-4" /> },
    { id: 'returns', label: t('businessBuyer:tabs.returns'), icon: <RotateCcw className="w-4 h-4" /> },
    { id: 'lender', label: t('businessBuyer:tabs.lender'), icon: <Landmark className="w-4 h-4" /> },
    { id: 'kyc', label: t('businessBuyer:tabs.profile'), icon: <Building2 className="w-4 h-4" /> },
    { id: 'support', label: isHindi ? 'सहायता और विवाद' : 'Support & Disputes', icon: <HelpCircle className="w-4 h-4" /> },
    { id: 'notifications', label: t('businessBuyer:tabs.notifications'), icon: <Bell className="w-4 h-4" /> },
  ];

  const handleCheckoutSplit = async () => {
    try {
      const res = await api.post('/b2b/cart/checkout', {
        addressId: activeAddressObj?._id,
        paymentMode: checkoutMode,
        fulfillmentType: 'wholesaler_delivery',
        notes: checkoutNotes || undefined,
      });
      const data = res.data.data;
      showOk(
        `${data.supplierCount} independent B2B order(s) placed! ${data.orders.map((o: { orderNumber: string }) => o.orderNumber).join(', ')}`
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['b2b-cart'] }),
        qc.invalidateQueries({ queryKey: ['b2b-my-orders'] }),
        qc.invalidateQueries({ queryKey: ['b2b-buyer-profile'] }),
        qc.invalidateQueries({ queryKey: ['my-supplier-credit'] }),
      ]);
      setActiveTab('orders');
    } catch (e) {
      showErr(e);
    }
  };

  return (
    <DashboardShell
      title={profile?.businessName || t('businessBuyer:title')}
      subtitle={`${profile?.businessBuyerCode || t('common:roles.business_buyer')} • ${profile?.businessType || 'B2B'} • ${isHindi ? 'पिनकोड' : 'Pincode'} ${profile?.pincode || '462001'}`}
      roleBadge={t('common:roles.business_buyer').toUpperCase()}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="mb-4 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-900">{msg}</div>}
      {errMsg && <div className="mb-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errMsg}</div>}
      {!profileQ.isLoading && (!isBusinessBuyerAccount || profileQ.isError) && !profile && (
        <div className="mb-4 p-4 rounded-2xl bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div>
            <p className="font-extrabold text-amber-950">
              {isHindi
                ? 'इस खाते के लिए Business Buyer प्रोफ़ाइल सक्रिय नहीं है'
                : 'No Business Buyer KYC profile is linked to this account yet'}
            </p>
            <p className="text-amber-800 mt-0.5">
              {isHindi
                ? 'थोक मूल्य, GST इनवॉइस और B2B चेकआउट का उपयोग करने के लिए अपने व्यवसाय का पंजीकरण करें या Business Buyer खाते से लॉग इन करें।'
                : 'Register your business or sign in with an approved Business Buyer account to unlock wholesale checkout, GST invoices, and supplier credit.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/b2b/register"
              className="px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold transition"
            >
              {isHindi ? 'व्यवसाय पंजीकृत करें' : 'Register Business'}
            </Link>
            <Link
              to="/b2b/login"
              className="px-3.5 py-2 rounded-xl bg-white border border-amber-300 hover:bg-amber-100 text-amber-950 font-bold transition"
            >
              {isHindi ? 'B2B लॉगिन' : 'B2B Login'}
            </Link>
          </div>
        </div>
      )}

      {/* 1. OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            <StatCard label={t('businessBuyer:kpis.totalSpend')} value={formatINR(metrics?.totalPurchasesPaise || 0)} tone="blue" />
            <StatCard label={t('common:status.pending')} value={metrics?.pendingOrders ?? 0} tone="amber" />
            <StatCard label={t('common:status.completed')} value={metrics?.completedOrders ?? 0} />
            <StatCard label={t('businessBuyer:tabs.payments')} value={formatINR(metrics?.pendingPaymentsPaise || 0)} tone="slate" />
            <StatCard label={t('businessBuyer:kpis.outstandingDue')} value={formatINR(metrics?.outstandingCreditPaise || 0)} tone="amber" />
            <StatCard label={t('businessBuyer:kpis.creditAvailable')} value={formatINR(metrics?.availableCreditPaise || 0)} tone="blue" />
            <StatCard label={t('customer:b2b.verifiedWholesalersTitle')} value={metrics?.savedSuppliersCount ?? 0} />
            <StatCard label={t('businessBuyer:kpis.activeRfqs')} value={metrics?.activeRfqsCount ?? 0} tone="blue" />
          </div>

          <Card className="p-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-black text-base text-slate-900">
                {isHindi ? 'त्वरित थोक खरीद कार्य' : 'Quick Wholesale Procurement Actions'}
              </h3>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'प्रत्येक सप्लायर के स्वतंत्र विभाजन के साथ सत्यापित थोक विक्रेताओं से ऑर्डर करें'
                  : 'Order from multiple verified Bhopal suppliers with automatic per-supplier split'}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => setActiveTab('marketplace')}>{t('businessBuyer:tabs.marketplace')}</Button>
              <Button size="sm" variant="outline" onClick={() => setActiveTab('cart')}>
                {t('businessBuyer:tabs.cart')} ({cartSummary.itemCount})
              </Button>
              <Button size="sm" variant="outline" onClick={() => setActiveTab('rfqs')}>{t('businessBuyer:actions.createRfq')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* 2. WHOLESALE MARKETPLACE & SEARCH */}
      {activeTab === 'marketplace' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2 items-center justify-between">
            <input
              value={prodSearch}
              onChange={(e) => setProdSearch(e.target.value)}
              placeholder="Search wholesale products, brand, SKU..."
              className="flex-1 min-w-[220px] px-3.5 py-2 text-xs rounded-xl border border-slate-200 bg-white"
            />
            <Button size="sm" onClick={() => setActiveTab('cart')}>
              Bulk Cart ({cartSummary.itemCount}) →
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {(productsQ.data?.items || []).map(
              (p: {
                _id: string;
                name: string;
                brand: string;
                unit: string;
                packSize: string;
                images?: string[];
                categoryId?: { name?: string };
                moq?: number;
                availableStock: number;
                wholesaler?: { companyName: string };
                pricing: { unitPricePaise: number; appliedPricingTier: string; slabs: { minQty: number; maxQty?: number; pricePaise: number }[] };
              }) => {
                const moq = p.moq || 1;
                const q = prodQtys[p._id] || moq;
                const imgSrc = p.images?.[0] || getProductArt(p.name, p.categoryId?.name);
                return (
                  <Card key={p._id} className="p-4 space-y-2.5">
                    <div className="flex justify-between items-start gap-3">
                      <img
                        src={imgSrc}
                        alt={p.name}
                        loading="lazy"
                        onError={(e) => {
                          (e.currentTarget as HTMLImageElement).src = getProductFallbackSvg(p.name, p.categoryId?.name);
                        }}
                        className="w-16 h-16 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] font-bold text-blue-700 uppercase">{p.brand}</span>
                          <Badge tone="blue">{p.pricing.appliedPricingTier}</Badge>
                        </div>
                        <h4 className="font-black text-sm text-slate-900 line-clamp-2">{p.name}</h4>
                        <div className="text-[11px] text-slate-500">
                          {p.packSize} • {p.wholesaler?.companyName} • Stock: {p.availableStock}
                        </div>
                      </div>
                    </div>
                    {p.pricing.slabs?.length > 0 && (
                      <div className="text-[11px] bg-slate-50 p-2 rounded-xl space-y-0.5">
                        {p.pricing.slabs.map((s, idx) => (
                          <div key={idx} className="flex justify-between">
                            <span>{s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} {p.unit}</span>
                            <strong>{formatINR(s.pricePaise)}</strong>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-2 border-t">
                      <div>
                        <div className="text-base font-black text-slate-900">{formatINR(p.pricing.unitPricePaise)}</div>
                        <div className="text-[10px] text-slate-500">MOQ {moq} {p.unit}</div>
                      </div>
                      <div className="flex gap-1.5">
                        <input
                          type="number"
                          min={moq}
                          value={q}
                          onChange={(e) => setProdQtys({ ...prodQtys, [p._id]: Math.max(moq, Number(e.target.value) || moq) })}
                          className="w-16 px-2 py-1 text-xs border rounded-lg text-center font-bold"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.post('/b2b/cart/items', { productId: p._id, quantity: q, pincode: storePincode });
                              await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
                              showOk(`Added ${q} × ${p.name} to Bulk Cart`);
                            } catch (e) {
                              showErr(e);
                            }
                          }}
                        >
                          Add
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              }
            )}
          </div>
        </div>
      )}

      {/* 3. COMPARE SUPPLIERS */}
      {activeTab === 'compare' && (
        <Card className="p-4 overflow-x-auto space-y-3">
          <div className="flex justify-between items-center">
            <h3 className="font-black text-base">Compare Suppliers & Contract Pricing</h3>
            <input
              value={prodSearch}
              onChange={(e) => setProdSearch(e.target.value)}
              placeholder="Filter product (e.g. Atta, Oil)..."
              className="px-3 py-1.5 text-xs rounded-xl border"
            />
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Product</th>
                <th>Wholesaler</th>
                <th>Effective Price</th>
                <th>MOQ</th>
                <th>Delivery Fee</th>
                <th>Dispatch</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {compareRows.map((r: { productId: string; productName?: string; name?: string; wholesalerName: string; unitPriceForQtyPaise?: number; effectiveUnitPricePaise?: number; moq: number; deliveryChargePaise: number; dispatchTimeHours: number }) => (
                <tr key={`${r.productId}-${r.wholesalerName}`}>
                  <td className="py-2.5 font-bold">{r.productName || r.name}</td>
                  <td className="text-blue-700 font-semibold">{r.wholesalerName}</td>
                  <td className="font-black text-emerald-700">{formatINR(r.unitPriceForQtyPaise ?? r.effectiveUnitPricePaise ?? 0)}</td>
                  <td>{r.moq}</td>
                  <td>{formatINR(r.deliveryChargePaise)}</td>
                  <td>{r.dispatchTimeHours} hrs</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* 4. BULK CART WITH AUTOMATIC MULTI-SUPPLIER SPLIT */}
      {activeTab === 'cart' && (
        <div className="space-y-4">
          {supplierGroups.length === 0 ? (
            <Card className="p-10 text-center space-y-3">
              <ShoppingCart className="w-10 h-10 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                {isHindi ? 'आपका B2B थोक कार्ट खाली है' : 'Your B2B Bulk Cart is Empty'}
              </p>
              <Button size="sm" variant="outline" onClick={() => setActiveTab('marketplace')}>
                {t('customer:b2b.exploreProductsBtn')}
              </Button>
            </Card>
          ) : (
            <>
              <div className="p-3.5 rounded-2xl bg-blue-50 border border-blue-200 text-xs font-semibold text-blue-900">
                {isHindi ? (
                  <>
                    प्रत्येक सप्लायर के लिए अलग खरीद ऑर्डर: आपके कार्ट में{' '}
                    <strong>{supplierGroups.length} सप्लायर</strong> के आइटम हैं और{' '}
                    <strong>{supplierGroups.length} स्वतंत्र B2B ऑर्डर और GST इनवॉइस</strong> बनेंगे।
                  </>
                ) : (
                  <>
                    One supplier per purchase order: Your cart contains items from{' '}
                    <strong>{supplierGroups.length} supplier(s)</strong> and will generate{' '}
                    <strong>{supplierGroups.length} independent B2B Order(s) & GST Invoice(s)</strong>.
                  </>
                )}
              </div>

              {supplierGroups.map(
                (grp: {
                  wholesaler: { _id: string; companyName: string; dispatchTimeHours: number; freeDeliveryAbovePaise: number };
                  items: {
                    productId: string;
                    name: string;
                    images?: string[];
                    unit: string;
                    moq: number;
                    quantity: number;
                    unitPricePaise: number;
                    appliedPricingTier: string;
                    taxPaise: number;
                    lineTotalWithGstPaise: number;
                    nextSlab?: { minQty: number; pricePaise: number; qtyNeeded: number };
                  }[];
                  discountPaise?: number;
                  subtotalPaise: number;
                  gstPaise: number;
                  deliveryFeePaise: number;
                  totalPaise: number;
                  b2bPromotions?: { appliedPromotions?: { kind: string; code: string; name: string; discountPaise: number }[] };
                }) => (
                  <Card key={grp.wholesaler._id} className="p-5 space-y-3 border-slate-200">
                    <div className="flex flex-wrap justify-between items-center border-b pb-3 gap-2">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-blue-700">Independent Supplier Order</span>
                        <h3 className="font-black text-base text-slate-900">{grp.wholesaler.companyName}</h3>
                      </div>
                      <div className="text-right text-xs">
                        <div>Dispatch SLA: <strong>{grp.wholesaler.dispatchTimeHours} hrs</strong></div>
                        <div>Supplier Order Total: <strong className="text-base text-slate-900">{formatINR(grp.totalPaise)}</strong></div>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {grp.items.map((item) => (
                        <div key={item.productId} className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-xs">
                          <div className="flex items-center gap-3">
                            <img
                              src={item.images?.[0] || getProductArt(item.name)}
                              alt={item.name}
                              className="w-12 h-12 rounded-xl object-cover border border-slate-200 bg-white shrink-0"
                            />
                            <div>
                              <div className="font-bold text-slate-900">{item.name}</div>
                              <div className="text-slate-500">
                                {formatINR(item.unitPricePaise)}/{item.unit} ({item.appliedPricingTier}) • GST {formatINR(item.taxPaise)}
                              </div>
                              {item.nextSlab && (
                                <div className="text-[11px] text-amber-700 font-semibold">
                                  Add {item.nextSlab.qtyNeeded} more {item.unit} for {formatINR(item.nextSlab.pricePaise)}/{item.unit}
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <input
                              type="number"
                              min={item.moq}
                              value={item.quantity}
                              onChange={async (e) => {
                                const q = Math.max(item.moq, Number(e.target.value) || item.moq);
                                try {
                                  await api.patch(`/b2b/cart/items/${item.productId}`, { quantity: q });
                                  await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
                                } catch (err) {
                                  showErr(err);
                                }
                              }}
                              className="w-16 px-2 py-1 rounded-lg border text-center font-bold bg-white"
                            />
                            <strong className="w-24 text-right">{formatINR(item.lineTotalWithGstPaise)}</strong>
                            <button
                              type="button"
                              onClick={async () => {
                                await api.delete(`/b2b/cart/items/${item.productId}`);
                                await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
                              }}
                              className="text-rose-600 p-1 hover:bg-rose-50 rounded-lg"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="flex flex-wrap justify-between items-center gap-3 text-xs pt-2 text-slate-600">
                      <div className="flex flex-wrap gap-1.5">
                        {(grp.b2bPromotions?.appliedPromotions || []).map((ap, i) => (
                          <span key={i} className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                            {ap.code}: -{formatINR(ap.discountPaise)}
                          </span>
                        ))}
                      </div>
                      <div className="flex flex-wrap gap-4">
                        <span>Subtotal: <strong>{formatINR(grp.subtotalPaise)}</strong></span>
                        {(grp.discountPaise || 0) > 0 && (
                          <span className="text-emerald-700">B2B Discount: <strong>-{formatINR(grp.discountPaise || 0)}</strong></span>
                        )}
                        <span>GST: <strong>{formatINR(grp.gstPaise)}</strong></span>
                        <span>Delivery: <strong>{formatINR(grp.deliveryFeePaise)}</strong></span>
                        <span className="text-slate-900">Supplier Total: <strong>{formatINR(grp.totalPaise)}</strong></span>
                      </div>
                    </div>
                  </Card>
                )
              )}

              <Card className="p-4 space-y-3 border-blue-200/80 bg-blue-50/40 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-extrabold text-slate-900">
                    {isHindi ? 'थोक कूपन और B2B प्रमोशन' : 'Wholesale Coupon & B2B Offers'}
                  </div>
                  {cartQ.data?.appliedCouponCode && (
                    <div className="flex items-center gap-2">
                      <Badge tone="green">{cartQ.data.appliedCouponCode}</Badge>
                      <button type="button" onClick={handleRemoveB2BCoupon} className="text-rose-700 font-bold underline">
                        {isHindi ? 'हटाएँ' : 'Remove'}
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    value={couponDraft}
                    onChange={(e) => setCouponDraft(e.target.value.toUpperCase())}
                    placeholder={isHindi ? 'थोक कूपन कोड दर्ज करें (जैसे B2BSAVE10)' : 'Enter wholesale coupon code'}
                    className="flex-1 min-w-[200px] px-3 py-1.5 rounded-xl border bg-white uppercase font-mono font-bold"
                  />
                  <Button size="sm" variant="outline" onClick={() => void handleApplyB2BCoupon()}>
                    {isHindi ? 'कूपन लागू करें' : 'Apply Coupon'}
                  </Button>
                </div>
                {(b2bPromosQ.data?.coupons || []).length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {(b2bPromosQ.data.coupons as { _id: string; code: string; name: string }[]).slice(0, 4).map((cp) => (
                      <button
                        key={cp._id}
                        type="button"
                        onClick={() => void handleApplyB2BCoupon(cp.code)}
                        className="px-2.5 py-1 rounded-full bg-white border border-blue-200 hover:border-blue-500 text-blue-800 font-bold"
                      >
                        + {cp.code} ({cp.name})
                      </button>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5 space-y-4">
                {savedAddresses.length > 0 && (
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div>
                      <span className="font-bold text-slate-700">Delivering to Pincode: </span>
                      <span className="font-mono font-extrabold text-blue-700">{effectiveCheckoutPincode}</span>
                    </div>
                    <select
                      value={activeAddressObj?._id || ''}
                      onChange={(e) => setSelectedAddressId(e.target.value)}
                      className="px-3 py-1.5 rounded-xl border border-slate-200 bg-white font-semibold"
                    >
                      {savedAddresses.map((a: { _id: string; label: string; line1: string; pincode: string }) => (
                        <option key={a._id} value={a._id}>
                          {a.label} — {a.line1} ({a.pincode})
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                <div className="flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <div className="text-xs text-slate-500">Grand Payable Across {supplierGroups.length} Order(s)</div>
                    <div className="text-2xl font-black text-slate-900">{formatINR(cartSummary.grandTotalPaise)}</div>
                    {(cartSummary.discountPaise || 0) > 0 && (
                      <div className="text-xs text-blue-700 font-bold">
                        {isHindi ? 'B2B प्रमोशनल छूट:' : 'B2B Promotional Savings:'} -{formatINR(cartSummary.discountPaise || 0)}
                      </div>
                    )}
                    <div className="text-xs text-emerald-700 font-bold">
                      Total Bulk Savings vs MRP: {formatINR(cartSummary.totalSavingsVsMrpPaise)}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <select
                      value={checkoutMode}
                      onChange={(e) => setCheckoutMode(e.target.value as 'upi' | 'bank_transfer' | 'supplier_credit')}
                      className="px-3 py-2 rounded-xl border bg-white font-semibold"
                    >
                      <option value="upi">{t('common:paymentModes.upi')}</option>
                      <option value="bank_transfer">{t('common:paymentModes.bank_transfer')}</option>
                      <option value="supplier_credit">{t('common:paymentModes.supplier_credit')}</option>
                    </select>
                    <input
                      value={checkoutNotes}
                      onChange={(e) => setCheckoutNotes(e.target.value)}
                      placeholder={isHindi ? 'डिलीवरी नोट (वैकल्पिक)' : 'Delivery note (optional)'}
                      className="px-3 py-2 rounded-xl border"
                    />
                    <Button disabled={cartSummary.hasBlockingIssues} onClick={handleCheckoutSplit}>
                      {isHindi
                        ? `${supplierGroups.length} स्वतंत्र ऑर्डर दर्ज करें`
                        : `Place ${supplierGroups.length} Independent Order(s)`}
                    </Button>
                  </div>
                </div>
              </Card>
            </>
          )}
        </div>
      )}

      {/* 5. B2B ORDERS WITH TIMELINE, INVOICES, MODIFICATIONS, CANCEL, REORDER */}
      {activeTab === 'orders' && (
        <div className="space-y-3">
          {orders.map(
            (o: {
              _id: string;
              orderNumber: string;
              invoiceNumber?: string;
              status: string;
              totalPaise: number;
              paymentMode: string;
              createdAt: string;
              statusHistory?: { status: string; timestamp: string; note?: string }[];
              pendingModification?: { reason: string; buyerApproved?: boolean; proposedItems?: { quantity: number; unitPricePaise: number }[] };
            }) => (
              <Card key={o._id} className="p-4 space-y-3">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <div className="font-black text-sm">{o.orderNumber}</div>
                    <div className="text-xs text-slate-500">
                      {formatDateIST(o.createdAt)} • {o.paymentMode.toUpperCase()} {o.invoiceNumber ? `• ${o.invoiceNumber}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-base">{formatINR(o.totalPaise)}</span>
                    <StatusPill status={o.status} />
                  </div>
                </div>

                {o.statusHistory && o.statusHistory.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-[11px]">
                    {o.statusHistory.map((h, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 font-semibold">
                        {h.status} ({formatDateIST(h.timestamp)})
                      </span>
                    ))}
                  </div>
                )}

                {o.pendingModification && !o.pendingModification.buyerApproved && (
                  <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                    <span className="font-semibold text-amber-900">
                      <AlertTriangle className="w-3.5 h-3.5 inline mr-1" />
                      {isHindi ? 'थोक विक्रेता ने संशोधन का प्रस्ताव दिया:' : 'Wholesaler proposed modification:'} {o.pendingModification.reason}
                    </span>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.post(`/b2b/orders/${o._id}/approve-modification`, { approve: true });
                          await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                          showOk(isHindi ? 'संशोधन स्वीकृत' : 'Modification approved');
                        }}
                      >
                        {t('common:actions.approve')}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.post(`/b2b/orders/${o._id}/approve-modification`, { approve: false });
                          await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                          showOk(isHindi ? 'संशोधन अस्वीकृत' : 'Modification rejected');
                        }}
                      >
                        {t('common:actions.reject')}
                      </Button>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-2 pt-2 border-t">
                  <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>
                    <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'GST चालान' : 'GST Invoice'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await api.post(`/b2b/orders/${o._id}/reorder`);
                        await qc.invalidateQueries({ queryKey: ['b2b-cart'] });
                        showOk(isHindi ? `${o.orderNumber} के आइटम थोक कार्ट में जोड़े गए` : `Items from ${o.orderNumber} added to Bulk Cart`);
                        setActiveTab('cart');
                      } catch (e) {
                        showErr(e);
                      }
                    }}
                  >
                    {isHindi ? 'पुनः ऑर्डर करें' : 'Reorder'}
                  </Button>
                  {['dispatched', 'in_transit'].includes(o.status) && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await api.post(`/b2b/orders/${o._id}/goods-receipt`, { notes: 'Stock verified on receipt' });
                        await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                        showOk('Goods receipt confirmed');
                      }}
                    >
                      Confirm Receipt
                    </Button>
                  )}
                  {!['dispatched', 'in_transit', 'delivered', 'cancelled', 'rejected'].includes(o.status) && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        try {
                          await api.post(`/b2b/orders/${o._id}/cancel`, { reason: 'Cancelled by buyer before dispatch' });
                          await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                          showOk(`${o.orderNumber} cancelled & stock released`);
                        } catch (e) {
                          showErr(e);
                        }
                      }}
                    >
                      Cancel Order
                    </Button>
                  )}
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {/* 6. PURCHASE ORDERS + CONVERT TO ORDER */}
      {activeTab === 'pos' && (
        <div className="space-y-3">
          {pos.map((p: { _id: string; poNumber: string; totalPaise: number; status: string; wholesalerId?: { companyName: string }; items: { productName: string; quantity: number }[] }) => (
            <Card key={p._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
              <div>
                <h4 className="font-extrabold text-sm">{p.poNumber} • {p.wholesalerId?.companyName}</h4>
                <p className="text-xs text-slate-500">
                  {p.items?.map((i) => `${i.productName} × ${i.quantity}`).join(', ')}
                </p>
              </div>
              <div className="flex items-center gap-2.5">
                <span className="font-black text-base">{formatINR(p.totalPaise)}</span>
                <StatusPill status={p.status} />
                {p.status !== 'converted_to_order' && p.status !== 'cancelled' && (
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.patch(`/b2b/purchase-orders/${p._id}/convert`, { paymentMode: 'upi' });
                        await Promise.all([
                          qc.invalidateQueries({ queryKey: ['my-pos'] }),
                          qc.invalidateQueries({ queryKey: ['b2b-my-orders'] }),
                        ]);
                        showOk(isHindi ? `${p.poNumber} पुष्ट B2B ऑर्डर में परिवर्तित हो गया` : `${p.poNumber} converted into confirmed B2B Order`);
                        setActiveTab('orders');
                      } catch (e) {
                        showErr(e);
                      }
                    }}
                  >
                    {isHindi ? 'ऑर्डर में बदलें' : 'Convert to Order'}
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* 7. RFQs & QUOTATIONS */}
      {activeTab === 'rfqs' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">{isHindi ? 'कोटेशन के लिए अनुरोध (RFQ) बनाएं' : 'Create Request for Quotation (RFQ)'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/b2b/rfqs', {
                    productName: rfqForm.productName,
                    requiredQuantity: Number(rfqForm.requiredQuantity),
                    unit: rfqForm.unit,
                    requiredDeliveryDate: rfqForm.requiredDeliveryDate,
                    deliveryPincode: rfqForm.deliveryPincode,
                    deliveryLocation: rfqForm.deliveryLocation,
                    expectedPricePaise: toPaiseInput(Number(rfqForm.expectedPriceRupees)),
                  });
                  showOk(isHindi ? 'सत्यापित भोपाल थोक विक्रेताओं को RFQ प्रकाशित किया गया' : 'RFQ published to verified Bhopal wholesalers');
                  await qc.invalidateQueries({ queryKey: ['my-rfqs'] });
                } catch (err) {
                  showErr(err);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm"
            >
              <input placeholder={isHindi ? 'उत्पाद (जैसे MP शरबती आटा 50kg)' : 'Product (e.g. MP Sharbati Atta 50kg)'} value={rfqForm.productName} onChange={(e) => setRfqForm({ ...rfqForm, productName: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl" required />
              <input type="number" placeholder={isHindi ? 'मात्रा' : 'Qty'} value={rfqForm.requiredQuantity} onChange={(e) => setRfqForm({ ...rfqForm, requiredQuantity: e.target.value })} className="px-3 py-2 border rounded-xl" required />
              <input type="number" placeholder={isHindi ? 'लक्ष्य ₹/इकाई' : 'Target ₹/unit'} value={rfqForm.expectedPriceRupees} onChange={(e) => setRfqForm({ ...rfqForm, expectedPriceRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <Button type="submit" className="sm:col-span-4 sm:w-fit">{t('businessBuyer:rfq.submit')}</Button>
            </form>
          </Card>
          {rfqs.map((r: { _id: string; rfqNumber: string; productName: string; requiredQuantity: number; unit: string; status: string; quotations?: { _id: string; offeredPricePerUnitPaise: number; status: string; wholesalerId?: { companyName: string } }[] }) => (
            <Card key={r._id} className="p-4 space-y-2.5">
              <div className="flex justify-between items-center">
                <div><strong>{r.rfqNumber}</strong> — {r.productName} ({r.requiredQuantity} {r.unit})</div>
                <StatusPill status={r.status} />
              </div>
              {r.quotations?.map((q) => (
                <div key={q._id} className="p-3 bg-surface rounded-xl border border-slate-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <div>
                    <strong>{q.wholesalerId?.companyName || (isHindi ? 'थोक विक्रेता' : 'Wholesaler')}</strong> {isHindi ? 'द्वारा उद्धृत' : 'quoted'}{' '}
                    <span className="font-extrabold text-blue-700">{formatINR(q.offeredPricePerUnitPaise)}/{r.unit}</span>
                  </div>
                  {q.status === 'pending' ? (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={async () => { await api.post(`/b2b/quotations/${q._id}/respond`, { action: 'accept' }); await qc.invalidateQueries({ queryKey: ['my-rfqs'] }); await qc.invalidateQueries({ queryKey: ['my-pos'] }); showOk(isHindi ? 'कोटेशन स्वीकृत व PO तैयार' : 'Quotation accepted & PO generated'); }}>
                        {isHindi ? 'कोटेशन स्वीकारें → PO' : 'Accept Quote → PO'}
                      </Button>
                      <Button size="sm" variant="outline" onClick={async () => { await api.post(`/b2b/quotations/${q._id}/respond`, { action: 'reject' }); await qc.invalidateQueries({ queryKey: ['my-rfqs'] }); }}>
                        {t('common:actions.reject')}
                      </Button>
                    </div>
                  ) : <StatusPill status={q.status} />}
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {/* 8 & 9. INVOICES & PAYMENTS */}
      {(activeTab === 'invoices' || activeTab === 'payments') && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{t('businessBuyer:labels.gstInvoice')} / {t('common:nav.orders')}</th>
                <th>{isHindi ? 'तिथि' : 'Date'}</th>
                <th>{isHindi ? 'माध्यम' : 'Mode'}</th>
                <th>{isHindi ? 'भुगतान स्थिति' : 'Payment Status'}</th>
                <th>{isHindi ? 'राशि' : 'Amount'}</th>
                <th>{t('businessBuyer:tabs.invoices')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {orders.map((o: { _id: string; orderNumber: string; invoiceNumber?: string; createdAt: string; paymentMode: string; paymentStatus: string; totalPaise: number }) => (
                <tr key={o._id}>
                  <td className="py-2.5 font-bold">{o.invoiceNumber || `INV-${o.orderNumber}`} <span className="text-slate-400 font-normal">({o.orderNumber})</span></td>
                  <td>{formatDateIST(o.createdAt)}</td>
                  <td className="uppercase">{translatePaymentMode(o.paymentMode, t)}</td>
                  <td><StatusPill status={o.paymentStatus} /></td>
                  <td className="font-black">{formatINR(o.totalPaise)}</td>
                  <td>
                    <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>{t('businessBuyer:actions.downloadInvoice')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* 10. SUPPLIER CREDIT */}
      {activeTab === 'supplier_credit' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">
              {isHindi ? 'थोक विक्रेता सप्लायर क्रेडिट आवेदन' : 'Apply for Wholesaler Supplier Credit'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/b2b/supplier-credit/apply', {
                    wholesalerId: supApplyForm.wholesalerId || wholesalers[0]?._id,
                    requestedLimitPaise: toPaiseInput(Number(supApplyForm.requestedLimitRupees)),
                    durationDays: Number(supApplyForm.durationDays || 30),
                    requestedPeriodDays: Number(supApplyForm.durationDays || 30),
                    expectedMonthlyPurchasePaise: toPaiseInput(Number(supApplyForm.expectedMonthlyPurchaseRupees || 0)),
                    reason: supApplyForm.reason || 'Working capital replenishment',
                    remarks: supApplyForm.remarks || undefined,
                  });
                  showOk(isHindi ? 'सप्लायर क्रेडिट आवेदन सबमिट किया गया!' : 'Supplier credit application submitted!');
                  await qc.invalidateQueries({ queryKey: ['my-supplier-credit'] });
                } catch (err) {
                  showErr(err);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <select value={supApplyForm.wholesalerId} onChange={(e) => setSupApplyForm({ ...supApplyForm, wholesalerId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                {wholesalers.map((w: { _id: string; companyName: string }) => <option key={w._id} value={w._id}>{w.companyName}</option>)}
              </select>
              <input type="number" placeholder="Requested Limit (₹)" value={supApplyForm.requestedLimitRupees} onChange={(e) => setSupApplyForm({ ...supApplyForm, requestedLimitRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="number" placeholder="Tenure (Days)" value={supApplyForm.durationDays} onChange={(e) => setSupApplyForm({ ...supApplyForm, durationDays: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input type="number" placeholder="Expected Monthly Purchase (₹)" value={supApplyForm.expectedMonthlyPurchaseRupees} onChange={(e) => setSupApplyForm({ ...supApplyForm, expectedMonthlyPurchaseRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="Reason for Credit" value={supApplyForm.reason} onChange={(e) => setSupApplyForm({ ...supApplyForm, reason: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="flex gap-2">
                <input placeholder="Remarks (Optional)" value={supApplyForm.remarks} onChange={(e) => setSupApplyForm({ ...supApplyForm, remarks: e.target.value })} className="flex-1 px-3 py-2 border rounded-xl" />
                <Button type="submit">{isHindi ? 'आवेदन भेजें' : 'Apply Credit'}</Button>
              </div>
            </form>
          </Card>
          {supAccounts.map((a: { _id: string; wholesalerId?: { companyName: string }; creditLimitPaise: number; outstandingPaise: number; status: string; nextDueDate?: string }) => (
            <Card key={a._id} className="p-4 space-y-3">
              <div className="flex justify-between items-center">
                <div>
                  <h4 className="font-extrabold">{a.wholesalerId?.companyName}</h4>
                  <p className="text-xs text-slate-500">Due: {formatDateIST(a.nextDueDate)}</p>
                </div>
                <StatusPill status={a.status} />
              </div>
              <div className="grid grid-cols-3 gap-2 text-xs bg-surface p-2.5 rounded-xl">
                <div>Limit: <strong>{formatINR(a.creditLimitPaise)}</strong></div>
                <div>Outstanding: <strong className="text-rose-600">{formatINR(a.outstandingPaise)}</strong></div>
                <div>Remaining: <strong className="text-blue-700">{formatINR(a.creditLimitPaise - a.outstandingPaise)}</strong></div>
              </div>
              {a.outstandingPaise > 0 && (
                <div className="flex flex-wrap gap-2">
                  <input type="number" placeholder="Repay (₹)" value={repayInput[a._id] || ''} onChange={(e) => setRepayInput({ ...repayInput, [a._id]: e.target.value })} className="px-3 py-1.5 border rounded-xl text-xs" />
                  <input placeholder="UTR / Ref No" value={repayRefInput[a._id] || ''} onChange={(e) => setRepayRefInput({ ...repayRefInput, [a._id]: e.target.value })} className="px-3 py-1.5 border rounded-xl text-xs" />
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post(`/b2b/supplier-credit/${a._id}/repay`, { amountPaise: toPaiseInput(Number(repayInput[a._id])), paymentReference: repayRefInput[a._id] || undefined });
                      await qc.invalidateQueries({ queryKey: ['my-supplier-credit'] });
                      showOk(isHindi ? 'आपूर्तिकर्ता क्रेडिट पुनर्भुगतान दर्ज किया गया' : 'Supplier credit repayment recorded');
                    }}
                  >
                    {isHindi ? 'आपूर्तिकर्ता क्रेडिट चुकाएं' : 'Repay Supplier Credit'}
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      try {
                        await api.post(`/b2b/supplier-credit/${a._id}/repayments/submit`, {
                          amountPaidPaise: toPaiseInput(Number(repayInput[a._id])),
                          paymentMethod: 'upi',
                          paymentReference: repayRefInput[a._id] || `UTR-${Date.now()}`,
                        });
                        await qc.invalidateQueries({ queryKey: ['my-supplier-credit'] });
                        showOk(isHindi ? 'भुगतान प्रमाण सत्यापन के लिए भेजा गया' : 'Repayment proof submitted for wholesaler verification');
                      } catch (err) {
                        showErr(err);
                      }
                    }}
                  >
                    {isHindi ? 'सत्यापन हेतु प्रमाण भेजें' : 'Submit Proof for Verification'}
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {/* 11. RETURNS & COMPLAINTS */}
      {activeTab === 'returns' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3">
            <h3 className="font-black text-base">{isHindi ? 'B2B रिटर्न / कम-आपूर्ति दावा सबमिट करें' : 'Submit B2B Return / Short-Supply Claim'}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <select value={returnOrderId || orders[0]?._id || ''} onChange={(e) => setReturnOrderId(e.target.value)} className="px-3 py-2 border rounded-xl bg-white">
                {orders.map((o: { _id: string; orderNumber: string }) => (
                  <option key={o._id} value={o._id}>{o.orderNumber}</option>
                ))}
              </select>
              <select value={returnType} onChange={(e) => setReturnType(e.target.value as typeof returnType)} className="px-3 py-2 border rounded-xl bg-white">
                <option value="damaged">{isHindi ? 'क्षतिग्रस्त माल' : 'Damaged Goods'}</option>
                <option value="short_supply">{isHindi ? 'कम आपूर्ति' : 'Short Supply'}</option>
                <option value="quality_issue">{isHindi ? 'गुणवत्ता समस्या' : 'Quality Issue'}</option>
                <option value="wrong_item">{isHindi ? 'गलत आइटम डिलीवर' : 'Wrong Item Delivered'}</option>
              </select>
              <input value={returnNotes} onChange={(e) => setReturnNotes(e.target.value)} placeholder={isHindi ? 'समस्या स्पष्ट रूप से लिखें...' : 'Describe issue clearly...'} className="px-3 py-2 border rounded-xl" />
            </div>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.post('/b2b/returns', { orderId: returnOrderId || orders[0]?._id, type: returnType, notes: returnNotes });
                  setReturnNotes('');
                  await qc.invalidateQueries({ queryKey: ['b2b-returns'] });
                  showOk(isHindi ? 'रिटर्न / कम-आपूर्ति दावा दर्ज किया गया' : 'Return / short-supply claim registered');
                } catch (e) {
                  showErr(e);
                }
              }}
            >
              {isHindi ? 'दावा सबमिट करें' : 'Submit Claim'}
            </Button>
          </Card>
          {returns.map((r: { _id: string; returnNumber: string; orderNumber: string; type: string; notes: string; status: string }) => (
            <Card key={r._id} className="p-4 flex justify-between items-center text-xs">
              <div>
                <strong>{r.returnNumber}</strong> ({r.orderNumber}) • <span className="uppercase font-semibold">{r.type}</span>
                <p className="text-slate-600">{r.notes}</p>
              </div>
              <StatusPill status={r.status} />
            </Card>
          ))}
        </div>
      )}

      {/* 12. BUSINESS FINANCE (MOCK LENDER ADAPTER - TEST DATA PRESERVED) */}
      {activeTab === 'lender' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            {isHindi ? 'सैंडबॉक्स मोड: B2B व्यापार वित्तपोषण सैंडबॉक्स में पार्टनर ऋणदाता एडाप्टर का उपयोग करता है।' : 'SANDBOX MODE: B2B Business Financing uses the Partner Lender Adapter in sandbox mode.'}
          </div>
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">{isHindi ? 'व्यापार वित्तपोषण के लिए आवेदन करें' : 'Apply for Business Financing'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.post('/lender-applications', {
                  lendingType: 'b2b_business',
                  requestedAmountPaise: toPaiseInput(Number(loanForm.requestedRupees)),
                  tenureDays: Number(loanForm.tenureDays),
                  consentAccepted: loanForm.consent,
                  kycConfirmed: loanForm.kyc,
                });
                showOk(isHindi ? 'B2B पार्टनर ऋणदाता आवेदन सैंडबॉक्स में मूल्यांकित।' : 'B2B Partner Lender Application evaluated in sandbox.');
                await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
              }}
              className="space-y-3 text-sm"
            >
              <input type="number" value={loanForm.requestedRupees} onChange={(e) => setLoanForm({ ...loanForm, requestedRupees: e.target.value })} className="px-3 py-2 border rounded-xl w-full" placeholder={isHindi ? 'अपेक्षित ऋण राशि (₹)' : 'Requested Loan Amount (₹)'} />
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={loanForm.consent} onChange={(e) => setLoanForm({ ...loanForm, consent: e.target.checked })} required /> {isHindi ? 'उधारकर्ता सहमति (RBI निर्देश)' : 'Borrower Consent (RBI Directions)'}</label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={loanForm.kyc} onChange={(e) => setLoanForm({ ...loanForm, kyc: e.target.checked })} required /> {isHindi ? 'व्यापार KYC पुष्टि' : 'Business KYC Confirmation'}</label>
              <Button type="submit">{isHindi ? 'B2B पात्रता जांचें' : 'Check B2B Eligibility'}</Button>
            </form>
          </Card>
          {b2bLoans.map((l: { _id: string; applicationNumber: string; status: string; approvedLimitPaise: number }) => (
            <Card key={l._id} className="p-4 flex justify-between items-center text-sm">
              <div><strong>{l.applicationNumber}</strong> <Badge tone="amber">{isHindi ? 'सैंडबॉक्स' : 'SANDBOX'}</Badge> • {formatINR(l.approvedLimitPaise)}</div>
              <StatusPill status={l.status} />
            </Card>
          ))}
        </div>
      )}

      {/* 13 & 14. PROFILE & KYC DOCUMENTS */}
      {(activeTab === 'profile' || activeTab === 'kyc') && !profile && (
        <Card className="p-6 text-center space-y-3 text-xs">
          <p className="font-bold text-slate-700">
            {isHindi ? 'कोई Business Buyer KYC प्रोफ़ाइल नहीं मिली।' : 'No Business Buyer KYC profile found for this account.'}
          </p>
          <div className="flex justify-center gap-2">
            <Link to="/b2b/register" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold">
              {isHindi ? 'व्यवसाय पंजीकृत करें' : 'Register Business Buyer'}
            </Link>
          </div>
        </Card>
      )}
      {(activeTab === 'profile' || activeTab === 'kyc') && profile && (
        <Card className="p-6 space-y-4 text-xs">
          <div className="flex justify-between items-center border-b pb-3">
            <div>
              <span className="font-mono font-bold text-blue-700">{profile.businessBuyerCode}</span>
              <h3 className="font-black text-lg text-slate-900">{profile.businessName}</h3>
            </div>
            <StatusPill status={profile.verificationStatus} />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <p><strong>{isHindi ? 'व्यापार प्रकार:' : 'Business Type:'}</strong> {profile.businessType}</p>
            <p><strong>{t('common:labels.mobile')}:</strong> +91 {profile.mobile}</p>
            <p><strong>{t('common:labels.email')}:</strong> {profile.businessEmail || '—'}</p>
            <p><strong>GSTIN:</strong> {profile.gstin || (isHindi ? 'प्रदान नहीं (छूट श्रेणी)' : 'Not provided (Exempt category)')}</p>
            <p className="sm:col-span-2"><strong>{t('common:labels.address')}:</strong> {profile.businessAddress}, {profile.city} ({profile.pincode})</p>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
            {['panCard', 'shopPhoto', 'ownerPhoto', 'businessCertificate'].map((key) => {
              const doc = profile.documents?.[key];
              return (
                <div key={key} className="p-3 rounded-xl border bg-slate-50">
                  <div className="font-bold text-slate-800 mb-1 uppercase text-[10px]">{key}</div>
                  {doc?.previewUrl ? (
                    <a href={doc.previewUrl} target="_blank" rel="noreferrer" className="text-blue-700 font-bold underline">
                      {isHindi ? 'सुरक्षित फ़ाइल देखें' : 'View Secure File'}
                    </a>
                  ) : (
                    <span className="text-slate-400">{isHindi ? 'अपलोड नहीं' : 'Not uploaded'}</span>
                  )}
                </div>
              );
            })}
          </div>
          <AssignedAgreementsPanel onNotify={showOk} />
        </Card>
      )}

      {activeTab === 'support' && (
        <PortalSupportDisputePanel portalRole="business_buyer" onNotify={showOk} />
      )}

      {/* 15. NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <div className="space-y-2.5">
          {notifications.map((n: { _id: string; title: string; message: string; createdAt: string }) => (
            <Card key={n._id} className="p-4 text-xs flex justify-between items-start gap-2">
              <div>
                <div className="font-black text-slate-900">{n.title}</div>
                <p className="text-slate-600 mt-0.5">{n.message}</p>
              </div>
              <span className="text-[10px] text-slate-400 shrink-0">{formatDateIST(n.createdAt)}</span>
            </Card>
          ))}
        </div>
      )}

      {/* GST INVOICE PRINT MODAL */}
      {invoiceOrderId && invoiceQ.data && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-2xl w-full p-6 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <div className="text-xs font-mono font-bold text-blue-700">{invoiceQ.data.invoiceNumber}</div>
                <h3 className="text-lg font-black text-slate-900">{isHindi ? 'B2B थोक कर चालान (Tax Invoice)' : 'B2B Wholesale Tax Invoice'}</h3>
              </div>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => window.print()}>{t('common:actions.print')}</Button>
                <Button size="sm" onClick={() => setInvoiceOrderId(null)}>{t('common:actions.close')}</Button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-4 text-xs">
              <div>
                <p className="font-black text-slate-800">{isHindi ? 'आपूर्तिकर्ता (विक्रेता)' : 'Supplier (Seller)'}</p>
                <p>{invoiceQ.data.wholesaler?.companyName}</p>
                <p>GSTIN: {invoiceQ.data.wholesaler?.gstin || '—'}</p>
                <p>{invoiceQ.data.wholesaler?.address}</p>
              </div>
              <div>
                <p className="font-black text-slate-800">{isHindi ? 'बिज़नेस खरीदार' : 'Business Buyer'}</p>
                <p>{invoiceQ.data.buyer?.businessName} ({invoiceQ.data.buyer?.businessBuyerCode || 'B2B'})</p>
                <p>GSTIN: {invoiceQ.data.buyer?.gstin || (isHindi ? 'अपंजीकृत / छूट' : 'Unregistered / Exempt')}</p>
                <p>{invoiceQ.data.buyer?.address?.line1}, {invoiceQ.data.buyer?.address?.pincode}</p>
              </div>
            </div>
            <table className="w-full text-xs border-t">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'वस्तु' : 'Item'}</th>
                  <th>{isHindi ? 'मात्रा' : 'Qty'}</th>
                  <th>{isHindi ? 'दर' : 'Rate'}</th>
                  <th>GST</th>
                  <th>{t('common:labels.total')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {invoiceQ.data.order?.items?.map((it: { productId: string; name: string; quantity: number; unit: string; unitPricePaise: number; taxPaise: number; lineTotalPaise: number }) => (
                  <tr key={it.productId}>
                    <td className="py-2 font-bold">{it.name}</td>
                    <td>{it.quantity} {it.unit}</td>
                    <td>{formatINR(it.unitPricePaise)}</td>
                    <td>{formatINR(it.taxPaise)}</td>
                    <td className="font-black">{formatINR(it.lineTotalPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="text-right text-sm font-black border-t pt-3">
              Grand Total: {formatINR(invoiceQ.data.order?.totalPaise || 0)}
            </div>
          </div>
        </div>
      )}
    </DashboardShell>
  );
}
