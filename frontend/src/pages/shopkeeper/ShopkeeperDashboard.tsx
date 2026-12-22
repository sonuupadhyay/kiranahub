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
  Users,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';
import { useLanguage } from '../../hooks/useLanguage';
import { localizeField } from '../../i18n/helpers';
import { AssignedAgreementsPanel } from '../../components/AssignedAgreementsPanel';
import { PortalSupportDisputePanel } from '../../components/PortalSupportDisputePanel';

export function ShopkeeperDashboard() {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [msg, setMsg] = useState('');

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

  // Khata Form
  const [khataForm, setKhataForm] = useState({ customerMobile: '', creditLimitRupees: '5000', durationDays: '15' });
  const [selectedKhataId, setSelectedKhataId] = useState('');
  const [khataAmountRupees, setKhataAmountRupees] = useState('');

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
  const { data: khataData } = useQuery({
    queryKey: ['shopkeeper-khata'],
    queryFn: async () => (await api.get('/shopkeeper/khata/accounts')).data.data,
  });
  const { data: selectedLedger } = useQuery({
    queryKey: ['shopkeeper-ledger', selectedKhataId],
    queryFn: async () => (await api.get(`/shopkeeper/khata/accounts/${selectedKhataId}/ledger`)).data.data,
    enabled: Boolean(selectedKhataId),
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

  const khataAccounts = khataData?.accounts || [];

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
        <div className="space-y-5">
          <Card className="p-5">
            <h2 className="text-base font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" /> {t('shopkeeper:khata.title')}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/khata/accounts', {
                    customerMobile: khataForm.customerMobile,
                    creditLimitPaise: toPaiseInput(Number(khataForm.creditLimitRupees)),
                    durationDays: Number(khataForm.durationDays),
                  });
                  setMsg('Khata credit account configured for customer!');
                  await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                } catch (err) {
                  setMsg(getApiError(err));
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3"
            >
              <input
                required
                maxLength={10}
                placeholder={isHindi ? 'ग्राहक मोबाइल (जैसे 9826000001)' : 'Customer Mobile (e.g. 9826000001)'}
                value={khataForm.customerMobile}
                onChange={(e) => setKhataForm({ ...khataForm, customerMobile: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm"
              />
              <input
                required
                type="number"
                placeholder={isHindi ? 'सीमा (₹)' : 'Limit (₹)'}
                value={khataForm.creditLimitRupees}
                onChange={(e) => setKhataForm({ ...khataForm, creditLimitRupees: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm"
              />
              <select
                value={khataForm.durationDays}
                onChange={(e) => setKhataForm({ ...khataForm, durationDays: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm bg-white"
              >
                <option value="7">{isHindi ? '7 दिन' : '7 Days'}</option>
                <option value="15">{isHindi ? '15 दिन' : '15 Days'}</option>
                <option value="30">{isHindi ? '30 दिन' : '30 Days'}</option>
              </select>
              <Button type="submit">{t('shopkeeper:khata.approveCredit')}</Button>
            </form>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {khataAccounts.map((a: { _id: string; customerId?: { fullName: string; mobile: string }; creditLimitPaise: number; outstandingPaise: number; status: string; durationDays: number }) => (
              <Card key={a._id} className="p-4 space-y-3">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-extrabold text-slate-900">{a.customerId?.fullName}</h4>
                    <p className="text-xs text-slate-500">+91 {a.customerId?.mobile} • {a.durationDays} {isHindi ? 'दिन' : 'days'}</p>
                  </div>
                  <StatusPill status={a.status} />
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs bg-surface p-2.5 rounded-xl">
                  <div>{t('shopkeeper:khata.limit')}: <strong>{formatINR(a.creditLimitPaise)}</strong></div>
                  <div>{t('shopkeeper:khata.outstanding')}: <strong className="text-rose-600">{formatINR(a.outstandingPaise)}</strong></div>
                  <div>{t('shopkeeper:khata.available')}: <strong className="text-blue-700">{formatINR(a.creditLimitPaise - a.outstandingPaise)}</strong></div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="number"
                    placeholder={isHindi ? '₹ राशि' : '₹ Amount'}
                    value={khataAmountRupees}
                    onChange={(e) => setKhataAmountRupees(e.target.value)}
                    className="w-28 px-2.5 py-1.5 border rounded-lg text-xs"
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/shopkeeper/khata/accounts/${a._id}/credit-sale`, { amountPaise: toPaiseInput(Number(khataAmountRupees)) });
                        await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                      } catch (err) { setMsg(getApiError(err)); }
                    }}
                  >
                    + {t('shopkeeper:khata.creditSale')}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await api.post(`/shopkeeper/khata/accounts/${a._id}/repay`, { amountPaise: toPaiseInput(Number(khataAmountRupees)), paymentMethod: 'cash' });
                        await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                      } catch (err) { setMsg(getApiError(err)); }
                    }}
                  >
                    {t('shopkeeper:khata.repayment')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedKhataId(a._id)}>{t('shopkeeper:khata.ledger')}</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.patch(`/shopkeeper/khata/accounts/${a._id}/status`, { status: a.status === 'active' ? 'blocked' : 'active' });
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                    }}
                  >
                    {a.status === 'active' ? t('shopkeeper:khata.block') : t('shopkeeper:khata.unblock')}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={async () => { await api.post(`/shopkeeper/khata/accounts/${a._id}/remind`); setMsg(isHindi ? 'भुगतान रिमाइंडर भेजा गया!' : 'Payment reminder sent!'); }}>
                    {t('shopkeeper:khata.remind')}
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {selectedLedger && (
            <Card className="p-5 space-y-2">
              <h3 className="font-extrabold text-sm">{t('shopkeeper:khata.ledger')} — {selectedLedger.account?.customerId?.fullName}</h3>
              {selectedLedger.entries.map((e: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; notes?: string; createdAt: string }) => (
                <div key={e._id} className="flex items-center justify-between text-xs py-2 border-b">
                  <div>
                    <strong>{e.transactionRef}</strong> ({e.type}) — {e.notes}
                    <div className="text-slate-400">{formatDateIST(e.createdAt)}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold">{formatINR(e.amountPaise)} → {isHindi ? 'शेष' : 'Bal'} {formatINR(e.balanceAfterPaise)}</span>
                    {e.type !== 'reversal' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => {
                          try {
                            await api.post(`/shopkeeper/khata/transactions/${e.transactionRef}/reverse`, { reason: 'Shopkeeper correction entry' });
                            await qc.invalidateQueries({ queryKey: ['shopkeeper-ledger', selectedKhataId] });
                            await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                          } catch (err) { setMsg(getApiError(err)); }
                        }}
                      >
                        {isHindi ? 'वापस करें' : 'Reverse'}
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">{t('shopkeeper:tabs.orders')}</h2>
          {orders.map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; paymentMode: string; buyerId?: { fullName: string; mobile: string } }) => (
            <Card key={o._id} className="p-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-extrabold text-slate-900">{o.orderNumber} • {formatINR(o.totalPaise)}</div>
                <div className="text-xs text-slate-500">{o.buyerId?.fullName} (+91 {o.buyerId?.mobile}) • {o.paymentMode}</div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <StatusPill status={o.status} />
                {o.status === 'pending' && (
                  <>
                    <Button size="sm" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'accepted' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>{t('common:actions.approve')}</Button>
                    <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'rejected' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>{t('common:actions.reject')}</Button>
                  </>
                )}
                {['accepted', 'confirmed', 'processing'].includes(o.status) && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'packed' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>{t('common:status.packed')}</Button>
                )}
                {o.status === 'packed' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'delivered' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>{t('common:status.delivered')}</Button>
                )}
              </div>
            </Card>
          ))}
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
          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-extrabold">{t('shopkeeper:tabs.profile')} — {shop.name}</h2>
            <p className="text-xs text-slate-600">{t('common:pincode.serviceableTitle')}: {shop.serviceablePincodes?.join(', ')}</p>
            <div className="flex gap-3">
              <Button
                onClick={async () => {
                  await api.patch('/shopkeeper/shop', { isOpen: !shop.isOpen });
                  qc.invalidateQueries({ queryKey: ['shopkeeper-shop'] });
                }}
              >
                {isHindi
                  ? `स्टोर स्थिति बदलें (वर्तमान: ${shop.isOpen ? 'खुला' : 'बंद'})`
                  : `Toggle Store Status (Currently ${shop.isOpen ? 'OPEN' : 'CLOSED'})`}
              </Button>
            </div>
          </Card>
          <AssignedAgreementsPanel onNotify={setMsg} />
        </div>
      )}
    </DashboardShell>
  );
}
