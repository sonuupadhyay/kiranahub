import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BarChart3,
  BookOpenCheck,
  Boxes,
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

export function ShopkeeperDashboard() {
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

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Dashboard & Reports', icon: <Home className="w-4 h-4" /> },
    { id: 'pos', label: 'POS Billing', icon: <Receipt className="w-4 h-4" /> },
    { id: 'khata', label: 'Digital Khata & Credit', icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'orders', label: 'B2C Orders', icon: <Package className="w-4 h-4" />, badge: orders.filter((o: { status: string }) => o.status === 'pending').length },
    { id: 'products', label: 'Products & Pricing', icon: <Tag className="w-4 h-4" /> },
    { id: 'inventory', label: 'Inventory & Batches', icon: <Boxes className="w-4 h-4" />, badge: alerts?.lowStock?.length },
    { id: 'settings', label: 'Shop Settings', icon: <Settings className="w-4 h-4" /> },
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
      title={shop?.name || 'Retail Shopkeeper'}
      subtitle={`Pincodes: ${shop?.serviceablePincodes?.join(', ') || '462001'}`}
      roleBadge="RETAIL SHOPKEEPER"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Online Sales" value={formatINR(reports?.onlineSalesPaise)} subtext={`${reports?.onlineOrdersCount || 0} orders`} icon={<Package className="w-5 h-5" />} />
            <StatCard label="POS Counter Sales" value={formatINR(reports?.posSalesPaise)} subtext={`${reports?.posBillsCount || 0} bills`} tone="blue" icon={<Receipt className="w-5 h-5" />} />
            <StatCard label="Khata Outstanding" value={formatINR(reports?.khataOutstandingPaise)} subtext={`${reports?.creditCustomersCount || 0} credit buyers`} tone="amber" icon={<BookOpenCheck className="w-5 h-5" />} />
            <StatCard label="Low Stock Alerts" value={alerts?.lowStock?.length || 0} tone="slate" icon={<AlertTriangle className="w-5 h-5" />} />
          </div>
          <Card className="p-5">
            <h2 className="text-base font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" /> Quick Actions
            </h2>
            <div className="flex flex-wrap gap-3">
              <Button onClick={() => setActiveTab('pos')}>Open POS Counter</Button>
              <Button variant="outline" onClick={() => setActiveTab('khata')}>Manage Digital Khata</Button>
              <Button variant="secondary" onClick={() => setActiveTab('orders')}>Process Online Orders</Button>
            </div>
          </Card>
          <RoleAnalyticsPanel role="shopkeeper" />
        </div>
      )}

      {activeTab === 'pos' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <Card className="lg:col-span-7 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-extrabold text-base">POS Product & Barcode Scanner</h2>
              <Badge tone="green">LIVE SERVER SYNC</Badge>
            </div>
            <input
              placeholder="Scan barcode or search product name / SKU..."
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
                  <div className="text-[11px] text-slate-500 mt-0.5">{p.packSize} • Stock: {p.inventory?.availableStock ?? 0}</div>
                  <div className="text-sm font-black text-blue-700 mt-1">{formatINR(p.sellingPricePaise)}</div>
                </button>
              ))}
            </div>
          </Card>

          <Card className="lg:col-span-5 p-4 space-y-3">
            <h3 className="font-extrabold text-base">Current POS Bill</h3>
            <div className="space-y-2 max-h-48 overflow-y-auto">
              {posCart.map((item) => (
                <div key={item.productId} className="flex items-center justify-between text-xs bg-surface p-2 rounded-lg">
                  <span>{item.name} × {item.quantity}</span>
                  <span className="font-bold">{formatINR(item.sellingPricePaise * item.quantity)}</span>
                </div>
              ))}
            </div>
            <input
              placeholder="Customer Mobile (Required for Khata)"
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
                <option value="cash">Cash</option>
                <option value="upi">UPI</option>
                <option value="online">Online Card</option>
                <option value="shopkeeper_credit">Shopkeeper Khata Credit</option>
              </select>
              <input
                type="number"
                placeholder="Discount (₹)"
                value={posDiscountRupees}
                onChange={(e) => setPosDiscountRupees(e.target.value)}
                className="px-3 py-2 border border-slate-200 rounded-xl text-xs"
              />
            </div>
            <div className="flex justify-between font-black text-base pt-2 border-t">
              <span>Bill Total</span>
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
                Generate & Sync Bill
              </Button>
              <Button variant="outline" onClick={() => window.print()}>
                <Printer className="w-4 h-4" />
              </Button>
            </div>
            {lastBill && (
              <div className="p-2.5 rounded-xl bg-blue-50 text-xs font-bold text-blue-800">
                Synced Bill #{lastBill.billNumber} • {formatINR(lastBill.totalPaise)} ({lastBill.syncStatus})
              </div>
            )}
            <div className="pt-2 border-t">
              <p className="text-[11px] font-bold text-slate-400 uppercase mb-1">Recent POS Bills</p>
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
              <Users className="w-4 h-4 text-blue-600" /> Approve Customer Digital Khata Limit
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
                placeholder="Customer Mobile (e.g. 9826000001)"
                value={khataForm.customerMobile}
                onChange={(e) => setKhataForm({ ...khataForm, customerMobile: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm"
              />
              <input
                required
                type="number"
                placeholder="Limit (₹)"
                value={khataForm.creditLimitRupees}
                onChange={(e) => setKhataForm({ ...khataForm, creditLimitRupees: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm"
              />
              <select
                value={khataForm.durationDays}
                onChange={(e) => setKhataForm({ ...khataForm, durationDays: e.target.value })}
                className="px-3 py-2 border rounded-xl text-sm bg-white"
              >
                <option value="7">7 Days</option>
                <option value="15">15 Days</option>
                <option value="30">30 Days</option>
              </select>
              <Button type="submit">Approve Credit</Button>
            </form>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {khataAccounts.map((a: { _id: string; customerId?: { fullName: string; mobile: string }; creditLimitPaise: number; outstandingPaise: number; status: string; durationDays: number }) => (
              <Card key={a._id} className="p-4 space-y-3">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-extrabold text-slate-900">{a.customerId?.fullName}</h4>
                    <p className="text-xs text-slate-500">+91 {a.customerId?.mobile} • {a.durationDays} days</p>
                  </div>
                  <StatusPill status={a.status} />
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs bg-surface p-2.5 rounded-xl">
                  <div>Limit: <strong>{formatINR(a.creditLimitPaise)}</strong></div>
                  <div>Due: <strong className="text-rose-600">{formatINR(a.outstandingPaise)}</strong></div>
                  <div>Left: <strong className="text-blue-700">{formatINR(a.creditLimitPaise - a.outstandingPaise)}</strong></div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <input
                    type="number"
                    placeholder="₹ Amount"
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
                    + Credit Sale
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
                    Record Repay
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelectedKhataId(a._id)}>Ledger</Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.patch(`/shopkeeper/khata/accounts/${a._id}/status`, { status: a.status === 'active' ? 'blocked' : 'active' });
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                    }}
                  >
                    {a.status === 'active' ? 'Block' : 'Unblock'}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={async () => { await api.post(`/shopkeeper/khata/accounts/${a._id}/remind`); setMsg('Payment reminder sent!'); }}>
                    Remind
                  </Button>
                </div>
              </Card>
            ))}
          </div>

          {selectedLedger && (
            <Card className="p-5 space-y-2">
              <h3 className="font-extrabold text-sm">Ledger Statement — {selectedLedger.account?.customerId?.fullName}</h3>
              {selectedLedger.entries.map((e: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; notes?: string; createdAt: string }) => (
                <div key={e._id} className="flex items-center justify-between text-xs py-2 border-b">
                  <div>
                    <strong>{e.transactionRef}</strong> ({e.type}) — {e.notes}
                    <div className="text-slate-400">{formatDateIST(e.createdAt)}</div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-bold">{formatINR(e.amountPaise)} → Bal {formatINR(e.balanceAfterPaise)}</span>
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
                        Reverse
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
          <h2 className="text-lg font-extrabold text-slate-900">Incoming B2C Orders</h2>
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
                    <Button size="sm" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'accepted' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>Accept</Button>
                    <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'rejected' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>Reject</Button>
                  </>
                )}
                {['accepted', 'confirmed', 'processing'].includes(o.status) && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'packed' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>Mark Packed</Button>
                )}
                {o.status === 'packed' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/shopkeeper/orders/${o._id}/status`, { status: 'delivered' }); qc.invalidateQueries({ queryKey: ['shopkeeper-orders'] }); }}>Mark Delivered</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'products' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3 flex items-center gap-2"><Plus className="w-4 h-4" /> Add Retail Product</h3>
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
                  setMsg('Retail product added!');
                  await qc.invalidateQueries({ queryKey: ['shopkeeper-products'] });
                } catch (err) { setMsg(getApiError(err)); }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <input required placeholder="Product Name" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="Brand" value={prodForm.brand} onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="SKU (unique)" value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <select value={prodForm.categoryId} onChange={(e) => setProdForm({ ...prodForm, categoryId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                {categories.map((c: { _id: string; name: string }) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
              <input required type="number" placeholder="MRP (₹)" value={prodForm.mrpRupees} onChange={(e) => setProdForm({ ...prodForm, mrpRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="Selling Price (₹)" value={prodForm.sellingRupees} onChange={(e) => setProdForm({ ...prodForm, sellingRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-3">
                <ImageUploadInput
                  folder="kiranasetu/products"
                  value={prodForm.imageUrl}
                  onUploaded={(url) => setProdForm({ ...prodForm, imageUrl: url })}
                  label="Upload Product Image (Cloudinary)"
                />
              </div>
              <Button type="submit" className="sm:col-span-3">Add Product & Stock</Button>
            </form>
          </Card>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {products.map((p: { _id: string; name: string; sku: string; sellingPricePaise: number; inventory?: { availableStock: number } }) => (
              <Card key={p._id} className="p-4 flex justify-between items-center text-sm">
                <div>
                  <div className="font-bold">{p.name}</div>
                  <div className="text-xs text-slate-500">{p.sku} • Avail: {p.inventory?.availableStock ?? 0}</div>
                </div>
                <strong className="text-blue-700">{formatINR(p.sellingPricePaise)}</strong>
              </Card>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'inventory' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">Inventory, Batches & Low-Stock Alerts</h2>
          {products.map((p: { _id: string; name: string; inventory?: { availableStock: number; reservedStock: number; totalStock: number; lowStockThreshold: number } }) => (
            <Card key={p._id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-sm">
              <div>
                <div className="font-bold">{p.name}</div>
                <div className="text-xs text-slate-500">
                  Total: {p.inventory?.totalStock ?? 0} | Reserved: {p.inventory?.reservedStock ?? 0} | Available: <strong>{p.inventory?.availableStock ?? 0}</strong>
                </div>
              </div>
              <div className="flex gap-2">
                <Button size="sm" onClick={async () => { await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'stock_in', qty: 10 }); qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }); }}>
                  +10 Stock In
                </Button>
                <Button size="sm" variant="outline" onClick={async () => { await api.post('/shopkeeper/inventory/adjust', { productId: p._id, type: 'damaged', qty: 1 }); qc.invalidateQueries({ queryKey: ['shopkeeper-products'] }); }}>
                  -1 Damaged
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'settings' && shop && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-extrabold">Store Settings — {shop.name}</h2>
          <p className="text-xs text-slate-600">Serviceable Pincodes: {shop.serviceablePincodes?.join(', ')}</p>
          <div className="flex gap-3">
            <Button
              onClick={async () => {
                await api.patch('/shopkeeper/shop', { isOpen: !shop.isOpen });
                qc.invalidateQueries({ queryKey: ['shopkeeper-shop'] });
              }}
            >
              Toggle Store Status (Currently {shop.isOpen ? 'OPEN' : 'CLOSED'})
            </Button>
          </div>
        </Card>
      )}
    </DashboardShell>
  );
}
