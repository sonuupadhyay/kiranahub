import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Download, FileText, Landmark, Search, ShieldCheck, Tag, Users, X } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export function WholesalerRetailersModule({
  initialStatus,
  initialSearch,
  initialSelectedId,
  notify,
}: {
  initialStatus?: string;
  initialSearch?: string;
  initialSelectedId?: string;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [statusFilter, setStatusFilter] = useState(initialStatus || 'all');
  const [search, setSearch] = useState(initialSearch || '');
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId || null);

  useEffect(() => {
    if (initialStatus !== undefined) setStatusFilter(initialStatus);
    if (initialSearch !== undefined) setSearch(initialSearch);
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialStatus, initialSearch, initialSelectedId]);
  const [creditForm, setCreditForm] = useState({ limitRupees: '50000', durationDays: '30', status: 'active' as 'active' | 'blocked' });
  const [priceForm, setPriceForm] = useState({ productId: '', priceRupees: '' });

  const { data: retailers = [], isLoading } = useQuery({
    queryKey: ['ws-erp-retailers', statusFilter, search],
    queryFn: async () =>
      (
        await api.get('/wholesalers/erp/retailers', {
          params: { status: statusFilter, ...(search.trim() ? { search: search.trim() } : {}) },
        })
      ).data.data,
  });

  const { data: detail } = useQuery({
    queryKey: ['ws-erp-retailer-detail', selectedId],
    queryFn: async () => (await api.get(`/wholesalers/erp/retailers/${selectedId}`)).data.data,
    enabled: Boolean(selectedId),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['ws-erp-products'],
    queryFn: async () => (await api.get('/wholesalers/erp/products')).data.data,
  });

  const downloadStatement = async (id: string, mobile: string) => {
    const res = await fetch(`${api.defaults.baseURL}/wholesalers/erp/retailers/${id}/statement`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `retailer-statement-${mobile}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const tabs = [
    { id: 'all', label: isHindi ? 'सभी खुदरा विक्रेता' : 'All Retailers' },
    { id: 'pending', label: isHindi ? 'नए अनुरोध / लंबित' : 'Requests & Pending' },
    { id: 'approved', label: isHindi ? 'स्वीकृत' : 'Approved' },
    { id: 'active', label: isHindi ? 'सक्रिय' : 'Active' },
    { id: 'inactive', label: isHindi ? 'निष्क्रिय' : 'Inactive' },
    { id: 'blocked', label: isHindi ? 'ब्लॉक' : 'Blocked' },
  ];

  return (
    <div className="space-y-5">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {tabs.map((tb) => (
            <button
              key={tb.id}
              type="button"
              onClick={() => setStatusFilter(tb.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                statusFilter === tb.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
              }`}
            >
              {tb.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isHindi ? 'दुकान नाम, मालिक, मोबाइल या पिनकोड खोजें...' : 'Search retailer business, owner, mobile or pincode...'}
            className="w-full h-9 pl-9 pr-3 border rounded-xl text-xs"
          />
        </div>
      </Card>

      {isLoading ? (
        <Card className="p-6 text-xs text-slate-500">{isHindi ? 'लोड हो रहा है...' : 'Loading retailers...'}</Card>
      ) : retailers.length === 0 ? (
        <Card className="p-8 text-center text-xs text-slate-500">
          {isHindi ? 'कोई खुदरा विक्रेता रिकॉर्ड नहीं मिला।' : 'No matching retailer relationships found.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {retailers.map(
            (r: {
              _id: string;
              businessName: string;
              ownerName: string;
              mobile: string;
              pincode?: string;
              gstin?: string;
              status: string;
              totalOrders: number;
              totalPurchasePaise: number;
              outstandingPaise: number;
              creditLimitPaise: number;
              contractCount: number;
            }) => (
              <Card key={r._id} className="p-4 space-y-3 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-blue-600" />
                      <h3 className="font-black text-sm text-slate-900">{r.businessName}</h3>
                    </div>
                    <p className="text-slate-500 mt-0.5">
                      {r.ownerName} · +91 {r.mobile} · {r.pincode || '—'} {r.gstin ? `· GSTIN ${r.gstin}` : ''}
                    </p>
                  </div>
                  <StatusPill status={r.status} />
                </div>

                <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-xl text-[11px]">
                  <div>
                    <span className="text-slate-500 block">{isHindi ? 'कुल खरीद' : 'Purchases'}</span>
                    <b>{formatINR(r.totalPurchasePaise)}</b> ({r.totalOrders})
                  </div>
                  <div>
                    <span className="text-slate-500 block">{isHindi ? 'बकाया' : 'Outstanding'}</span>
                    <b className="text-amber-700">{formatINR(r.outstandingPaise)}</b>
                  </div>
                  <div>
                    <span className="text-slate-500 block">{isHindi ? 'क्रेडिट सीमा' : 'Credit Limit'}</span>
                    <b className="text-blue-700">{formatINR(r.creditLimitPaise)}</b>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setSelectedId(r._id)}>
                    <FileText className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पूर्ण प्रोफ़ाइल व मूल्य सूची' : 'CRM Profile & Price List'}
                  </Button>
                  {r.status === 'pending' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await api.patch(`/wholesalers/erp/retailers/${r._id}/status`, { status: 'approved' });
                        await qc.invalidateQueries({ queryKey: ['ws-erp-retailers'] });
                        notify(isHindi ? `${r.businessName} स्वीकृत` : `Approved ${r.businessName}`);
                      }}
                    >
                      {isHindi ? 'स्वीकृत करें' : 'Approve'}
                    </Button>
                  )}
                  {r.status !== 'blocked' ? (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        await api.patch(`/wholesalers/erp/retailers/${r._id}/status`, { status: 'blocked' });
                        await qc.invalidateQueries({ queryKey: ['ws-erp-retailers'] });
                        notify(isHindi ? `${r.businessName} ब्लॉक किया गया` : `Blocked ${r.businessName}`);
                      }}
                    >
                      {isHindi ? 'ब्लॉक करें' : 'Block'}
                    </Button>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        await api.patch(`/wholesalers/erp/retailers/${r._id}/status`, { status: 'active' });
                        await qc.invalidateQueries({ queryKey: ['ws-erp-retailers'] });
                        notify(isHindi ? `${r.businessName} पुनः सक्रिय` : `Reactivated ${r.businessName}`);
                      }}
                    >
                      {isHindi ? 'पुनः सक्रिय करें' : 'Reactivate'}
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => downloadStatement(r._id, r.mobile)}>
                    <Download className="w-3.5 h-3.5 mr-1" /> CSV
                  </Button>
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {/* Detailed Retailer Profile Drawer */}
      {selectedId && detail && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="max-w-4xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto text-xs">
            <div className="flex items-start justify-between border-b pb-3">
              <div>
                <h2 className="text-lg font-black text-slate-900">{detail.retailer.businessName}</h2>
                <p className="text-slate-500">
                  {detail.retailer.ownerName} · +91 {detail.retailer.mobile} · {detail.retailer.address} ({detail.retailer.pincode})
                </p>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Credit Assignment */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post(`/wholesalers/erp/retailers/${selectedId}/credit`, {
                    creditLimitPaise: toPaiseInput(Number(creditForm.limitRupees)),
                    durationDays: Number(creditForm.durationDays),
                    status: creditForm.status,
                  });
                  await Promise.all([
                    qc.invalidateQueries({ queryKey: ['ws-erp-retailer-detail', selectedId] }),
                    qc.invalidateQueries({ queryKey: ['ws-erp-retailers'] }),
                  ]);
                  notify(isHindi ? 'खुदरा विक्रेता क्रेडिट सीमा अपडेट हुई' : 'Retailer credit limit saved');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="p-4 rounded-2xl bg-blue-50/70 border border-blue-100 space-y-2.5"
            >
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Landmark className="w-4 h-4 text-blue-600" />
                {isHindi ? 'क्रेडिट सीमा और उधार स्थिति कॉन्फ़िगर करें' : 'Assign Retailer Credit Limit & Terms'}
              </div>
              <div className="grid sm:grid-cols-4 gap-2">
                <input type="number" value={creditForm.limitRupees} onChange={(e) => setCreditForm({ ...creditForm, limitRupees: e.target.value })} placeholder="Limit (₹)" className="h-9 px-2.5 border rounded-lg bg-white" />
                <input type="number" value={creditForm.durationDays} onChange={(e) => setCreditForm({ ...creditForm, durationDays: e.target.value })} placeholder="Days" className="h-9 px-2.5 border rounded-lg bg-white" />
                <select value={creditForm.status} onChange={(e) => setCreditForm({ ...creditForm, status: e.target.value as 'active' })} className="h-9 px-2.5 border rounded-lg bg-white">
                  <option value="active">{isHindi ? 'सक्रिय क्रेडिट' : 'Enable Credit'}</option>
                  <option value="blocked">{isHindi ? 'क्रेडिट बंद' : 'Disable Credit'}</option>
                </select>
                <Button size="sm" type="submit">{isHindi ? 'क्रेडिट सहेजें' : 'Save Credit'}</Button>
              </div>
            </form>

            {/* Retailer-Specific Custom Price List */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post(`/wholesalers/erp/retailers/${selectedId}/price-list`, {
                    priceListName: `${detail.retailer.businessName} Contract`,
                    items: [
                      {
                        productId: priceForm.productId || products[0]?._id,
                        contractPricePaise: toPaiseInput(Number(priceForm.priceRupees)),
                      },
                    ],
                  });
                  setPriceForm({ productId: '', priceRupees: '' });
                  await qc.invalidateQueries({ queryKey: ['ws-erp-retailer-detail', selectedId] });
                  notify(isHindi ? 'अनुबंध दर जोड़ी गई' : 'Retailer price list updated');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2.5"
            >
              <div className="font-bold text-slate-900 flex items-center gap-1.5">
                <Tag className="w-4 h-4 text-blue-600" />
                {isHindi ? 'खुदरा-विशिष्ट मूल्य सूची जोड़ें' : 'Assign Retailer-Specific Contract Price'}
              </div>
              <div className="grid sm:grid-cols-3 gap-2">
                <select value={priceForm.productId || products[0]?._id || ''} onChange={(e) => setPriceForm({ ...priceForm, productId: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white">
                  {products.map((p: { _id: string; name: string; wholesalePricePaise?: number }) => (
                    <option key={p._id} value={p._id}>{p.name} ({formatINR(p.wholesalePricePaise)})</option>
                  ))}
                </select>
                <input required type="number" value={priceForm.priceRupees} onChange={(e) => setPriceForm({ ...priceForm, priceRupees: e.target.value })} placeholder={isHindi ? 'विशेष दर (₹)' : 'Contract Rate (₹)'} className="h-9 px-2.5 border rounded-lg bg-white" />
                <Button size="sm" type="submit">{isHindi ? 'मूल्य सहेजें' : 'Set Custom Price'}</Button>
              </div>
              {(detail.contracts || []).length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {detail.contracts.map((c: { _id: string; productId?: { name?: string }; contractPricePaise: number }) => (
                    <Badge key={c._id} tone="blue">{c.productId?.name}: {formatINR(c.contractPricePaise)}</Badge>
                  ))}
                </div>
              )}
            </form>

            {/* Orders & Payment History */}
            <div className="grid md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800">{isHindi ? 'ऑर्डर इतिहास' : 'Purchase Order History'}</h4>
                {(detail.orders || []).slice(0, 8).map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; createdAt: string }) => (
                  <div key={o._id} className="p-2.5 rounded-xl border flex justify-between items-center">
                    <div>
                      <b>{o.orderNumber}</b> · {formatDateIST(o.createdAt)}
                    </div>
                    <div className="flex items-center gap-2">
                      <b>{formatINR(o.totalPaise)}</b>
                      <StatusPill status={o.status} />
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-2">
                <h4 className="font-bold text-slate-800">{isHindi ? 'भुगतान इतिहास' : 'Payment History'}</h4>
                {(detail.payments || []).slice(0, 8).map((p: { _id: string; paymentRef: string; amountPaise: number; mode: string; status: string }) => (
                  <div key={p._id} className="p-2.5 rounded-xl border flex justify-between items-center">
                    <div>
                      <b>{p.paymentRef}</b> · {p.mode.toUpperCase()}
                    </div>
                    <div className="flex items-center gap-2">
                      <b>{formatINR(p.amountPaise)}</b>
                      <StatusPill status={p.status} />
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
