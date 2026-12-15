import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Building2, CreditCard, FileSpreadsheet, Home, Landmark, Package, ShoppingBag } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';

export function BusinessBuyerDashboard() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [msg, setMsg] = useState('');

  const [rfqForm, setRfqForm] = useState({
    productName: '',
    requiredQuantity: '50',
    unit: 'bag',
    requiredDeliveryDate: new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10),
    deliveryPincode: '462001',
    deliveryLocation: 'Bhopal Commercial Store',
    expectedRupees: '380',
  });
  const [supApplyForm, setSupApplyForm] = useState({ wholesalerId: '', requestedLimitRupees: '50000', durationDays: '30' });
  const [loanForm, setLoanForm] = useState({ requestedRupees: '25000', tenureDays: '30', consent: false, kyc: false });
  const [repayInput, setRepayInput] = useState<Record<string, string>>({});

  const { data: profile } = useQuery({
    queryKey: ['biz-profile'],
    queryFn: async () => (await api.get('/b2b/business-buyer/profile')).data.data,
  });
  const { data: ordersData } = useQuery({
    queryKey: ['b2b-my-orders'],
    queryFn: async () => (await api.get('/orders/my?orderType=b2b')).data.data,
  });
  const { data: rfqs = [] } = useQuery({
    queryKey: ['b2b-my-rfqs'],
    queryFn: async () => (await api.get('/b2b/rfqs?scope=buyer')).data.data,
  });
  const { data: pos = [] } = useQuery({
    queryKey: ['b2b-my-pos'],
    queryFn: async () => (await api.get('/b2b/purchase-orders')).data.data,
  });
  const { data: supCredit } = useQuery({
    queryKey: ['my-supplier-credit'],
    queryFn: async () => (await api.get('/b2b/supplier-credit/my')).data.data,
  });
  const { data: wholesalers = [] } = useQuery({
    queryKey: ['b2b-wholesalers-all'],
    queryFn: async () => (await api.get('/b2b/wholesalers')).data.data,
  });
  const { data: lenderData } = useQuery({
    queryKey: ['my-lender-apps'],
    queryFn: async () => (await api.get('/lender-applications/my')).data.data,
  });

  const orders = ordersData?.items || [];
  const supAccounts = supCredit?.accounts || [];
  const b2bLoans = (lenderData?.applications || []).filter((l: { lendingType: string }) => l.lendingType === 'b2b_business');

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" /> },
    { id: 'orders', label: 'Bulk Orders & Receipts', icon: <Package className="w-4 h-4" />, badge: orders.length },
    { id: 'rfqs', label: 'RFQs & Negotiations', icon: <FileSpreadsheet className="w-4 h-4" />, badge: rfqs.length },
    { id: 'pos', label: 'Purchase Orders', icon: <ShoppingBag className="w-4 h-4" />, badge: pos.length },
    { id: 'supplier_credit', label: 'Supplier Credit', icon: <Landmark className="w-4 h-4" /> },
    { id: 'lender', label: 'Business Financing', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'profile', label: 'Business Profile', icon: <Building2 className="w-4 h-4" /> },
  ];

  return (
    <DashboardShell
      title={profile?.businessName || 'Business Buyer'}
      subtitle={`${profile?.businessType || 'B2B Account'} • Status: ${profile?.verificationStatus || 'pending'}`}
      roleBadge="B2B BUSINESS BUYER"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Bulk Orders" value={orders.length} icon={<Package className="w-5 h-5" />} />
            <StatCard label="Active RFQs" value={rfqs.length} tone="blue" icon={<FileSpreadsheet className="w-5 h-5" />} />
            <StatCard label="Purchase Orders" value={pos.length} icon={<ShoppingBag className="w-5 h-5" />} />
            <StatCard
              label="Supplier Credit Due"
              value={formatINR(supAccounts.reduce((s: number, a: { outstandingPaise: number }) => s + a.outstandingPaise, 0))}
              tone="amber"
              icon={<Landmark className="w-5 h-5" />}
            />
          </div>
          <Card className="p-5 flex flex-wrap gap-3 items-center justify-between">
            <div>
              <h3 className="font-extrabold text-base">Source Wholesale Stock in Bhopal</h3>
              <p className="text-xs text-slate-500">Compare slab prices, MOQ & contract rates across verified wholesalers.</p>
            </div>
            <Button onClick={() => navigate('/b2b')}>Browse B2B Marketplace</Button>
          </Card>
        </div>
      )}

      {activeTab === 'orders' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">B2B Bulk Orders & Goods Receipt</h2>
          {orders.map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; paymentMode: string; goodsReceipt?: { confirmedAt?: string; claimStatus?: string } }) => (
            <Card key={o._id} className="p-4 space-y-2">
              <div className="flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="font-extrabold">{o.orderNumber}</span>
                  <span className="text-xs text-slate-500 ml-2">{o.paymentMode}</span>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status={o.status} />
                  <span className="font-black text-blue-700">{formatINR(o.totalPaise)}</span>
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                {!o.goodsReceipt?.confirmedAt && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.post(`/b2b/orders/${o._id}/goods-receipt`, {});
                        setMsg('Goods receipt confirmed!');
                        await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                      }}
                    >
                      Confirm Goods Receipt
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={async () => {
                        await api.post(`/b2b/orders/${o._id}/goods-receipt`, { shortQtyNotes: 'Reported short/damaged delivery claim' });
                        setMsg('Short/damaged claim submitted.');
                        await qc.invalidateQueries({ queryKey: ['b2b-my-orders'] });
                      }}
                    >
                      Report Short / Damaged
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'rfqs' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Create Request for Quotation (RFQ)</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/b2b/rfqs', {
                    ...rfqForm,
                    requiredQuantity: Number(rfqForm.requiredQuantity),
                    expectedPricePaise: toPaiseInput(Number(rfqForm.expectedRupees)),
                  });
                  setMsg('RFQ published to wholesalers!');
                  await qc.invalidateQueries({ queryKey: ['b2b-my-rfqs'] });
                } catch (err) { setMsg(getApiError(err)); }
              }}
              className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-sm"
            >
              <input required placeholder="Product Name" value={rfqForm.productName} onChange={(e) => setRfqForm({ ...rfqForm, productName: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="Quantity" value={rfqForm.requiredQuantity} onChange={(e) => setRfqForm({ ...rfqForm, requiredQuantity: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required type="number" placeholder="Target Price/Unit (₹)" value={rfqForm.expectedRupees} onChange={(e) => setRfqForm({ ...rfqForm, expectedRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="Delivery Location" value={rfqForm.deliveryLocation} onChange={(e) => setRfqForm({ ...rfqForm, deliveryLocation: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl" />
              <Button type="submit">Publish RFQ</Button>
            </form>
          </Card>

          {rfqs.map((r: { _id: string; rfqNumber: string; productName: string; requiredQuantity: number; unit: string; expectedPricePaise: number; status: string; quotations: Array<{ _id: string; quotationNumber: string; offeredPricePerUnitPaise: number; totalOfferedPaise: number; status: string; wholesalerId?: { companyName: string } }> }) => (
            <Card key={r._id} className="p-5 space-y-3">
              <div className="flex justify-between items-center">
                <div>
                  <span className="font-extrabold">{r.rfqNumber} — {r.productName}</span>
                  <p className="text-xs text-slate-500">Qty: {r.requiredQuantity} {r.unit} • Target: {formatINR(r.expectedPricePaise)}/unit</p>
                </div>
                <StatusPill status={r.status} />
              </div>
              {r.quotations?.map((q) => (
                <div key={q._id} className="p-3 rounded-xl bg-surface flex flex-wrap items-center justify-between gap-3 text-xs">
                  <div>
                    <div className="font-bold">{q.quotationNumber} • {q.wholesalerId?.companyName}</div>
                    <div>Offered: <strong>{formatINR(q.offeredPricePerUnitPaise)}/unit</strong> (Total {formatINR(q.totalOfferedPaise)})</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={q.status} />
                    {['submitted', 'revised'].includes(q.status) && (
                      <>
                        <Button
                          size="sm"
                          onClick={async () => {
                            await api.post(`/b2b/quotations/${q._id}/respond`, { action: 'accept' });
                            setMsg('Quotation accepted! Draft Purchase Order created.');
                            await qc.invalidateQueries({ queryKey: ['b2b-my-rfqs'] });
                            await qc.invalidateQueries({ queryKey: ['b2b-my-pos'] });
                          }}
                        >
                          Accept & Create PO
                        </Button>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await api.post(`/b2b/quotations/${q._id}/respond`, { action: 'request_revision', message: 'Please offer a better bulk rate' });
                            await qc.invalidateQueries({ queryKey: ['b2b-my-rfqs'] });
                          }}
                        >
                          Negotiate
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'pos' && (
        <div className="space-y-3">
          <h2 className="text-lg font-extrabold">Purchase Orders</h2>
          {pos.map((po: { _id: string; poNumber: string; totalPaise: number; status: string; wholesalerId?: { companyName: string }; paymentTerms: string }) => (
            <Card key={po._id} className="p-4 flex justify-between items-center text-sm">
              <div>
                <div className="font-extrabold">{po.poNumber} • {po.wholesalerId?.companyName}</div>
                <div className="text-xs text-slate-500">Terms: {po.paymentTerms}</div>
              </div>
              <div className="flex items-center gap-3">
                <StatusPill status={po.status} />
                <span className="font-black text-blue-700">{formatINR(po.totalPaise)}</span>
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'supplier_credit' && (
        <div className="space-y-5">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Apply for Wholesaler Supplier Credit</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/b2b/supplier-credit/apply', {
                    wholesalerId: supApplyForm.wholesalerId || wholesalers[0]?._id,
                    requestedLimitPaise: toPaiseInput(Number(supApplyForm.requestedLimitRupees)),
                    durationDays: Number(supApplyForm.durationDays),
                  });
                  setMsg('Supplier credit application submitted!');
                  await qc.invalidateQueries({ queryKey: ['my-supplier-credit'] });
                } catch (err) { setMsg(getApiError(err)); }
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-sm"
            >
              <select value={supApplyForm.wholesalerId} onChange={(e) => setSupApplyForm({ ...supApplyForm, wholesalerId: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl bg-white">
                {wholesalers.map((w: { _id: string; companyName: string }) => <option key={w._id} value={w._id}>{w.companyName}</option>)}
              </select>
              <input type="number" placeholder="Limit (₹)" value={supApplyForm.requestedLimitRupees} onChange={(e) => setSupApplyForm({ ...supApplyForm, requestedLimitRupees: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <Button type="submit">Apply Credit</Button>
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
                <div className="flex gap-2">
                  <input type="number" placeholder="Repay (₹)" value={repayInput[a._id] || ''} onChange={(e) => setRepayInput({ ...repayInput, [a._id]: e.target.value })} className="px-3 py-1.5 border rounded-xl text-xs" />
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post(`/b2b/supplier-credit/${a._id}/repay`, { amountPaise: toPaiseInput(Number(repayInput[a._id])) });
                      await qc.invalidateQueries({ queryKey: ['my-supplier-credit'] });
                    }}
                  >
                    Repay Supplier Credit
                  </Button>
                </div>
              )}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'lender' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            TEST DATA: B2B Business Financing uses the Mock Lender Adapter in sandbox mode.
          </div>
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Apply for Business Financing</h3>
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
                setMsg('B2B Mock Lender Application evaluated (TEST DATA).');
                await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
              }}
              className="space-y-3 text-sm"
            >
              <input type="number" value={loanForm.requestedRupees} onChange={(e) => setLoanForm({ ...loanForm, requestedRupees: e.target.value })} className="px-3 py-2 border rounded-xl w-full" placeholder="Requested Loan Amount (₹)" />
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={loanForm.consent} onChange={(e) => setLoanForm({ ...loanForm, consent: e.target.checked })} required /> Borrower Consent (RBI Directions)</label>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={loanForm.kyc} onChange={(e) => setLoanForm({ ...loanForm, kyc: e.target.checked })} required /> Business KYC Confirmation</label>
              <Button type="submit">Check B2B Eligibility</Button>
            </form>
          </Card>
          {b2bLoans.map((l: { _id: string; applicationNumber: string; status: string; approvedLimitPaise: number }) => (
            <Card key={l._id} className="p-4 flex justify-between items-center text-sm">
              <div><strong>{l.applicationNumber}</strong> <Badge tone="amber">TEST DATA</Badge> • {formatINR(l.approvedLimitPaise)}</div>
              <StatusPill status={l.status} />
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'profile' && profile && (
        <Card className="p-5 space-y-2 text-sm">
          <h3 className="font-extrabold text-base">Business Buyer Verification</h3>
          <p><strong>Business Name:</strong> {profile.businessName}</p>
          <p><strong>Type:</strong> {profile.businessType}</p>
          <p><strong>GSTIN:</strong> {profile.gstin || 'Not provided (Exempt category)'}</p>
          <StatusPill status={profile.verificationStatus} />
        </Card>
      )}
    </DashboardShell>
  );
}
