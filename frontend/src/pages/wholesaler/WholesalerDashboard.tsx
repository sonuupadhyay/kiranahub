import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, FileSpreadsheet, Home, Landmark, Package, Shield, Tag } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';

export function WholesalerDashboard() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [msg, setMsg] = useState('');

  const [prodForm, setProdForm] = useState({ name: '', brand: '', sku: '', packSize: '25 KG Bag', mrpRupees: '2000', wholesaleRupees: '1750', bulkRupees: '1650', moq: '5', imageUrl: '' });
  const [contractForm, setContractForm] = useState({ buyerMobile: '9828000001', productId: '', contractRupees: '1600' });
  const [quotePrices, setQuotePrices] = useState<Record<string, string>>({});

  const { data: profile } = useQuery({
    queryKey: ['ws-profile'],
    queryFn: async () => (await api.get('/b2b/wholesaler/profile')).data.data,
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

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" /> },
    { id: 'orders', label: 'Business Orders', icon: <Package className="w-4 h-4" />, badge: orders.length },
    { id: 'products', label: 'Wholesale Catalogue & Slabs', icon: <Tag className="w-4 h-4" /> },
    { id: 'contracts', label: 'Buyer Contract Pricing', icon: <Shield className="w-4 h-4" /> },
    { id: 'rfqs', label: 'RFQs & Quotations', icon: <FileSpreadsheet className="w-4 h-4" />, badge: rfqs.length },
    { id: 'supplier_credit', label: 'Supplier Credit & Ledger', icon: <Landmark className="w-4 h-4" /> },
    { id: 'profile', label: 'Company Profile', icon: <Building2 className="w-4 h-4" /> },
  ];

  const supAccounts = supCredit?.accounts || [];

  return (
    <DashboardShell
      title={profile?.companyName || 'Wholesaler'}
      subtitle={`${profile?.category || 'Distributor'} • Dispatch ${profile?.dispatchTimeHours || 24}h`}
      roleBadge="WHOLESALER / DISTRIBUTOR"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="B2B Orders" value={orders.length} icon={<Package className="w-5 h-5" />} />
            <StatCard label="Wholesale SKUs" value={products.length} tone="blue" icon={<Tag className="w-5 h-5" />} />
            <StatCard label="Open RFQs" value={rfqs.length} icon={<FileSpreadsheet className="w-5 h-5" />} />
            <StatCard label="Credit Accounts" value={supAccounts.length} tone="amber" icon={<Landmark className="w-5 h-5" />} />
          </div>
          <RoleAnalyticsPanel role="wholesaler" />
        </div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">Incoming B2B Bulk Orders ({pos.length} POs)</h2>
          {orders.map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; buyerId?: { fullName: string; mobile: string } }) => (
            <Card key={o._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="font-extrabold">{o.orderNumber} • {formatINR(o.totalPaise)}</div>
                <div className="text-xs text-slate-500">{o.buyerId?.fullName} (+91 {o.buyerId?.mobile})</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={o.status} />
                {o.status === 'pending' && (
                  <>
                    <Button size="sm" onClick={async () => { await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'accepted' }); qc.invalidateQueries({ queryKey: ['ws-orders'] }); }}>Accept</Button>
                    <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'rejected' }); qc.invalidateQueries({ queryKey: ['ws-orders'] }); }}>Reject</Button>
                  </>
                )}
                {o.status === 'accepted' && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'dispatched' }); qc.invalidateQueries({ queryKey: ['ws-orders'] }); }}>Dispatch</Button>
                )}
                {o.status === 'dispatched' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/b2b/wholesaler/orders/${o._id}/status`, { status: 'delivered' }); qc.invalidateQueries({ queryKey: ['ws-orders'] }); }}>Mark Delivered</Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'products' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Add Wholesale SKU with MOQ & Bulk Slabs</h3>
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
                    slabs: [
                      { minQty: Number(prodForm.moq), maxQty: 20, pricePaise: toPaiseInput(Number(prodForm.wholesaleRupees)) },
                      { minQty: 21, pricePaise: toPaiseInput(Number(prodForm.bulkRupees)) },
                    ],
                  });
                  setMsg('Wholesale product & slabs added!');
                  await qc.invalidateQueries({ queryKey: ['ws-products'] });
                } catch (err) { setMsg(getApiError(err)); }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <input required placeholder="Product Name" value={prodForm.name} onChange={(e) => setProdForm({ ...prodForm, name: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="Brand" value={prodForm.brand} onChange={(e) => setProdForm({ ...prodForm, brand: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="SKU" value={prodForm.sku} onChange={(e) => setProdForm({ ...prodForm, sku: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="Wholesale (₹)" value={prodForm.wholesaleRupees} onChange={(e) => setProdForm({ ...prodForm, wholesaleRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="Bulk Slab (₹)" value={prodForm.bulkRupees} onChange={(e) => setProdForm({ ...prodForm, bulkRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="MOQ" value={prodForm.moq} onChange={(e) => setProdForm({ ...prodForm, moq: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-3">
                <ImageUploadInput
                  folder="kiranasetu/products"
                  value={prodForm.imageUrl}
                  onUploaded={(url) => setProdForm({ ...prodForm, imageUrl: url })}
                  label="Upload Wholesale Product Photo (Cloudinary)"
                />
              </div>
              <Button type="submit" className="sm:col-span-3">Add Wholesale Product</Button>
            </form>
          </Card>

          {products.map((p: { _id: string; name: string; moq: number; wholesalePricePaise: number; inventory?: { availableStock: number } }) => (
            <Card key={p._id} className="p-4 flex justify-between items-center text-sm">
              <div>
                <div className="font-bold">{p.name}</div>
                <div className="text-xs text-slate-500">MOQ: {p.moq} • Stock: {p.inventory?.availableStock ?? 0}</div>
              </div>
              <strong className="text-blue-700">{formatINR(p.wholesalePricePaise)}</strong>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'contracts' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-extrabold">Assign Buyer-Specific Contract Pricing</h2>
          <p className="text-xs text-slate-500">Only the authorized business buyer will see this private contract rate.</p>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/b2b/wholesaler/contract-prices', {
                  buyerMobile: contractForm.buyerMobile,
                  productId: contractForm.productId || products[0]?._id,
                  contractPricePaise: toPaiseInput(Number(contractForm.contractRupees)),
                });
                setMsg('Contract price saved for authorized business buyer!');
              } catch (err) { setMsg(getApiError(err)); }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm"
          >
            <input required placeholder="Buyer Mobile" value={contractForm.buyerMobile} onChange={(e) => setContractForm({ ...contractForm, buyerMobile: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <select value={contractForm.productId} onChange={(e) => setContractForm({ ...contractForm, productId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
              {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
            <input required type="number" placeholder="Contract Price (₹)" value={contractForm.contractRupees} onChange={(e) => setContractForm({ ...contractForm, contractRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
            <Button type="submit">Save Contract</Button>
          </form>
        </Card>
      )}

      {activeTab === 'rfqs' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">Marketplace RFQs</h2>
          {rfqs.map((r: { _id: string; rfqNumber: string; productName: string; requiredQuantity: number; expectedPricePaise: number; status: string }) => (
            <Card key={r._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="font-extrabold">{r.rfqNumber} — {r.productName}</div>
                <div className="text-xs text-slate-500">Qty: {r.requiredQuantity} • Target: {formatINR(r.expectedPricePaise)}</div>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  placeholder="Quote/unit (₹)"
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
                    setMsg('Quotation submitted to buyer!');
                    await qc.invalidateQueries({ queryKey: ['ws-rfqs'] });
                  }}
                >
                  Submit Quote
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'supplier_credit' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">Supplier Credit Approvals & Business Ledger</h2>
          {supAccounts.map((a: { _id: string; buyerId?: { fullName: string; mobile: string }; creditLimitPaise: number; outstandingPaise: number; status: string }) => (
            <Card key={a._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
              <div>
                <div className="font-extrabold">{a.buyerId?.fullName} (+91 {a.buyerId?.mobile})</div>
                <div className="text-xs text-slate-500">
                  Limit: {formatINR(a.creditLimitPaise)} • Outstanding: {formatINR(a.outstandingPaise)}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={a.status} />
                {a.status === 'pending' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/b2b/wholesaler/supplier-credit/${a._id}`, { status: 'active' }); qc.invalidateQueries({ queryKey: ['ws-supplier-credit'] }); }}>
                    Approve Limit
                  </Button>
                )}
                {a.status === 'active' && (
                  <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/b2b/wholesaler/supplier-credit/${a._id}`, { status: 'blocked' }); qc.invalidateQueries({ queryKey: ['ws-supplier-credit'] }); }}>
                    Block
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'profile' && profile && (
        <Card className="p-5 space-y-2 text-sm">
          <h3 className="font-extrabold text-base">{profile.companyName}</h3>
          <p>{profile.description}</p>
          <p><strong>GSTIN:</strong> {profile.gstin}</p>
          <StatusPill status={profile.approvalStatus} />
        </Card>
      )}
    </DashboardShell>
  );
}
