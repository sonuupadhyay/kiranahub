import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRightLeft, Building2, CheckCircle2, FileSpreadsheet, PackageCheck, Shield } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';

export function B2BMarketplacePage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode } = useAppStore();

  const [selectedWholesalerId, setSelectedWholesalerId] = useState<string>('');
  const [compareQuery, setCompareQuery] = useState('Atta');
  const [compareQty, setCompareQty] = useState(25);
  const [bulkItems, setBulkItems] = useState<Record<string, number>>({});
  const [paymentMode, setPaymentMode] = useState<'upi' | 'supplier_credit' | 'lender_financing'>('upi');
  const [checkoutMsg, setCheckoutMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const { data: wholesalers = [] } = useQuery({
    queryKey: ['b2b-wholesalers', pincode],
    queryFn: async () => (await api.get(`/b2b/wholesalers?pincode=${pincode}`)).data.data,
  });

  const activeWholesaler = wholesalers.find((w: { _id: string }) => w._id === selectedWholesalerId) || wholesalers[0];

  const { data: wholesalerDetail } = useQuery({
    queryKey: ['wholesaler-detail', activeWholesaler?._id, Boolean(user)],
    queryFn: async () => (await api.get(`/b2b/wholesalers/${activeWholesaler._id}`)).data.data,
    enabled: Boolean(activeWholesaler?._id),
  });

  const { data: comparison = [] } = useQuery({
    queryKey: ['b2b-compare', compareQuery, compareQty],
    queryFn: async () => (await api.get(`/b2b/compare?q=${encodeURIComponent(compareQuery)}&qty=${compareQty}`)).data.data,
    enabled: compareQuery.trim().length >= 2,
  });

  const products = wholesalerDetail?.products || [];

  const selectedList = Object.entries(bulkItems)
    .filter(([, q]) => q > 0)
    .map(([productId, quantity]) => ({ productId, quantity }));

  const placeBulkOrder = async () => {
    if (!user) return navigate('/login');
    if (!activeWholesaler || selectedList.length === 0) return;
    setSubmitting(true);
    setCheckoutMsg('');
    try {
      const res = await api.post('/b2b/orders/checkout', {
        wholesalerId: activeWholesaler._id,
        items: selectedList,
        paymentMode,
        fulfillmentType: 'wholesaler_delivery',
        deliveryAddress: {
          recipientName: user.fullName,
          mobile: user.mobile,
          line1: 'Commercial Store / Business Premises, Bhopal',
          pincode,
          city: 'Bhopal',
          state: 'Madhya Pradesh',
        },
        idempotencyKey: `b2b_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
      });
      const ord = res.data.data.order;
      if (res.data.data.paymentAction?.gateway) {
        const { paymentRef, gateway } = res.data.data.paymentAction;
        await api.post('/payments/verify', {
          paymentRef,
          gatewayOrderId: gateway.gatewayOrderId,
          gatewayPaymentId: `gw_pay_${Date.now()}`,
          sandboxSimulateSuccess: true,
        });
      }
      setBulkItems({});
      setCheckoutMsg(`Bulk order ${ord.orderNumber} placed successfully! Total: ${formatINR(ord.totalPaise)}`);
      await qc.invalidateQueries({ queryKey: ['wholesaler-detail'] });
    } catch (err) {
      setCheckoutMsg(getApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-10">
      {/* Header Banner */}
      <div className="rounded-3xl bg-slate-900 text-white p-6 sm:p-8 flex flex-wrap items-center justify-between gap-6">
        <div className="max-w-2xl">
          <Badge tone="green" className="!bg-blue-950 !text-blue-300 !border-blue-700 mb-2">
            B2B WHOLESALE & BULK SUPPLY
          </Badge>
          <h1 className="text-2xl sm:text-4xl font-extrabold">Bhopal Wholesale Suppliers &amp; Distributors</h1>
          <p className="text-sm text-slate-300 mt-2">
            Transparent MOQ, automatic quantity-based price slabs, buyer-specific contract pricing, RFQs & Supplier Credit.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Button onClick={() => navigate('/dashboard/business')}>
            <FileSpreadsheet className="w-4 h-4" /> Create RFQ / PO
          </Button>
          <Button variant="outline" className="!bg-slate-800 !text-white !border-slate-600" onClick={() => navigate('/register?role=business_buyer')}>
            Register Business Buyer
          </Button>
        </div>
      </div>

      {/* Supplier Price Comparison Tool */}
      <Card className="p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-blue-600" /> Compare Wholesaler Prices & MOQ
            </h2>
            <p className="text-xs text-slate-500">Enter product keyword and order quantity to calculate live slab / contract prices</p>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={compareQuery}
              onChange={(e) => setCompareQuery(e.target.value)}
              placeholder="e.g. Atta, Rice, Oil"
              className="px-3 py-2 border border-slate-200 rounded-xl text-sm"
            />
            <input
              type="number"
              min={1}
              value={compareQty}
              onChange={(e) => setCompareQty(Math.max(1, Number(e.target.value)))}
              className="w-24 px-3 py-2 border border-slate-200 rounded-xl text-sm font-bold"
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs sm:text-sm">
            <thead className="bg-surface text-slate-600">
              <tr>
                <th className="p-3 rounded-l-xl">Product</th>
                <th className="p-3">Wholesaler</th>
                <th className="p-3">MOQ</th>
                <th className="p-3">Unit Price (for {compareQty})</th>
                <th className="p-3">Tier Applied</th>
                <th className="p-3">Dispatch</th>
                <th className="p-3 rounded-r-xl">Delivery Charge</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {comparison.map((c: {
                productId: string;
                productName: string;
                packSize: string;
                wholesalerName: string;
                moq: number;
                unitPriceForQtyPaise: number;
                appliedTier: string;
                dispatchTimeHours: number;
                deliveryChargePaise: number;
              }) => (
                <tr key={c.productId} className="hover:bg-surface/60">
                  <td className="p-3 font-bold text-slate-900">{c.productName} <span className="text-slate-400 font-normal">({c.packSize})</span></td>
                  <td className="p-3 text-slate-700">{c.wholesalerName}</td>
                  <td className="p-3 font-semibold">{c.moq}</td>
                  <td className="p-3 font-black text-blue-700">{formatINR(c.unitPriceForQtyPaise)}</td>
                  <td className="p-3"><Badge tone="blue">{c.appliedTier}</Badge></td>
                  <td className="p-3">{c.dispatchTimeHours} hrs</td>
                  <td className="p-3">{formatINR(c.deliveryChargePaise)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Wholesaler Directory + Bulk Catalogue */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-4 space-y-3">
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Building2 className="w-4 h-4 text-blue-600" /> Verified Bhopal Wholesalers
          </h2>
          {wholesalers.map(
            (w: {
              _id: string;
              companyName: string;
              category: string;
              address: string;
              minOrderPaise: number;
              dispatchTimeHours: number;
              supplierCreditEnabled: boolean;
            }) => {
              const active = activeWholesaler?._id === w._id;
              return (
                <button
                  key={w._id}
                  type="button"
                  onClick={() => {
                    setSelectedWholesalerId(w._id);
                    setBulkItems({});
                    setCheckoutMsg('');
                  }}
                  className={`w-full text-left p-4 rounded-2xl border transition-all ${
                    active ? 'bg-blue-50 border-blue-600 shadow-sm' : 'bg-white border-slate-200 hover:border-blue-300'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-bold text-blue-700">{w.category}</span>
                    {w.supplierCreditEnabled && <Badge tone="green">Supplier Credit</Badge>}
                  </div>
                  <h3 className="font-extrabold text-slate-900 mt-1">{w.companyName}</h3>
                  <p className="text-xs text-slate-500 mt-0.5">{w.address}</p>
                  <p className="text-xs text-slate-600 mt-2">
                    Min Order: <strong>{formatINR(w.minOrderPaise)}</strong> • Dispatch: {w.dispatchTimeHours}h
                  </p>
                </button>
              );
            }
          )}
        </div>

        <div className="lg:col-span-8 space-y-4">
          {activeWholesaler ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 bg-surface p-4 rounded-2xl border border-slate-200">
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">{activeWholesaler.companyName} — Wholesale Catalog</h2>
                  <p className="text-xs text-slate-500">Select quantities meeting MOQ to calculate slab pricing and place bulk order</p>
                </div>
                {selectedList.length > 0 && (
                  <div className="flex items-center gap-2">
                    <select
                      value={paymentMode}
                      onChange={(e) => setPaymentMode(e.target.value as 'upi' | 'supplier_credit' | 'lender_financing')}
                      className="px-3 py-2 border border-slate-300 rounded-xl text-xs font-bold bg-white"
                    >
                      <option value="upi">Advance UPI / Bank (Sandbox)</option>
                      <option value="supplier_credit">Wholesaler Supplier Credit</option>
                    </select>
                    <Button loading={submitting} onClick={placeBulkOrder}>
                      <PackageCheck className="w-4 h-4" /> Place Bulk Order ({selectedList.length})
                    </Button>
                  </div>
                )}
              </div>

              {checkoutMsg && (
                <div className="p-3.5 rounded-xl bg-blue-50 border border-blue-200 text-sm font-semibold text-blue-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-blue-600 shrink-0" /> {checkoutMsg}
                </div>
              )}

              {products.length === 0 ? (
                <EmptyState title="No bulk SKUs listed yet" description="Select another Bhopal wholesaler from the left panel." />
              ) : (
                <div className="space-y-3">
                  {products.map(
                    (p: {
                      _id: string;
                      name: string;
                      brand: string;
                      packSize: string;
                      moq: number;
                      availableStock: number;
                      wholesalePricePaise: number;
                      myContractPricePaise: number | null;
                      slabs: Array<{ _id: string; minQty: number; maxQty?: number; pricePaise: number }>;
                    }) => (
                      <Card key={p._id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="font-extrabold text-slate-900 text-base">{p.name}</h3>
                            <Badge tone="slate">MOQ: {p.moq}</Badge>
                            {p.myContractPricePaise && (
                              <Badge tone="green">
                                <Shield className="w-3 h-3" /> Your Contract Price: {formatINR(p.myContractPricePaise)}
                              </Badge>
                            )}
                          </div>
                          <p className="text-xs text-slate-500">
                            {p.brand} • {p.packSize} • Available Stock: {p.availableStock}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {p.slabs?.map((s) => (
                              <span key={s._id} className="text-[11px] px-2 py-0.5 rounded-md bg-surface border border-slate-200 font-semibold">
                                {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'}: <strong className="text-blue-700">{formatINR(s.pricePaise)}</strong>
                              </span>
                            ))}
                          </div>
                        </div>

                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <div className="text-base font-black text-slate-900">{formatINR(p.wholesalePricePaise)}</div>
                            <div className="text-[10px] text-slate-400">Base Wholesale</div>
                          </div>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            placeholder={`Min ${p.moq}`}
                            value={bulkItems[p._id] || ''}
                            onChange={(e) =>
                              setBulkItems((prev) => ({
                                ...prev,
                                [p._id]: Math.max(0, Number(e.target.value)),
                              }))
                            }
                            className="w-24 px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold text-center"
                          />
                        </div>
                      </Card>
                    )
                  )}
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
}
