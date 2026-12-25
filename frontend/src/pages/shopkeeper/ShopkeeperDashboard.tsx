import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  BookOpenCheck,
  Boxes,
  HelpCircle,
  Home,
  Package,
  Plus,
  Printer,
  Receipt,
  Settings,
  Tag,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';
import { ShopkeeperCreditManagementPanel } from '../../components/ShopkeeperCreditManagementPanel';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';
import { AssignedAgreementsPanel } from '../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../components/PortalSupportDisputePanel';

export function ShopkeeperDashboard() {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [msg, setMsg] = useState('');
  const [orderNotes, setOrderNotes] = useState<Record<string, string>>({});

  // POS State
  const [posSearch, setPosSearch] = useState('');
  const [posCart, setPosCart] = useState<Array<{ productId: string; name: string; sellingPricePaise: number; quantity: number }>>([]);
  const [posPaymentMode, setPosPaymentMode] = useState<'cash' | 'upi' | 'online' | 'shopkeeper_credit'>('cash');
  const [posCustomerMobile, setPosCustomerMobile] = useState('');
  const [posDiscountRupees, setPosDiscountRupees] = useState('0');
  const [lastBill, setLastBill] = useState<{ billNumber: string; totalPaise: number; syncStatus: string } | null>(null);

  // New Product Form
  const [prodForm, setProdForm] = useState({
    name: '',
    brand: '',
    sku: '',
    packSize: '1 kg',
    categoryId: '',
    mrpRupees: '100',
    sellingRupees: '90',
    initialStock: '50',
    imageUrl: '',
  });

  // Master Catalogue Adopt & Request State
  const [masterSearch, setMasterSearch] = useState('');
  const [selectedMaster, setSelectedMaster] = useState<{
    _id: string;
    name: string;
    nameI18n?: { hi?: string };
    brand: string;
    sku: string;
    packSize: string;
    unit: string;
    suggestedMrpPaise: number;
  } | null>(null);
  const [adoptSellingRupees, setAdoptSellingRupees] = useState('');
  const [adoptMrpRupees, setAdoptMrpRupees] = useState('');
  const [adoptStock, setAdoptStock] = useState('25');

  const { data: shop } = useQuery({
    queryKey: ['shopkeeper-shop'],
    queryFn: async () => (await api.get('/shopkeeper/shop')).data.data,
  });
  const { data: products = [] } = useQuery({
    queryKey: ['shopkeeper-products'],
    queryFn: async () => (await api.get('/shopkeeper/products')).data.data,
  });
  const { data: categories = [] } = useQuery({
    queryKey: ['categories'],
    queryFn: async () => (await api.get('/categories')).data.data,
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['shopkeeper-orders'],
    queryFn: async () => (await api.get('/shopkeeper/orders')).data.data,
  });
  const { data: alerts } = useQuery({
    queryKey: ['shopkeeper-alerts'],
    queryFn: async () => (await api.get('/shopkeeper/inventory/alerts')).data.data,
  });
  const { data: posBills = [] } = useQuery({
    queryKey: ['shopkeeper-pos'],
    queryFn: async () => (await api.get('/shopkeeper/pos/bills')).data.data,
  });
  const { data: reports } = useQuery({
    queryKey: ['shopkeeper-reports'],
    queryFn: async () => (await api.get('/shopkeeper/reports')).data.data,
  });
  const { data: masterCatalogue = [] } = useQuery({
    queryKey: ['shopkeeper-master-catalogue', masterSearch],
    queryFn: async () =>
      (await api.get('/shopkeeper/master-catalogue', { params: { search: masterSearch || undefined } })).data.data,
  });
  const { data: productRequests = [] } = useQuery({
    queryKey: ['shopkeeper-product-requests'],
    queryFn: async () => (await api.get('/shopkeeper/product-requests')).data.data,
  });
  const { data: b2bPromos } = useQuery({
    queryKey: ['shopkeeper-b2b-promos'],
    queryFn: async () => (await api.get('/b2b/promotions/retailer-eligible', { params: { portal: 'retailer' } })).data.data,
  });

  const tabs: NavTab[] = [
    { id: 'overview', label: t('shopkeeper:tabs.overview'), icon: <Home className="w-4 h-4" /> },
    { id: 'pos', label: t('shopkeeper:tabs.pos'), icon: <Receipt className="w-4 h-4" /> },
    { id: 'khata', label: t('shopkeeper:tabs.khata'), icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'orders', label: t('shopkeeper:tabs.orders'), icon: <Package className="w-4 h-4" />, badge: orders.filter((o: { status: string }) => o.status === 'pending').length },
    { id: 'products', label: t('shopkeeper:tabs.products'), icon: <Tag className="w-4 h-4" /> },
    { id: 'inventory', label: t('shopkeeper:tabs.inventory'), icon: <Boxes className="w-4 h-4" />, badge: alerts?.lowStock?.length },
    { id: 'support', label: isHindi ? 'सहायता और विवाद' : 'Support & Disputes', icon: <HelpCircle className="w-4 h-4" /> },
    { id: 'settings', label: t('shopkeeper:tabs.profile'), icon: <Settings className="w-4 h-4" /> },
  ];

  const filteredPosProducts = products.filter(
    (p: { name: string; sku: string; barcode?: string }) =>
      p.name.toLowerCase().includes(posSearch.toLowerCase()) ||
      p.sku.toLowerCase().includes(posSearch.toLowerCase()) ||
      (p.barcode || '').includes(posSearch)
  );

  const addToPos = (p: { _id: string; name: string; sellingPricePaise: number }) => {
    setPosCart((prev) => {
      const idx = prev.findIndex((i) => i.productId === p._id);
      if (idx >= 0) {
        const copy = [...prev];
        copy[idx].quantity += 1;
        return copy;
      }
      return [...prev, { productId: p._id, name: p.name, sellingPricePaise: p.sellingPricePaise, quantity: 1 }];
    });
  };

  const submitPosBill = async () => {
    if (posCart.length === 0) return;
    setMsg('');
    try {
      const res = await api.post('/shopkeeper/pos/bills', {
        customerMobile: posCustomerMobile || undefined,
        items: posCart.map((i) => ({ productId: i.productId, quantity: i.quantity })),
        discountPaise: toPaiseInput(Number(posDiscountRupees || 0)),
        paymentMode: posPaymentMode,
        syncStatus: 'synced',
        clientGeneratedId: `pos_${Date.now()}`,
      });
      setLastBill(res.data.data);
      setPosCart([]);
      setMsg(`POS Bill ${res.data.data.billNumber} generated & synced!`);
      await qc.invalidateQueries({ queryKey: ['shopkeeper-pos'] });
      await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
      await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
    } catch (err) {
      setMsg(getApiError(err));
    }
  };

  return (
    <DashboardShell
      title={shop?.name || t('shopkeeper:title')}
      subtitle={`${isHindi ? 'पिनकोड:' : 'Pincodes:'} ${shop?.serviceablePincodes?.join(', ') || '462001'}`}
      roleBadge={t('common:roles.retail_shopkeeper').toUpperCase()}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label={t('shopkeeper:kpis.todaySales')} value={formatINR(reports?.onlineSalesPaise)} subtext={`${reports?.onlineOrdersCount || 0} ${isHindi ? 'ऑर्डर' : 'orders'}`} icon={<Package className="w-5 h-5" />} />
            <StatCard label={t('shopkeeper:kpis.posBills')} value={formatINR(reports?.posSalesPaise)} subtext={`${reports?.posBillsCount || 0} ${isHindi ? 'बिल' : 'bills'}`} tone="blue" icon={<Receipt className="w-5 h-5" />} />
            <StatCard label={t('shopkeeper:kpis.khataReceivable')} value={formatINR(reports?.khataOutstandingPaise)} subtext={`${reports?.creditCustomersCount || 0} ${isHindi ? 'क्रेडिट ग्राहक' : 'credit buyers'}`} tone="amber" icon={<BookOpenCheck className="w-5 h-5" />} />
            <StatCard label={t('shopkeeper:kpis.lowStockItems')} value={alerts?.lowStock?.length || 0} tone="slate" icon={<AlertTriangle className="w-5 h-5" />} />
          </div>
          <Card className="p-5">
            <h2 className="text-base font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" /> {isHindi ? 'त्वरित कार्य' : 'Quick Actions'}
            </h2>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setActiveTab('pos')}>{t('shopkeeper:tabs.pos')}</Button>
              <Button variant="outline" onClick={() => setActiveTab('khata')}>{t('shopkeeper:tabs.khata')}</Button>
              <Button variant="secondary" onClick={() => setActiveTab('orders')}>{t('shopkeeper:tabs.orders')}</Button>
            </div>
          </Card>
          {((b2bPromos?.coupons || []).length > 0 || (b2bPromos?.flashSales || []).length > 0) && (
            <Card className="p-4 border-blue-200 bg-blue-50/40 space-y-2 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-extrabold text-sm text-slate-900">
                  {isHindi ? 'सक्रिय थोक B2B ऑफ़र व कूपन' : 'Active Wholesale B2B Offers for Your Store'}
                </span>
                <a href="/b2b" className="px-3 py-1 rounded-xl bg-blue-600 text-white font-bold hover:bg-blue-700">
                  {isHindi ? 'B2B बाज़ार देखें →' : 'Browse Wholesale →'}
                </a>
              </div>
              <div className="flex flex-wrap gap-2">
                {(b2bPromos?.coupons || []).slice(0, 4).map((cp: { _id: string; code: string; name: string }) => (
                  <Badge key={cp._id} tone="blue">{cp.code} · {cp.name}</Badge>
                ))}
                {(b2bPromos?.flashSales || []).slice(0, 2).map((fs: { _id: string; name: string }) => (
                  <Badge key={fs._id} tone="amber">⚡ {fs.name}</Badge>
                ))}
              </div>
            </Card>
          )}
          <RoleAnalyticsPanel role="shopkeeper" />
        </div>
      )}

      {activeTab === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base">{t('shopkeeper:pos.title')}</h2>
              <Badge tone="green">{isHindi ? 'लाइव सर्वर सिंक' : 'LIVE SERVER SYNC'}</Badge>
            </div>
            <input
              placeholder={t('shopkeeper:pos.scanOrSearch')}
              value={posSearch}
              onChange={(e) => setPosSearch(e.target.value)}
              className="w-full px-3.5 py-2.5 border border-slate-300 rounded-xl text-sm"
            />
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 max-h-96 overflow-y-auto">
              {filteredPosProducts.map((p: { _id: string; name: string; packSize: string; sellingPricePaise: number; inventory?: { availableStock: number } }) => (
                <button
                  key={p._id}
                  type="button"
                  onClick={() => addToPos(p)}
                  className="text-left p-3 rounded-xl border border-slate-200 hover:border-blue-500 hover:bg-blue-50/40"
                >
                  <div className="text-xs font-bold text-slate-900 line-clamp-2">{p.name}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">{p.packSize} • {isHindi ? 'स्टॉक:' : 'Stock:'} {p.inventory?.availableStock ?? 0}</div>
                  <div className="text-sm font-black text-blue-700 mt-1">{formatINR(p.sellingPricePaise)}</div>
                </button>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-5 p-4 space-y-3">
            <h3 className="font-extrabold text-base">{isHindi ? 'वर्तमान POS बिल' : 'Current POS Bill'}</h3>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {posCart.map((item) => (
                <div key={item.productId} className="flex items-center justify-between text-xs bg-surface p-2 rounded-lg">
                  <span>{item.name} × {item.quantity}</span>
                  <span className="font-bold">{formatINR(item.sellingPricePaise * item.quantity)}</span>
                </div>
              ))}
            </div>
            <input
              placeholder={t('shopkeeper:pos.customerMobile')}
              maxLength={10}
              value={posCustomerMobile}
              onChange={(e) => setPosCustomerMobile(e.target.value.replace(/\D/g, ''))}
              className="w-full px-3 py-2 border border-slate-200 rounded-xl text-xs"
            />
            <div className="grid grid-cols-2 gap-2">
              <select
                value={posPaymentMode}
                onChange={(e) => setPosPaymentMode(e.target.value as typeof posPaymentMode)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs font-bold bg-white"
              >
                <option value="cash">{t('common:paymentModes.cash')}</option>
                <option value="upi">{t('common:paymentModes.upi')}</option>
                <option value="online">{t('common:paymentModes.card')}</option>
                <option value="shopkeeper_credit">{t('common:paymentModes.shopkeeper_credit')}</option>
              </select>
              <input
                type="number"
                placeholder={isHindi ? 'छूट (₹)' : 'Discount (₹)'}
                value={posDiscountRupees}
                onChange={(e) => setPosDiscountRupees(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs"
              />
            </div>
            <div className="flex justify-between font-black text-base pt-2 border-t">
              <span>{t('shopkeeper:pos.billTotal')}</span>
              <span>
                {formatINR(
                  Math.max(
                    0,
                    posCart.reduce((s, i) => s + i.sellingPricePaise * i.quantity, 0) - toPaiseInput(Number(posDiscountRupees || 0))
                  )
                )}
              </span>
            </div>
            <div className="flex gap-2">
              <Button className="flex-1" onClick={submitPosBill} disabled={posCart.length === 0}>
                {t('shopkeeper:pos.generateBill')}
              </Button>
              <Button variant="outline" onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
              </Button>
            </div>
            {lastBill && (
              <div className="p-2.5 rounded-xl bg-blue-50 text-xs font-bold text-blue-800">
                #{lastBill.billNumber} • {formatINR(lastBill.totalPaise)} ({lastBill.syncStatus})
              </div>
            )}
            <div className="pt-2 border-t">
              <p className="text-[11px] font-bold text-slate-400 uppercase mb-1">{t('shopkeeper:pos.recentBills')}</p>
              {posBills.slice(0, 4).map((b: { _id: string; billNumber: string; totalPaise: number; paymentMode: string }) => (
                <div key={b._id} className="flex justify-between text-xs py-1">
                  <span>{b.billNumber} ({b.paymentMode})</span>
                  <strong>{formatINR(b.totalPaise)}</strong>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'khata' && (
        <ShopkeeperCreditManagementPanel shop={shop} onNotify={setMsg} />
      )}

      {activeTab === 'orders' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">{t('shopkeeper:tabs.orders')}</h2>
          {orders.map((o: {
            _id: string;
            orderNumber: string;
            totalPaise: number;
            status: string;
            paymentMode: string;
            statusHistory?: Array<{ status: string; timestamp: string; note?: string }>;
            buyerId?: { fullName: string; mobile: string };
          }) => {
            const transitionMap: Record<string, Array<{ status: string; label: string; variant?: 'primary' | 'outline' | 'danger' }>> = {
              pending: [
                { status: 'confirmed', label: isHindi ? 'पुष्टि करें' : 'Confirm', variant: 'outline' },
                { status: 'accepted', label: t('common:actions.approve') },
                { status: 'rejected', label: t('common:actions.reject'), variant: 'danger' },
              ],
              confirmed: [
                { status: 'accepted', label: isHindi ? 'स्वीकार करें' : 'Accept' },
                { status: 'processing', label: isHindi ? 'प्रोसेसिंग' : 'Processing', variant: 'outline' },
                { status: 'packed', label: t('common:status.packed'), variant: 'outline' },
              ],
              accepted: [
                { status: 'processing', label: isHindi ? 'प्रोसेसिंग' : 'Start Processing', variant: 'outline' },
                { status: 'packed', label: t('common:status.packed') },
              ],
              processing: [
                { status: 'packed', label: t('common:status.packed') },
                { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
              ],
              packed: [
                { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
                { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                { status: 'delivered', label: t('common:status.delivered') },
              ],
              ready_for_pickup: [
                { status: 'dispatched', label: isHindi ? 'डिस्पैच' : 'Mark Dispatched', variant: 'outline' },
                { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                { status: 'delivered', label: t('common:status.delivered') },
              ],
              dispatched: [
                { status: 'out_for_delivery', label: isHindi ? 'डिलीवरी हेतु निकला' : 'Out for Delivery', variant: 'outline' },
                { status: 'delivered', label: t('common:status.delivered') },
              ],
              out_for_delivery: [
                { status: 'delivered', label: t('common:status.delivered') },
              ],
            };
            const validNext = transitionMap[o.status] || [];
            return (
              <Card key={o._id} className="p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="font-extrabold text-slate-900">{o.orderNumber} • {formatINR(o.totalPaise)}</div>
                    <div className="text-xs text-slate-500">{o.buyerId?.fullName} (+91 {o.buyerId?.mobile}) • {o.paymentMode}</div>
                  </div>
                  <StatusPill status={o.status} />
                </div>
                {o.statusHistory && o.statusHistory.length > 0 && (
                  <div className="flex flex-wrap gap-1.5 text-[11px] text-slate-500">
                    {o.statusHistory.map((h, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded bg-slate-50 border border-slate-200">
                        {h.status} ({formatDateIST(h.timestamp)})
                      </span>
                    ))}
                  </div>
                )}
                {validNext.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <input
                      value={orderNotes[o._id] || ''}
                      onChange={(e) => setOrderNotes({ ...orderNotes, [o._id]: e.target.value })}
                      placeholder={isHindi ? 'स्थिति नोट (वैकल्पिक)...' : 'Optional status note...'}
                      className="px-2.5 py-1.5 border rounded-xl text-xs min-w-[180px]"
                    />
                    {validNext.map((tr) => (
                      <Button
                        key={tr.status}
                        size="sm"
                        variant={tr.variant || 'primary'}
                        onClick={async () => {
                          try {
                            await api.patch(`/shopkeeper/orders/${o._id}/status`, {
                              status: tr.status,
                              ...(orderNotes[o._id]?.trim() ? { note: orderNotes[o._id].trim() } : {}),
                            });
                            setOrderNotes({ ...orderNotes, [o._id]: '' });
                            setMsg(`Order ${o.orderNumber} updated to ${tr.status.replace(/_/g, ' ')}`);
                            await qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] });
                          } catch (err) {
                            setMsg(getApiError(err));
                          }
                        }}
                      >
                        {tr.label}
                      </Button>
                    ))}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {activeTab === 'products' && (
        <div className="space-y-5">
          {/* Browse & Adopt from Admin Master Catalogue */}
          <Card className="p-5 border-blue-200 bg-gradient-to-r from-blue-50/60 to-white">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="font-extrabold text-base text-slate-900 flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-blue-600" />
                  {isHindi ? 'मास्टर कैटलॉग से उत्पाद चुनें' : 'Select from Admin Master Catalogue'}
                </h3>
                <p className="text-xs text-slate-500">
                  {isHindi
                    ? 'मास्टर उत्पाद चुनकर अपना स्टोर मूल्य व स्टॉक सेट करें — या नया उत्पाद स्वीकृति हेतु भेजें।'
                    : 'Pick a verified master product and set your store selling price & stock — or submit a missing product for Admin approval.'}
                </p>
              </div>
              <input
                value={masterSearch}
                onChange={(e) => setMasterSearch(e.target.value)}
                placeholder={isHindi ? 'नाम, SKU, ब्रांड खोजें...' : 'Search name, SKU, brand...'}
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-xl bg-white min-w-[220px]"
              />
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-56 overflow-y-auto pr-1">
              {masterCatalogue.slice(0, 12).map((mp: {
                _id: string;
                name: string;
                nameI18n?: { hi?: string };
                brand: string;
                sku: string;
                packSize: string;
                unit: string;
                suggestedMrpPaise: number;
                alreadyListed?: boolean;
              }) => (
                <div key={mp._id} className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <p className="font-bold text-slate-900 truncate">{localizeField(mp.name, mp.nameI18n, isHindi ? 'hi' : 'en')}</p>
                    <p className="text-[11px] text-slate-500 truncate">
                      {mp.brand} • {mp.packSize} • MRP {formatINR(mp.suggestedMrpPaise)}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={mp.alreadyListed ? 'outline' : 'primary'}
                    disabled={mp.alreadyListed}
                    onClick={() => {
                      setSelectedMaster(mp);
                      const mrpR = String(Math.round((mp.suggestedMrpPaise || 0) / 100));
                      setAdoptMrpRupees(mrpR);
                      setAdoptSellingRupees(String(Math.max(1, Math.round(((mp.suggestedMrpPaise || 0) * 0.92) / 100))));
                    }}
                  >
                    {mp.alreadyListed ? (isHindi ? 'जोड़ा गया' : 'Added') : isHindi ? 'चुनें' : 'Select'}
                  </Button>
                </div>
              ))}
            </div>

            {selectedMaster && (
              <form
                className="mt-3 p-3 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap items-end gap-2.5 text-xs"
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api.post('/shopkeeper/products', {
                      masterProductId: selectedMaster._id,
                      mrpPaise: toPaiseInput(Number(adoptMrpRupees)),
                      sellingPricePaise: toPaiseInput(Number(adoptSellingRupees)),
                      initialStock: Number(adoptStock || 0),
                    });
                    setSelectedMaster(null);
                    setMsg(isHindi ? 'मास्टर उत्पाद स्टोर में जोड़ा गया!' : 'Master product added to your store!');
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }),
                      qc.invalidateQueries({ queryKey: ['shopkeeper-master-catalogue'] }),
                    ]);
                  } catch (err) {
                    setMsg(getApiError(err));
                  }
                }}
              >
                <div className="font-bold text-blue-950 mr-2">
                  {localizeField(selectedMaster.name, selectedMaster.nameI18n, isHindi ? 'hi' : 'en')} ({selectedMaster.packSize})
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">{isHindi ? 'MRP ₹' : 'MRP ₹'}</label>
                  <input
                    required
                    type="number"
                    value={adoptMrpRupees}
                    onChange={(e) => setAdoptMrpRupees(e.target.value)}
                    className="w-24 px-2 py-1.5 border rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">{isHindi ? 'बिक्री मूल्य ₹' : 'Selling ₹'}</label>
                  <input
                    required
                    type="number"
                    value={adoptSellingRupees}
                    onChange={(e) => setAdoptSellingRupees(e.target.value)}
                    className="w-24 px-2 py-1.5 border rounded-lg bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-600">{isHindi ? 'प्रारंभिक स्टॉक' : 'Stock'}</label>
                  <input
                    required
                    type="number"
                    value={adoptStock}
                    onChange={(e) => setAdoptStock(e.target.value)}
                    className="w-20 px-2 py-1.5 border rounded-lg bg-white"
                  />
                </div>
                <Button type="submit" size="sm">
                  {isHindi ? 'स्टोर में जोड़ें' : 'Add to Store'}
                </Button>
                <Button type="button" size="sm" variant="ghost" onClick={() => setSelectedMaster(null)}>
                  {isHindi ? 'रद्द करें' : 'Cancel'}
                </Button>
              </form>
            )}
          </Card>

          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3 flex items-center gap-2"><Plus className="w-4 h-4" /> {isHindi ? 'खुदरा उत्पाद जोड़ें' : 'Add Retail Product'}</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/products', {
                    ...prodForm,
                    images: prodForm.imageUrl ? [prodForm.imageUrl] : [],
                    categoryId: prodForm.categoryId || categories[0]?._id,
                    mrpPaise: toPaiseInput(Number(prodForm.mrpRupees)),
                    sellingPricePaise: toPaiseInput(Number(prodForm.sellingRupees)),
                    initialStock: Number(prodForm.initialStock),
                  });
                  setMsg(isHindi ? 'खुदरा उत्पाद जोड़ा गया!' : 'Retail product added!');
                  await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
                } catch (err) { setMsg(getApiError(err)); }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <input required placeholder={isHindi ? 'उत्पाद का नाम' : 'Product Name'} value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder={isHindi ? 'ब्रांड' : 'Brand'} value={prodForm.brand} onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder={isHindi ? 'SKU (अद्वितीय)' : 'SKU (unique)'} value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                {categories.map((c: { _id: string; name: string }) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
              <input required type="number" placeholder="MRP (₹)" value={prodForm.mrpRupees} onChange={(e) => setProdForm({ ...prodForm, mrpRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder={isHindi ? 'बिक्री मूल्य (₹)' : 'Selling Price (₹)'} value={prodForm.sellingRupees} onChange={(e) => setProdForm({ ...prodForm, sellingRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-3">
                <ImageUploadInput
                  folder="kiranasetu/products"
                  value={prodForm.imageUrl}
                  onUploaded={(url) => setProdForm({ ...prodForm, imageUrl: url })}
                  label={isHindi ? 'उत्पाद चित्र अपलोड करें (Cloudinary)' : 'Upload Product Image (Cloudinary)'}
                />
              </div>
              <div className="sm:col-span-3 flex flex-wrap gap-2">
                <Button type="submit">{isHindi ? 'उत्पाद व स्टॉक जोड़ें' : 'Add Product & Stock'}</Button>
                <Button
                  type="button"
                  variant="outline"
                  onClick={async () => {
                    try {
                      await api.post('/shopkeeper/product-requests', {
                        name: prodForm.name,
                        brand: prodForm.brand,
                        sku: prodForm.sku?.trim() || `REQ-${Date.now().toString(36).toUpperCase()}`,
                        categoryId: prodForm.categoryId || categories[0]?._id,
                        unit: 'pack',
                        packSize: prodForm.packSize,
                        suggestedMrpPaise: toPaiseInput(Number(prodForm.mrpRupees)),
                        sellerPricePaise: toPaiseInput(Number(prodForm.sellingRupees)),
                        initialStock: Number(prodForm.initialStock || 0),
                        images: prodForm.imageUrl ? [prodForm.imageUrl] : [],
                      });
                      setMsg(isHindi ? 'नया मास्टर उत्पाद अनुरोध एडमिन को भेजा गया!' : 'New product approval request sent to Admin!');
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-product-requests'] });
                    } catch (err) {
                      setMsg(getApiError(err));
                    }
                  }}
                >
                  {isHindi ? 'एडमिन स्वीकृति हेतु नया उत्पाद भेजें' : 'Submit New Product Request to Admin'}
                </Button>
              </div>
            </form>
          </Card>

          {productRequests.length > 0 && (
            <Card className="p-4 space-y-2 text-xs">
              <h4 className="font-extrabold text-sm text-slate-900">
                {isHindi ? 'मेरी मास्टर उत्पाद अनुरोध स्थिति' : 'My Submitted Product Requests'} ({productRequests.length})
              </h4>
              <div className="space-y-1.5">
                {productRequests.map((reqItem: { _id: string; name: string; brand: string; packSize: string; status: string; rejectionReason?: string }) => (
                  <div key={reqItem._id} className="p-2.5 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-bold">{reqItem.name}</span> ({reqItem.brand} • {reqItem.packSize})
                      {reqItem.rejectionReason && (
                        <p className="text-rose-700 font-semibold">{reqItem.rejectionReason}</p>
                      )}
                    </div>
                    <Badge tone={reqItem.status === 'approved' ? 'green' : reqItem.status === 'rejected' ? 'red' : 'amber'}>
                      {reqItem.status}
                    </Badge>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {products.map((p: { _id: string; name: string; sku: string; sellingPricePaise: number; inventory?: { availableStock: number } }) => (
              <Card key={p._id} className="p-4 flex justify-between items-center text-sm">
                <div>
                  <div className="font-bold">{p.name}</div>
                  <div className="text-xs text-slate-500">{p.sku} • {isHindi ? 'उपलब्ध' : 'Avail'}: {p.inventory?.availableStock ?? 0}</div>
                </div>
                <strong className="text-blue-700">{formatINR(p.sellingPricePaise)}</strong>
              </Card>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">{isHindi ? 'इन्वेंट्री, बैच व कम-स्टॉक अलर्ट' : 'Inventory, Batches & Low-Stock Alerts'}</h2>
          {products.map((p: { _id: string; name: string; inventory?: { availableStock: number; reservedStock: number; totalStock: number; lowStockThreshold: number } }) => (
            <Card key={p._id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <div className="font-bold">{p.name}</div>
                <div className="text-xs text-slate-500">
                  {isHindi ? 'कुल' : 'Total'}: {p.inventory?.totalStock ?? 0} | {isHindi ? 'आरक्षित' : 'Reserved'}: {p.inventory?.reservedStock ?? 0} | {isHindi ? 'उपलब्ध' : 'Available'}: <strong>{p.inventory?.availableStock ?? 0}</strong>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={async () => { await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'stock_in', qty: 10 }); qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }); }}>
                  {isHindi ? '+10 स्टॉक जोड़ें' : '+10 Stock In'}
                </Button>
                <Button size="sm" variant="outline" onClick={async () => { await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'damaged', qty: 1 }); qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }); }}>
                  {isHindi ? '-1 क्षतिग्रस्त' : '-1 Damaged'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'support' && (
        <PortalSupportDisputePanel portalRole="retailer" onNotify={setMsg} />
      )}

      {activeTab === 'settings' && shop && (
        <div className="space-y-5">
          <ShopStorefrontSettingsPanel
            shop={shop}
            isHindi={isHindi}
            onSaved={() => {
              qc.invalidateQueries({ queryKey: ['shopkeeper-shop'] });
              qc.invalidateQueries({ queryKey: ['stores-directory'] });
              qc.invalidateQueries({ queryKey: ['shops'] });
              setMsg(isHindi ? 'दुकान की जानकारी और डिस्कवरी सेटिंग्स सहेजी गईं!' : 'Store profile & discovery settings saved!');
            }}
            onError={(err) => setMsg(err)}
          />
          <AssignedAgreementsPanel onNotify={setMsg} />
        </div>
      )}
    </DashboardShell>
  );
}

interface ShopProfileSettingsProps {
  shop: {
    _id: string;
    name: string;
    description?: string;
    shopPhotoUrl?: string;
    bannerImage?: string;
    address: string;
    areaName?: string;
    city?: string;
    pincode: string;
    serviceablePincodes?: string[];
    estimatedDeliveryMins?: number;
    minOrderPaise?: number;
    deliveryFeePaise?: number;
    freeDeliveryAbovePaise?: number;
    operatingHours?: { open: string; close: string };
    isOpen?: boolean;
    temporarilyClosed?: boolean;
    closureReason?: string;
    acceptingOrders?: boolean;
    deliveryAvailable?: boolean;
    pickupAvailable?: boolean;
    discoveryVisible?: boolean;
    showPublicContact?: boolean;
  };
  isHindi: boolean;
  onSaved: () => void;
  onError: (msg: string) => void;
}

function ShopStorefrontSettingsPanel({ shop, isHindi, onSaved, onError }: ShopProfileSettingsProps) {
  const [saving, setSaving] = useState(false);
  const [uploadingField, setUploadingField] = useState<'shopPhotoUrl' | 'bannerImage' | null>(null);
  const [form, setForm] = useState({
    name: shop.name || '',
    description: shop.description || '',
    shopPhotoUrl: shop.shopPhotoUrl || '',
    bannerImage: shop.bannerImage || '',
    address: shop.address || '',
    areaName: shop.areaName || '',
    city: shop.city || 'Bhopal',
    pincode: shop.pincode || '462001',
    pincodesCsv: (shop.serviceablePincodes || [shop.pincode]).join(', '),
    estimatedDeliveryMins: String(shop.estimatedDeliveryMins ?? 25),
    minOrderRupees: String(Math.round((shop.minOrderPaise ?? 0) / 100)),
    deliveryFeeRupees: String(Math.round((shop.deliveryFeePaise ?? 0) / 100)),
    freeDeliveryAboveRupees: String(Math.round((shop.freeDeliveryAbovePaise ?? 49900) / 100)),
    openTime: shop.operatingHours?.open || '07:00',
    closeTime: shop.operatingHours?.close || '22:00',
    isOpen: shop.isOpen !== false,
    temporarilyClosed: Boolean(shop.temporarilyClosed),
    closureReason: shop.closureReason || '',
    acceptingOrders: shop.acceptingOrders !== false,
    deliveryAvailable: shop.deliveryAvailable !== false,
    pickupAvailable: shop.pickupAvailable !== false,
    discoveryVisible: shop.discoveryVisible !== false,
    showPublicContact: Boolean(shop.showPublicContact),
  });

  const handleUploadImage = async (field: 'shopPhotoUrl' | 'bannerImage', file?: File) => {
    if (!file) return;
    setUploadingField(field);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/shopkeeper/shop/media', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      const url = res.data?.data?.url as string;
      if (url) setForm((p) => ({ ...p, [field]: url }));
    } catch (e) {
      onError(getApiError(e));
    } finally {
      setUploadingField(null);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const pins = form.pincodesCsv
      .split(/[\s,]+/)
      .map((x) => x.trim())
      .filter((x) => /^\d{6}$/.test(x));
    if (pins.length === 0) {
      onError(isHindi ? 'कम से कम एक वैध 6-अंकीय पिनकोड आवश्यक है' : 'At least one valid 6-digit serviceable PIN code is required');
      return;
    }
    setSaving(true);
    try {
      await api.patch('/shopkeeper/shop', {
        name: form.name.trim(),
        description: form.description.trim(),
        shopPhotoUrl: form.shopPhotoUrl.trim(),
        bannerImage: form.bannerImage.trim(),
        address: form.address.trim(),
        areaName: form.areaName.trim(),
        city: form.city.trim(),
        pincode: form.pincode.trim(),
        serviceablePincodes: Array.from(new Set(pins)),
        estimatedDeliveryMins: Math.max(5, Math.min(240, Number(form.estimatedDeliveryMins) || 25)),
        minOrderPaise: Math.max(0, Math.round((Number(form.minOrderRupees) || 0) * 100)),
        deliveryFeePaise: Math.max(0, Math.round((Number(form.deliveryFeeRupees) || 0) * 100)),
        freeDeliveryAbovePaise: Math.max(0, Math.round((Number(form.freeDeliveryAboveRupees) || 0) * 100)),
        operatingHours: { open: form.openTime, close: form.closeTime },
        isOpen: form.temporarilyClosed ? false : form.isOpen,
        temporarilyClosed: form.temporarilyClosed,
        closureReason: form.closureReason.trim(),
        acceptingOrders: form.acceptingOrders,
        deliveryAvailable: form.deliveryAvailable,
        pickupAvailable: form.pickupAvailable,
        discoveryVisible: form.discoveryVisible,
        showPublicContact: form.showPublicContact,
      });
      onSaved();
    } catch (err) {
      onError(getApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="p-6">
      <form onSubmit={handleSave} className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {isHindi ? 'दुकान प्रोफ़ाइल और ग्राहक डिस्कवरी सेटिंग्स' : 'Store Profile, Serviceability & Customer Discovery'}
            </h2>
            <p className="text-xs text-slate-500">
              {isHindi ? 'यहाँ किए गए बदलाव ग्राहक पैनल पर तुरंत लाइव दिखते हैं।' : 'Changes sync in real time to customer Store Discovery & Cart.'}
            </p>
          </div>
          <Button
            type="button"
            variant={form.isOpen && !form.temporarilyClosed ? 'primary' : 'danger'}
            size="sm"
            onClick={() =>
              setForm((p) => ({
                ...p,
                isOpen: !p.isOpen,
                temporarilyClosed: p.isOpen ? true : false,
              }))
            }
          >
            {form.isOpen && !form.temporarilyClosed
              ? isHindi ? 'स्थिति: खुला (बंद करने हेतु क्लिक करें)' : 'Store Status: OPEN'
              : isHindi ? 'स्थिति: अस्थायी बंद' : 'Store Status: CLOSED'}
          </Button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'स्टोर का नाम' : 'Store Name'}</label>
            <input required value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'सेवा पिनकोड (कॉमा से अलग)' : 'Serviceable PIN Codes'}</label>
            <input required value={form.pincodesCsv} onChange={(e) => setForm((p) => ({ ...p, pincodesCsv: e.target.value }))} placeholder="462001, 462003" className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
          </div>
          <div className="md:col-span-2">
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'विवरण' : 'Store Description'}</label>
            <textarea rows={2} value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पूरा पता' : 'Store Address'}</label>
            <input required value={form.address} onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'क्षेत्र / लोकैलिटी' : 'Area / Locality'}</label>
              <input value={form.areaName} onChange={(e) => setForm((p) => ({ ...p, areaName: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'शहर' : 'City'}</label>
              <input value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'डिलीवरी शुल्क (₹)' : 'Delivery Fee (₹)'}</label>
              <input type="number" min={0} value={form.deliveryFeeRupees} onChange={(e) => setForm((p) => ({ ...p, deliveryFeeRupees: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'न्यूनतम ऑर्डर (₹)' : 'Min Order (₹)'}</label>
              <input type="number" min={0} value={form.minOrderRupees} onChange={(e) => setForm((p) => ({ ...p, minOrderRupees: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'मुफ़्त डिलीवरी न्यूनतम (₹)' : 'Free Delivery Above (₹)'}</label>
              <input type="number" min={0} value={form.freeDeliveryAboveRupees} onChange={(e) => setForm((p) => ({ ...p, freeDeliveryAboveRupees: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अनुमानित डिलीवरी (मिनट)' : 'Est. Delivery (mins)'}</label>
              <input type="number" min={5} max={240} value={form.estimatedDeliveryMins} onChange={(e) => setForm((p) => ({ ...p, estimatedDeliveryMins: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'खुलने का समय' : 'Opens At'}</label>
              <input type="time" value={form.openTime} onChange={(e) => setForm((p) => ({ ...p, openTime: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'बंद होने का समय' : 'Closes At'}</label>
              <input type="time" value={form.closeTime} onChange={(e) => setForm((p) => ({ ...p, closeTime: e.target.value }))} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
            </div>
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'अस्थायी बंद होने का कारण' : 'Temporary Closure Reason (optional)'}</label>
            <input value={form.closureReason} onChange={(e) => setForm((p) => ({ ...p, closureReason: e.target.value }))} placeholder={isHindi ? 'उदा. स्टॉक मिलान' : 'e.g. Inventory restocking'} className="w-full px-3 py-2 border border-slate-200 rounded-xl" />
          </div>

          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'दुकान लोगो अपलोड' : 'Store Logo Upload / URL'}</label>
            <div className="flex gap-2">
              <input value={form.shopPhotoUrl} onChange={(e) => setForm((p) => ({ ...p, shopPhotoUrl: e.target.value }))} className="flex-1 px-3 py-2 border border-slate-200 rounded-xl" />
              <label className="px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-bold cursor-pointer hover:bg-slate-100 shrink-0">
                {uploadingField === 'shopPhotoUrl' ? '...' : isHindi ? 'अपलोड' : 'Upload'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUploadImage('shopPhotoUrl', e.target.files?.[0])} />
              </label>
            </div>
          </div>
          <div>
            <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'कवर इमेज अपलोड' : 'Cover Banner Upload / URL'}</label>
            <div className="flex gap-2">
              <input value={form.bannerImage} onChange={(e) => setForm((p) => ({ ...p, bannerImage: e.target.value }))} className="flex-1 px-3 py-2 border border-slate-200 rounded-xl" />
              <label className="px-3 py-2 rounded-xl border border-slate-300 bg-slate-50 font-bold cursor-pointer hover:bg-slate-100 shrink-0">
                {uploadingField === 'bannerImage' ? '...' : isHindi ? 'अपलोड' : 'Upload'}
                <input type="file" accept="image/*" className="hidden" onChange={(e) => void handleUploadImage('bannerImage', e.target.files?.[0])} />
              </label>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap gap-4 pt-2 border-t border-slate-100 text-xs font-semibold text-slate-700">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={form.acceptingOrders} onChange={(e) => setForm((p) => ({ ...p, acceptingOrders: e.target.checked }))} />
            {isHindi ? 'नए ऑर्डर स्वीकार करें' : 'Accepting New Orders'}
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={form.deliveryAvailable} onChange={(e) => setForm((p) => ({ ...p, deliveryAvailable: e.target.checked }))} />
            {isHindi ? 'होम डिलीवरी उपलब्ध' : 'Delivery Available'}
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={form.pickupAvailable} onChange={(e) => setForm((p) => ({ ...p, pickupAvailable: e.target.checked }))} />
            {isHindi ? 'स्टोर पिकअप उपलब्ध' : 'Store Pickup Available'}
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={form.discoveryVisible} onChange={(e) => setForm((p) => ({ ...p, discoveryVisible: e.target.checked }))} />
            {isHindi ? 'ग्राहक डिस्कवरी में दिखाएँ' : 'Visible in Customer Discovery'}
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input type="checkbox" checked={form.showPublicContact} onChange={(e) => setForm((p) => ({ ...p, showPublicContact: e.target.checked }))} />
            {isHindi ? 'सार्वजनिक संपर्क नंबर दिखाएँ' : 'Display Public Contact Info'}
          </label>
        </div>

        <div className="flex justify-end">
          <Button type="submit" disabled={saving}>
            {saving ? (isHindi ? 'सहेजा जा रहा है...' : 'Saving...') : isHindi ? 'स्टोर सेटिंग्स सहेजें' : 'Save Storefront Settings'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
