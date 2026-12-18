import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  Boxes,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  FileSpreadsheet,
  Home,
  Landmark,
  Layers,
  MapPin,
  Package,
  Shield,
  Tag,
  Truck,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { ServiceablePincodeInput } from '../../components/ui/ServiceablePincodeInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';
import { useLanguage } from '../../hooks/useLanguage';

export function WholesalerDashboard({ defaultTab = 'overview' }: { defaultTab?: string }) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState(defaultTab);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    setActiveTab(defaultTab);
  }, [defaultTab]);

  const [prodForm, setProdForm] = useState({
    name: '',
    brand: '',
    sku: '',
    packSize: '25 KG Bag',
    mrpRupees: '2000',
    wholesaleRupees: '1750',
    bulkRupees: '1650',
    moq: '5',
    initialStock: '250',
    imageUrl: '',
  });
  const [contractForm, setContractForm] = useState({
    buyerMobile: '',
    productId: '',
    contractRupees: '',
  });
  const [quotePrices, setQuotePrices] = useState<Record<string, string>>({});
  const [stockDelta, setStockDelta] = useState<Record<string, string>>({});
  const [priceDraft, setPriceDraft] = useState<Record<string, { wholesale: string; bulk: string }>>({});
  const [profileForm, setProfileForm] = useState({
    description: '',
    warehouseAddress: '',
    serviceablePincodesText: '',
    dispatchTimeHours: 24,
    minOrderRupees: 2500,
    deliveryAvailable: true,
    supplierCreditEnabled: true,
  });
  const [servicePins, setServicePins] = useState<string[]>([]);
  const [businessPinDraft, setBusinessPinDraft] = useState('');
  const [savingPins, setSavingPins] = useState(false);

  const { data: serviceAreaData } = useQuery({
    queryKey: ['ws-service-pincodes'],
    queryFn: async () => (await api.get('/wholesaler/serviceable-pincodes')).data.data,
  });

  useEffect(() => {
    if (serviceAreaData) {
      setServicePins(serviceAreaData.serviceablePincodes || []);
      setBusinessPinDraft(serviceAreaData.businessPincode || '');
    }
  }, [serviceAreaData]);

  const { data: summary } = useQuery({
    queryKey: ['ws-summary'],
    queryFn: async () => (await api.get('/wholesalers/dashboard/summary')).data.data,
  });
  const { data: profile } = useQuery({
    queryKey: ['ws-profile'],
    queryFn: async () => (await api.get('/wholesalers/profile')).data.data,
  });
  const { data: products = [] } = useQuery({
    queryKey: ['ws-products'],
    queryFn: async () => (await api.get('/b2b/wholesaler/products')).data.data,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['ws-orders'],
    queryFn: async () => (await api.get('/b2b/wholesaler/orders')).data.data,
  });
  const { data: rfqs = [] } = useQuery({
    queryKey: ['ws-rfqs'],
    queryFn: async () => (await api.get('/b2b/rfqs?scope=marketplace')).data.data,
  });
  const { data: pos = [] } = useQuery({
    queryKey: ['ws-pos'],
    queryFn: async () => (await api.get('/b2b/wholesaler/purchase-orders')).data.data,
  });
  const { data: supCredit } = useQuery({
    queryKey: ['ws-supplier-credit'],
    queryFn: async () => (await api.get('/b2b/wholesaler/supplier-credit')).data.data,
  });
  const { data: deliveries = [] } = useQuery({
    queryKey: ['ws-deliveries'],
    queryFn: async () => (await api.get('/wholesalers/deliveries')).data.data,
    enabled: activeTab === 'deliveries',
  });
  const { data: paymentData } = useQuery({
    queryKey: ['ws-payments'],
    queryFn: async () => (await api.get('/wholesalers/payments')).data.data,
    enabled: activeTab === 'payments',
  });
  const { data: settlements = [] } = useQuery({
    queryKey: ['ws-settlements'],
    queryFn: async () => (await api.get('/wholesalers/settlements')).data.data,
    enabled: activeTab === 'settlements',
  });
  const { data: returns = [] } = useQuery({
    queryKey: ['ws-returns'],
    queryFn: async () => (await api.get('/wholesalers/returns')).data.data,
    enabled: activeTab === 'returns',
  });
  const { data: notifications = [] } = useQuery({
    queryKey: ['ws-notifications'],
    queryFn: async () => (await api.get('/wholesalers/notifications')).data.data,
    enabled: activeTab === 'notifications' || activeTab === 'overview',
  });

  useEffect(() => {
    if (profile) {
      setProfileForm({
        description: profile.description || '',
        warehouseAddress: profile.warehouseAddress || profile.address || '',
        serviceablePincodesText: (profile.serviceablePincodes || []).join(', '),
        dispatchTimeHours: profile.dispatchTimeHours || 24,
        minOrderRupees: Math.round((profile.minOrderPaise || 250000) / 100),
        deliveryAvailable: profile.deliveryAvailable ?? true,
        supplierCreditEnabled: profile.supplierCreditEnabled ?? true,
      });
    }
  }, [profile]);

  const supAccounts = supCredit?.accounts || [];
  const kpis = summary?.kpis || {};
  const unreadCount = kpis.unreadNotifications ?? notifications.filter((n: { isRead: boolean }) => !n.isRead).length;

  const tabs: NavTab[] = [
    { id: 'overview', label: t('wholesaler:dashboard.tabs.overview'), icon: <Home className="w-4 h-4" /> },
    { id: 'orders', label: t('wholesaler:dashboard.tabs.orders'), icon: <Package className="w-4 h-4" />, badge: orders.length },
    { id: 'products', label: t('wholesaler:dashboard.tabs.products'), icon: <Tag className="w-4 h-4" />, badge: products.length },
    { id: 'inventory', label: t('wholesaler:dashboard.tabs.inventory'), icon: <Boxes className="w-4 h-4" />, badge: kpis.lowStockSkus || undefined },
    { id: 'contracts', label: isHindi ? 'अनुबंध मूल्य (Contract)' : 'Contract Pricing', icon: <Shield className="w-4 h-4" /> },
    { id: 'rfqs', label: t('wholesaler:dashboard.tabs.rfqs'), icon: <FileSpreadsheet className="w-4 h-4" />, badge: rfqs.length },
    { id: 'deliveries', label: t('wholesaler:dashboard.tabs.dispatch'), icon: <Truck className="w-4 h-4" /> },
    {
      id: 'service_areas',
      label: t('wholesaler:dashboard.tabs.pincodes'),
      icon: <MapPin className="w-4 h-4" />,
      badge: servicePins.length || undefined,
    },
    { id: 'payments', label: t('wholesaler:dashboard.tabs.payments'), icon: <CreditCard className="w-4 h-4" /> },
    { id: 'settlements', label: isHindi ? 'सेटलमेंट व पेआउट' : 'Settlements', icon: <Wallet className="w-4 h-4" /> },
    { id: 'supplier_credit', label: t('common:paymentModes.supplier_credit'), icon: <Landmark className="w-4 h-4" /> },
    { id: 'returns', label: isHindi ? 'रिटर्न व शिकायतें' : 'Returns & Complaints', icon: <AlertTriangle className="w-4 h-4" />, badge: kpis.openReturnsCount || undefined },
    { id: 'notifications', label: t('wholesaler:dashboard.tabs.notifications'), icon: <Bell className="w-4 h-4" />, badge: unreadCount || undefined },
    { id: 'documents', label: isHindi ? 'दस्तावेज़ और KYC' : 'Documents & KYC', icon: <FileCheck2 className="w-4 h-4" /> },
    { id: 'profile', label: t('wholesaler:dashboard.tabs.profile'), icon: <Building2 className="w-4 h-4" /> },
  ];

  const notifyMsg = (text: string) => {
    setMsg(text);
    window.setTimeout(() => setMsg(''), 4000);
  };

  return (
    <DashboardShell
      title={profile?.companyName || t('wholesaler:dashboard.title')}
      subtitle={`${profile?.wholesalerCode ? `${profile.wholesalerCode} · ` : ''}${
        profile?.businessType || profile?.category || t('common:roles.wholesaler')
      } • ${isHindi ? 'डिस्पैच' : 'Dispatch'} ${profile?.dispatchTimeHours || 24}h`}
      roleBadge={t('common:roles.wholesaler').toUpperCase()}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && (
        <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">
          {msg}
        </div>
      )}

      {/* OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label={t('wholesaler:dashboard.tabs.orders')} value={kpis.totalOrders ?? orders.length} icon={<Package className="w-5 h-5" />} />
            <StatCard
              label={t('wholesaler:dashboard.totalRevenue')}
              value={formatINR(kpis.totalRevenuePaise || 0)}
              tone="blue"
              icon={<Wallet className="w-5 h-5" />}
            />
            <StatCard
              label={t('wholesaler:dashboard.tabs.products')}
              value={kpis.productsCount ?? products.length}
              tone="amber"
              icon={<Tag className="w-5 h-5" />}
            />
            <StatCard label={t('wholesaler:dashboard.openRfqs')} value={kpis.openRfqsCount ?? rfqs.length} icon={<FileSpreadsheet className="w-5 h-5" />} />
          </div>
          <RoleAnalyticsPanel role="wholesaler" />
        </div>
      )}

      {/* ORDERS & POs */}
      {activeTab === 'orders' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">
            {t('wholesaler:dashboard.tabs.orders')} ({orders.length}) &amp; PO ({pos.length})
          </h2>
          {orders.length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'अभी तक कोई B2B ऑर्डर प्राप्त नहीं हुआ है।' : 'No B2B orders received yet.'}</Card>
          ) : (
            orders.map(
              (o: {
                _id: string;
                orderNumber: string;
                invoiceNumber?: string;
                totalPaise: number;
                status: string;
                createdAt?: string;
                buyerId?: { fullName: string; mobile: string };
              }) => (
                <Card key={o._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <div className="font-extrabold">
                      {o.orderNumber} • {formatINR(o.totalPaise)}
                    </div>
                    <div className="text-xs text-slate-500">
                      {o.buyerId?.fullName} (+91 {o.buyerId?.mobile}) •{' '}
                      {o.createdAt ? formatDateIST(o.createdAt) : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={o.status} />
                    {o.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          onClick={async () => {
                            await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'accepted' });
                            qc.invalidateQueries({ queryKey: ['ws-orders'] });
                            notifyMsg(isHindi ? `ऑर्डर ${o.orderNumber} स्वीकृत` : `Order ${o.orderNumber} accepted`);
                          }}
                        >
                          {t('common:actions.accept')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'rejected' });
                            qc.invalidateQueries({ queryKey: ['ws-orders'] });
                            notifyMsg(isHindi ? `ऑर्डर ${o.orderNumber} अस्वीकृत` : `Order ${o.orderNumber} rejected`);
                          }}
                        >
                          {t('common:actions.reject')}
                        </Button>
                      </>
                    )}
                    {(o.status === 'accepted' || o.status === 'confirmed' || o.status === 'packed') && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'dispatched' });
                          qc.invalidateQueries({ queryKey: ['ws-orders'] });
                          notifyMsg(isHindi ? `ऑर्डर ${o.orderNumber} डिस्पैच किया गया` : `Order ${o.orderNumber} dispatched`);
                        }}
                      >
                        {isHindi ? 'ऑर्डर डिस्पैच करें' : 'Dispatch Order'}
                      </Button>
                    )}
                    {o.status === 'dispatched' && (
                      <Button
                        size="sm"
                        onClick={async () => {
                          await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'delivered' });
                          qc.invalidateQueries({ queryKey: ['ws-orders'] });
                          notifyMsg(isHindi ? `ऑर्डर ${o.orderNumber} डिलीवर किया गया` : `Order ${o.orderNumber} delivered`);
                        }}
                      >
                        {isHindi ? 'डिलीवर चिह्नित करें' : 'Mark Delivered'}
                      </Button>
                    )}
                  </div>
                </Card>
              )
            )
          )}
        </div>
      )}

      {/* PRODUCTS & QUANTITY PRICING SLABS */}
      {activeTab === 'products' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Add Wholesale SKU with MOQ &amp; Quantity Slabs</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/b2b/wholesaler/products', {
                    categoryId: categories[0]?._id,
                    ...prodForm,
                    images: prodForm.imageUrl ? [prodForm.imageUrl] : [],
                    mrpPaise: toPaiseInput(Number(prodForm.mrpRupees)),
                    wholesalePricePaise: toPaiseInput(Number(prodForm.wholesaleRupees)),
                    bulkPricePaise: toPaiseInput(Number(prodForm.bulkRupees)),
                    moq: Number(prodForm.moq),
                    initialStock: Number(prodForm.initialStock || 200),
                    slabs: [
                      { minQty: Number(prodForm.moq), maxQty: 20, pricePaise: toPaiseInput(Number(prodForm.wholesaleRupees)) },
                      { minQty: 21, pricePaise: toPaiseInput(Number(prodForm.bulkRupees)) },
                    ],
                  });
                  notifyMsg('Wholesale product & slabs added!');
                  await qc.invalidateQueries({ queryKey: ['ws-products'] });
                } catch (err) {
                  notifyMsg(getApiError(err));
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm"
            >
              <input
                required
                placeholder="Product Name"
                value={prodForm.name}
                onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                placeholder="Brand"
                value={prodForm.brand}
                onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                placeholder="SKU"
                value={prodForm.sku}
                onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                placeholder="Pack Size (e.g. 25 KG)"
                value={prodForm.packSize}
                onChange={(e) => setProdForm({ ...prodForm, packSize: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                type="number"
                placeholder="MRP (₹)"
                value={prodForm.mrpRupees}
                onChange={(e) => setProdForm({ ...prodForm, mrpRupees: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                type="number"
                placeholder="Wholesale Price (₹)"
                value={prodForm.wholesaleRupees}
                onChange={(e) => setProdForm({ ...prodForm, wholesaleRupees: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                type="number"
                placeholder="Bulk Slab (₹)"
                value={prodForm.bulkRupees}
                onChange={(e) => setProdForm({ ...prodForm, bulkRupees: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <input
                required
                type="number"
                placeholder="MOQ"
                value={prodForm.moq}
                onChange={(e) => setProdForm({ ...prodForm, moq: e.target.value })}
                className="px-3 py-2 border rounded-xl"
              />
              <div className="sm:col-span-4">
                <ImageUploadInput
                  folder="kiranasetu/products"
                  value={prodForm.imageUrl}
                  onUploaded={(url) => setProdForm({ ...prodForm, imageUrl: url })}
                  label="Upload Wholesale Product Photo (Cloudinary)"
                />
              </div>
              <Button type="submit" className="sm:col-span-4">
                Add Wholesale Product
              </Button>
            </form>
          </Card>

          <div className="space-y-3">
            {products.map(
              (p: {
                _id: string;
                name: string;
                sku: string;
                moq: number;
                wholesalePricePaise: number;
                bulkPricePaise?: number;
                slabs?: { minQty: number; maxQty?: number; pricePaise: number }[];
                inventory?: { availableStock: number };
              }) => {
                const draft = priceDraft[p._id] || {
                  wholesale: String(Math.round((p.wholesalePricePaise || 0) / 100)),
                  bulk: String(Math.round((p.bulkPricePaise || p.wholesalePricePaise || 0) / 100)),
                };
                return (
                  <Card key={p._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-sm">
                    <div>
                      <div className="font-bold">
                        {p.name} <span className="text-xs font-mono text-slate-400">({p.sku})</span>
                      </div>
                      <div className="text-xs text-slate-500">
                        MOQ: {p.moq} • Stock: {p.inventory?.availableStock ?? 0} • Slabs:{' '}
                        {(p.slabs || []).map((s) => `${s.minQty}+ → ${formatINR(s.pricePaise)}`).join(' | ') || 'Standard'}
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="number"
                        className="w-24 px-2.5 py-1.5 border rounded-xl text-xs"
                        value={draft.wholesale}
                        onChange={(e) =>
                          setPriceDraft({ ...priceDraft, [p._id]: { ...draft, wholesale: e.target.value } })
                        }
                        title="Wholesale Price (₹)"
                      />
                      <input
                        type="number"
                        className="w-24 px-2.5 py-1.5 border rounded-xl text-xs"
                        value={draft.bulk}
                        onChange={(e) =>
                          setPriceDraft({ ...priceDraft, [p._id]: { ...draft, bulk: e.target.value } })
                        }
                        title="Bulk Slab Price (₹)"
                      />
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          try {
                            await api.patch(`/wholesalers/products/${p._id}`, {
                              wholesalePricePaise: toPaiseInput(Number(draft.wholesale)),
                              bulkPricePaise: toPaiseInput(Number(draft.bulk)),
                            });
                            await api.put(`/wholesalers/slabs/${p._id}`, {
                              slabs: [
                                { minQty: p.moq || 1, maxQty: 20, pricePaise: toPaiseInput(Number(draft.wholesale)) },
                                { minQty: 21, pricePaise: toPaiseInput(Number(draft.bulk)) },
                              ],
                            });
                            await qc.invalidateQueries({ queryKey: ['ws-products'] });
                            notifyMsg(`Pricing & slabs updated for ${p.name}`);
                          } catch (err) {
                            notifyMsg(getApiError(err));
                          }
                        }}
                      >
                        <Layers className="w-3.5 h-3.5 mr-1" /> Update Slabs
                      </Button>
                    </div>
                  </Card>
                );
              }
            )}
          </div>
        </div>
      )}

      {/* INVENTORY MANAGEMENT */}
      {activeTab === 'inventory' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'गोदाम इन्वेंट्री व बैच स्टॉक' : 'Warehouse Inventory & Batch Stock'}</h2>
          {products.map(
            (p: {
              _id: string;
              name: string;
              sku: string;
              inventory?: { totalStock: number; reservedStock: number; availableStock: number; lowStockThreshold: number };
            }) => {
              const inv = p.inventory;
              const isLow = (inv?.availableStock ?? 0) <= (inv?.lowStockThreshold ?? 20);
              return (
                <Card key={p._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-sm">
                  <div>
                    <div className="font-bold flex items-center gap-2">
                      {p.name}
                      {isLow && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-800">
                          {isHindi ? 'कम स्टॉक' : 'Low Stock'}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-slate-500">
                      {isHindi ? 'कुल' : 'Total'}: {inv?.totalStock ?? 0} • {isHindi ? 'आरक्षित' : 'Reserved'}: {inv?.reservedStock ?? 0} • {isHindi ? 'उपलब्ध' : 'Available'}:{' '}
                      <strong>{inv?.availableStock ?? 0}</strong>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      placeholder={isHindi ? '+मात्रा जोड़ें' : '+Add Qty'}
                      value={stockDelta[p._id] || ''}
                      onChange={(e) => setStockDelta({ ...stockDelta, [p._id]: e.target.value })}
                      className="w-28 px-3 py-1.5 border rounded-xl text-xs"
                    />
                    <Button
                      size="sm"
                      onClick={async () => {
                        const delta = Number(stockDelta[p._id] || 0);
                        if (!delta) return;
                        try {
                          await api.patch(`/wholesalers/inventory/${p._id}`, { deltaStock: delta });
                          setStockDelta({ ...stockDelta, [p._id]: '' });
                          await qc.invalidateQueries({ queryKey: ['ws-products'] });
                          notifyMsg(isHindi ? `${p.name} में ${delta} इकाइयाँ जोड़ी गईं` : `Added ${delta} units to ${p.name}`);
                        } catch (err) {
                          notifyMsg(getApiError(err));
                        }
                      }}
                    >
                      {isHindi ? 'बैच रीस्टॉक करें' : 'Restock Batch'}
                    </Button>
                  </div>
                </Card>
              );
            }
          )}
        </div>
      )}

      {/* CONTRACT PRICING */}
      {activeTab === 'contracts' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-extrabold">{isHindi ? 'खरीदार-विशिष्ट अनुबंध मूल्य निर्धारण' : 'Assign Buyer-Specific Contract Pricing'}</h2>
          <p className="text-xs text-slate-500">
            {isHindi ? 'केवल अधिकृत बिज़नेस खरीदार ही यह निजी अनुबंध दर देख पाएगा।' : 'Only the authorized business buyer will see this private contract rate.'}
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/b2b/wholesaler/contract-prices', {
                  buyerMobile: contractForm.buyerMobile,
                  productId: contractForm.productId || products[0]?._id,
                  contractPricePaise: toPaiseInput(Number(contractForm.contractRupees)),
                });
                notifyMsg(isHindi ? 'अधिकृत बिज़नेस खरीदार के लिए अनुबंध मूल्य सहेजा गया!' : 'Contract price saved for authorized business buyer!');
              } catch (err) {
                notifyMsg(getApiError(err));
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm"
          >
            <input
              required
              placeholder={isHindi ? 'खरीदार मोबाइल' : 'Buyer Mobile'}
              value={contractForm.buyerMobile}
              onChange={(e) => setContractForm({ ...contractForm, buyerMobile: e.target.value })}
              className="px-3 py-2 border rounded-xl"
            />
            <select
              value={contractForm.productId}
              onChange={(e) => setContractForm({ ...contractForm, productId: e.target.value })}
              className="px-3 py-2 border rounded-xl bg-white"
            >
              {products.map((p: { _id: string; name: string }) => (
                <option key={p._id} value={p._id}>
                  {p.name}
                </option>
              ))}
            </select>
            <input
              required
              type="number"
              placeholder={isHindi ? 'अनुबंध मूल्य (₹)' : 'Contract Price (₹)'}
              value={contractForm.contractRupees}
              onChange={(e) => setContractForm({ ...contractForm, contractRupees: e.target.value })}
              className="px-3 py-2 border rounded-xl"
            />
            <Button type="submit">{isHindi ? 'अनुबंध सहेजें' : 'Save Contract'}</Button>
          </form>
        </Card>
      )}

      {/* RFQs & QUOTATIONS */}
      {activeTab === 'rfqs' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">{isHindi ? 'बाज़ार RFQ और कोटेशन' : 'Marketplace RFQs & Quotations'}</h2>
          {rfqs.map(
            (r: { _id: string; rfqNumber: string; productName: string; requiredQuantity: number; expectedPricePaise: number }) => (
              <Card key={r._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <div className="font-extrabold">
                    {r.rfqNumber} — {r.productName}
                  </div>
                  <div className="text-xs text-slate-500">
                    {isHindi ? 'मात्रा' : 'Qty'}: {r.requiredQuantity} • {isHindi ? 'लक्ष्य' : 'Target'}: {formatINR(r.expectedPricePaise)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    placeholder={isHindi ? 'भाव/इकाई (₹)' : 'Quote/unit (₹)'}
                    value={quotePrices[r._id] || ''}
                    onChange={(e) => setQuotePrices({ ...quotePrices, [r._id]: e.target.value })}
                    className="w-32 px-3 py-1.5 border rounded-xl text-xs"
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post(`/b2b/wholesaler/rfqs/${r._id}/quote`, {
                        offeredPricePerUnitPaise: toPaiseInput(Number(quotePrices[r._id] || 370)),
                      });
                      notifyMsg(isHindi ? 'खरीदार को कोटेशन भेजा गया!' : 'Quotation submitted to buyer!');
                      await qc.invalidateQueries({ queryKey: ['ws-rfqs'] });
                    }}
                  >
                    {isHindi ? 'कोटेशन भेजें' : 'Submit Quote'}
                  </Button>
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {/* DISPATCH & DELIVERY TRACKING */}
      {activeTab === 'deliveries' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'डिस्पैच व फ्लीट डिलीवरी ट्रैकिंग' : 'Dispatch & Fleet Delivery Tracking'}</h2>
          {deliveries.length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'अभी तक कोई थोक डिस्पैच निर्धारित नहीं है।' : 'No wholesale dispatches scheduled yet.'}</Card>
          ) : (
            deliveries.map(
              (row: {
                order: { _id: string; orderNumber: string; status: string; fulfillmentType?: string; deliveryAddress?: { city?: string; pincode?: string } };
                delivery?: { status: string; trackingCode?: string } | null;
              }) => (
                <Card key={row.order._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-extrabold text-sm">{row.order.orderNumber}</div>
                    <div className="text-slate-500">
                      {isHindi ? 'गंतव्य' : 'Destination'}: {row.order.deliveryAddress?.city || 'Bhopal'} ({row.order.deliveryAddress?.pincode || '462001'}) · {isHindi ? 'मोड' : 'Mode'}:{' '}
                      {row.order.fulfillmentType || 'wholesaler_delivery'}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={row.delivery?.status || row.order.status} />
                  </div>
                </Card>
              )
            )
          )}
        </div>
      )}

      {/* DELIVERY SERVICE AREAS */}
      {activeTab === 'service_areas' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-extrabold text-slate-900">{t('wholesaler:dashboard.tabs.pincodes')}</h2>
                <p className="text-xs text-slate-500">
                  {t('common:pincode.serviceableHelp')}
                </p>
              </div>
              <div className="px-3.5 py-2 rounded-2xl bg-blue-50 border border-blue-200 text-xs font-extrabold text-blue-800">
                {servicePins.length} {isHindi ? 'सेवा योग्य पिनकोड' : 'Serviceable Locations'}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-bold text-slate-700 mb-1">Business Delivery HQ Pincode</label>
                <input
                  maxLength={6}
                  value={businessPinDraft}
                  onChange={(e) => setBusinessPinDraft(e.target.value.replace(/\D/g, ''))}
                  placeholder="6-digit Business Pincode"
                  className="w-full h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm"
                />
              </div>
              <div className="flex items-end text-xs text-slate-500 pb-2">
                Updates take effect immediately across search, autocomplete, catalog, and checkout.
              </div>
            </div>

            <ServiceablePincodeInput
              businessPincode={businessPinDraft}
              pincodes={servicePins}
              onChange={setServicePins}
            />

            <div className="flex justify-end gap-2 pt-2">
              <Button
                disabled={savingPins || servicePins.length === 0}
                onClick={async () => {
                  setSavingPins(true);
                  try {
                    await api.put('/wholesaler/serviceable-pincodes', {
                      serviceablePincodes: servicePins,
                      businessPincode: /^\d{6}$/.test(businessPinDraft) ? businessPinDraft : undefined,
                    });
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['ws-service-pincodes'] }),
                      qc.invalidateQueries({ queryKey: ['ws-profile'] }),
                      qc.invalidateQueries({ queryKey: ['home-wholesale-products'] }),
                      qc.invalidateQueries({ queryKey: ['b2b-products-browse'] }),
                    ]);
                    notifyMsg(`Updated ${servicePins.length} serviceable pincode(s) dynamically.`);
                  } catch (err) {
                    notifyMsg(getApiError(err));
                  } finally {
                    setSavingPins(false);
                  }
                }}
              >
                {savingPins ? t('common:actions.saving') : t('common:actions.save')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* PAYMENTS */}
      {activeTab === 'payments' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'भुगतान व खरीदार रसीदें' : 'Payments & Buyer Receipts'}</h2>
          {(paymentData?.payments || []).length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'अभी तक कोई थोक भुगतान रिकॉर्ड नहीं।' : 'No wholesale payment records yet.'}</Card>
          ) : (
            paymentData.payments.map(
              (pay: {
                _id: string;
                paymentRef: string;
                amountPaise: number;
                mode: string;
                status: string;
                orderId?: { orderNumber?: string };
                createdAt: string;
              }) => (
                <Card key={pay._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-mono font-bold text-blue-700">{pay.paymentRef}</div>
                    <div className="text-slate-600">
                      {isHindi ? 'ऑर्डर' : 'Order'} {pay.orderId?.orderNumber || '—'} · {isHindi ? 'मोड' : 'Mode'}: {pay.mode.toUpperCase()} · {formatDateIST(pay.createdAt)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <strong className="text-sm">{formatINR(pay.amountPaise)}</strong>
                    <StatusPill status={pay.status} />
                  </div>
                </Card>
              )
            )
          )}
        </div>
      )}

      {/* SETTLEMENTS */}
      {activeTab === 'settlements' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'बैंक निपटान व कमीशन कटौती' : 'Bank Settlements & Commission Deductions'}</h2>
          {settlements.length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'अभी तक कोई निपटान संसाधित नहीं हुआ।' : 'No settlements processed yet.'}</Card>
          ) : (
            settlements.map(
              (s: {
                _id: string;
                settlementRef: string;
                grossPaise: number;
                platformFeePaise: number;
                netPayablePaise: number;
                status: string;
                utrNumber?: string;
              }) => (
                <Card key={s._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-mono font-bold">{s.settlementRef}</div>
                    <div className="text-slate-500">
                      {isHindi ? 'सकल' : 'Gross'}: {formatINR(s.grossPaise)} · {isHindi ? 'शुल्क' : 'Fee'}: {formatINR(s.platformFeePaise)} {s.utrNumber ? `· UTR ${s.utrNumber}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <strong className="text-sm text-emerald-700">{formatINR(s.netPayablePaise)}</strong>
                    <StatusPill status={s.status} />
                  </div>
                </Card>
              )
            )
          )}
        </div>
      )}

      {/* SUPPLIER CREDIT */}
      {activeTab === 'supplier_credit' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">{isHindi ? 'आपूर्तिकर्ता क्रेडिट अनुमोदन व व्यापार खाता' : 'Supplier Credit Approvals & Business Ledger'}</h2>
          {supAccounts.map(
            (a: {
              _id: string;
              buyerId?: { fullName: string; mobile: string };
              creditLimitPaise: number;
              outstandingPaise: number;
              status: string;
            }) => (
              <Card key={a._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <div className="font-extrabold">
                    {a.buyerId?.fullName} (+91 {a.buyerId?.mobile})
                  </div>
                  <div className="text-xs text-slate-500">
                    {isHindi ? 'सीमा' : 'Limit'}: {formatINR(a.creditLimitPaise)} • {isHindi ? 'बकाया' : 'Outstanding'}: {formatINR(a.outstandingPaise)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status={a.status} />
                  {a.status === 'pending' && (
                    <Button
                      size="sm"
                      onClick={async () => {
                        await api.patch(`/b2b/wholesaler/supplier-credit/${a._id}`, { status: 'active' });
                        qc.invalidateQueries({ queryKey: ['ws-supplier-credit'] });
                      }}
                    >
                      {isHindi ? 'सीमा स्वीकृत करें' : 'Approve Limit'}
                    </Button>
                  )}
                  {a.status === 'active' && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        await api.patch(`/b2b/wholesaler/supplier-credit/${a._id}`, { status: 'blocked' });
                        qc.invalidateQueries({ queryKey: ['ws-supplier-credit'] });
                      }}
                    >
                      {isHindi ? 'ब्लॉक करें' : 'Block'}
                    </Button>
                  )}
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {/* RETURNS & COMPLAINTS */}
      {activeTab === 'returns' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'रिटर्न, कम मात्रा व गुणवत्ता दावे' : 'Returns, Short Qty & Quality Claims'}</h2>
          {returns.length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'कोई सक्रिय रिटर्न अनुरोध या खरीदार शिकायत नहीं।' : 'No active return requests or buyer complaints.'}</Card>
          ) : (
            returns.map(
              (r: { _id: string; returnNumber: string; orderNumber: string; type: string; notes: string; status: string }) => (
                <Card key={r._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-bold">
                      {r.returnNumber} · {isHindi ? 'ऑर्डर' : 'Order'} {r.orderNumber} ({r.type})
                    </div>
                    <div className="text-slate-600">{r.notes}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={r.status} />
                    {r.status === 'requested' && (
                      <>
                        <Button
                          size="sm"
                          onClick={async () => {
                            await api.patch(`/wholesalers/returns/${r._id}`, {
                              status: 'approved',
                              resolutionNotes: 'Approved by wholesaler for credit/replacement',
                            });
                            qc.invalidateQueries({ queryKey: ['ws-returns'] });
                            notifyMsg(isHindi ? `रिटर्न ${r.returnNumber} स्वीकृत` : `Return ${r.returnNumber} approved`);
                          }}
                        >
                          {t('common:actions.approve')}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            await api.patch(`/wholesalers/returns/${r._id}`, {
                              status: 'rejected',
                              resolutionNotes: 'Rejected after dispatch verification',
                            });
                            qc.invalidateQueries({ queryKey: ['ws-returns'] });
                          }}
                        >
                          {t('common:actions.reject')}
                        </Button>
                      </>
                    )}
                  </div>
                </Card>
              )
            )
          )}
        </div>
      )}

      {/* NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">{isHindi ? 'थोक सूचनाएं' : 'Wholesale Notifications'}</h2>
          {notifications.length === 0 ? (
            <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'अभी तक कोई सूचना नहीं है।' : 'No notifications yet.'}</Card>
          ) : (
            notifications.map((n: { _id: string; title: string; message: string; isRead: boolean; createdAt: string }) => (
              <Card key={n._id} className={`p-4 flex justify-between items-center gap-3 text-xs ${!n.isRead ? 'border-l-4 border-l-blue-600 bg-blue-50/30' : ''}`}>
                <div>
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <div className="text-slate-600 mt-0.5">{n.message}</div>
                  <div className="text-[11px] text-slate-400 mt-1">{formatDateIST(n.createdAt)}</div>
                </div>
                {!n.isRead && (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={async () => {
                      await api.patch(`/wholesalers/notifications/${n._id}/read`);
                      qc.invalidateQueries({ queryKey: ['ws-notifications'] });
                      qc.invalidateQueries({ queryKey: ['ws-summary'] });
                    }}
                  >
                    {isHindi ? 'पठित चिह्नित करें' : 'Mark Read'}
                  </Button>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* DOCUMENTS & VERIFICATION */}
      {activeTab === 'documents' && profile && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-extrabold text-slate-900">{isHindi ? 'KYC व खाद्य प्रमाणपत्र वॉल्ट' : 'KYC & Food Certification Vault'}</h2>
              <p className="text-slate-500">
                PAN: <span className="font-mono font-bold">{profile.panNumber || '—'}</span> · GSTIN:{' '}
                <span className="font-mono font-bold">{profile.gstin || (isHindi ? 'वैकल्पिक' : 'Optional')}</span> · FSSAI:{' '}
                <span className="font-mono font-bold">{profile.fssaiNumber || '—'}</span>
              </p>
            </div>
            <StatusPill status={profile.approvalStatus} />
          </div>
          <div className="grid sm:grid-cols-2 md:grid-cols-3 gap-3">
            {(profile.documents || []).map((doc: { docType: string; name: string; previewUrl?: string; url: string }) => (
              <a
                key={doc.docType}
                href={doc.previewUrl || doc.url}
                target="_blank"
                rel="noreferrer"
                className="p-3 rounded-xl border border-slate-200 hover:border-blue-400 bg-slate-50 flex items-center justify-between"
              >
                <div>
                  <div className="font-bold text-slate-900">{doc.docType}</div>
                  <div className="text-[11px] text-slate-500 truncate max-w-[160px]">{doc.name}</div>
                </div>
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              </a>
            ))}
          </div>
        </Card>
      )}

      {/* BUSINESS PROFILE */}
      {activeTab === 'profile' && profile && (
        <Card className="p-5 space-y-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-extrabold text-base">{profile.companyName}</h3>
              <p className="text-xs text-slate-500">
                {profile.wholesalerCode || profile._id} · {profile.businessType || profile.category} ·{' '}
                {profile.registrationType || (isHindi ? 'पंजीकृत व्यापार' : 'Registered Business')}
              </p>
            </div>
            <StatusPill status={profile.approvalStatus} />
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.patch('/wholesalers/profile', {
                  description: profileForm.description,
                  warehouseAddress: profileForm.warehouseAddress,
                  serviceablePincodes: profileForm.serviceablePincodesText
                    .split(/[,\s]+/)
                    .map((s) => s.trim())
                    .filter((s) => /^\d{6}$/.test(s)),
                  dispatchTimeHours: Number(profileForm.dispatchTimeHours),
                  minOrderPaise: Math.max(0, Number(profileForm.minOrderRupees)) * 100,
                  deliveryAvailable: profileForm.deliveryAvailable,
                  supplierCreditEnabled: profileForm.supplierCreditEnabled,
                });
                await qc.invalidateQueries({ queryKey: ['ws-profile'] });
                notifyMsg(isHindi ? 'थोक आपूर्तिकर्ता प्रोफ़ाइल अपडेट की गई!' : 'Wholesale supplier profile updated!');
              } catch (err) {
                notifyMsg(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 gap-4 text-xs"
          >
            <div className="sm:col-span-2">
              <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'व्यापार विवरण' : 'Business Description'}</label>
              <textarea
                rows={2}
                value={profileForm.description}
                onChange={(e) => setProfileForm({ ...profileForm, description: e.target.value })}
                className="w-full p-2.5 border rounded-xl"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'गोदाम का पता' : 'Warehouse Address'}</label>
              <input
                value={profileForm.warehouseAddress}
                onChange={(e) => setProfileForm({ ...profileForm, warehouseAddress: e.target.value })}
                className="w-full h-10 px-3 border rounded-xl"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">{t('common:pincode.serviceableTitle')}</label>
              <input
                value={profileForm.serviceablePincodesText}
                onChange={(e) => setProfileForm({ ...profileForm, serviceablePincodesText: e.target.value })}
                className="w-full h-10 px-3 border rounded-xl font-mono"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'डिस्पैच समय (घंटे)' : 'Dispatch Time (Hours)'}</label>
              <input
                type="number"
                value={profileForm.dispatchTimeHours}
                onChange={(e) => setProfileForm({ ...profileForm, dispatchTimeHours: Number(e.target.value) })}
                className="w-full h-10 px-3 border rounded-xl"
              />
            </div>
            <div>
              <label className="block font-bold text-slate-700 mb-1">{isHindi ? 'न्यूनतम ऑर्डर मूल्य (₹)' : 'Minimum Order Value (₹)'}</label>
              <input
                type="number"
                value={profileForm.minOrderRupees}
                onChange={(e) => setProfileForm({ ...profileForm, minOrderRupees: Number(e.target.value) })}
                className="w-full h-10 px-3 border rounded-xl"
              />
            </div>
            <div className="sm:col-span-2 flex flex-wrap gap-4">
              <label className="inline-flex items-center gap-2 font-bold">
                <input
                  type="checkbox"
                  checked={profileForm.deliveryAvailable}
                  onChange={(e) => setProfileForm({ ...profileForm, deliveryAvailable: e.target.checked })}
                />
                {isHindi ? 'सीधी थोक डिलीवरी सक्षम' : 'Direct Wholesale Delivery Enabled'}
              </label>
              <label className="inline-flex items-center gap-2 font-bold">
                <input
                  type="checkbox"
                  checked={profileForm.supplierCreditEnabled}
                  onChange={(e) => setProfileForm({ ...profileForm, supplierCreditEnabled: e.target.checked })}
                />
                {isHindi ? 'आपूर्तिकर्ता क्रेडिट शर्तें सक्षम' : 'Supplier Credit Terms Enabled'}
              </label>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{isHindi ? 'थोक व्यापार प्रोफ़ाइल सहेजें' : 'Save Wholesale Business Profile'}</Button>
            </div>
          </form>
        </Card>
      )}
    </DashboardShell>
  );
}
