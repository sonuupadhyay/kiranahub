import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, FileText, Package, Search, Truck, X } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export function WholesalerOrdersRfqsModule({
  mode,
  initialStatusFilter,
  notify,
}: {
  mode: 'orders' | 'rfqs' | 'returns';
  initialStatusFilter?: string;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [statusFilter, setStatusFilter] = useState(initialStatusFilter || 'all');
  useEffect(() => {
    if (initialStatusFilter) setStatusFilter(initialStatusFilter);
  }, [initialStatusFilter]);
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<{
    _id: string;
    orderNumber: string;
    status: string;
    totalPaise: number;
    subtotalPaise: number;
    taxPaise: number;
    deliveryFeePaise: number;
    paymentMode: string;
    paymentStatus: string;
    fulfillmentType: string;
    buyerId?: { fullName?: string; mobile?: string };
    deliveryAddress?: { line1?: string; city?: string; state?: string; pincode?: string };
    items: Array<{ productId: string; name: string; sku: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
    statusHistory?: Array<{ status: string; timestamp: string; note?: string }>;
  } | null>(null);

  const [modReason, setModReason] = useState('');
  const [modQtyMap, setModQtyMap] = useState<Record<string, string>>({});
  const [modPriceMap, setModPriceMap] = useState<Record<string, string>>({});
  const [quotePrices, setQuotePrices] = useState<Record<string, string>>({});
  const [quoteNotes, setQuoteNotes] = useState<Record<string, string>>({});
  const [disputeNoteMap, setDisputeNoteMap] = useState<Record<string, string>>({});

  const { data: orders = [], isLoading: ordersLoading } = useQuery({
    queryKey: ['ws-erp-orders', statusFilter, search],
    queryFn: async () =>
      (
        await api.get('/wholesalers/erp/orders', {
          params: { status: statusFilter, ...(search.trim() ? { search: search.trim() } : {}) },
        })
      ).data.data,
    enabled: mode === 'orders',
  });

  const { data: returns = [] } = useQuery({
    queryKey: ['ws-returns'],
    queryFn: async () => (await api.get('/wholesalers/returns')).data.data,
    enabled: mode === 'returns' || (mode === 'orders' && statusFilter === 'returns'),
  });

  const { data: returnsDisputesData } = useQuery({
    queryKey: ['ws-erp-returns-disputes'],
    queryFn: async () => (await api.get('/wholesalers/erp/returns-disputes')).data.data,
    enabled: mode === 'returns',
  });

  const { data: rfqs = [] } = useQuery({
    queryKey: ['ws-rfqs'],
    queryFn: async () => (await api.get('/b2b/rfqs?scope=marketplace')).data.data,
    enabled: mode === 'rfqs',
  });

  const { data: pos = [] } = useQuery({
    queryKey: ['ws-pos'],
    queryFn: async () => (await api.get('/b2b/wholesaler/purchase-orders')).data.data,
    enabled: mode === 'rfqs',
  });

  if (mode === 'returns') {
    const erpReturns = returnsDisputesData?.returns || returns || [];
    const b2bDisputes = returnsDisputesData?.b2bDisputes || [];
    const supportDisputes = returnsDisputesData?.supportDisputes || [];
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-black text-slate-900">
            {isHindi ? 'खुदरा विक्रेता रिटर्न और रिप्लेसमेंट अनुरोध' : 'Retailer Returns, Damages & Replacement Requests'} ({erpReturns.length})
          </h2>
          {erpReturns.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'कोई रिटर्न अनुरोध लंबित नहीं है।' : 'No B2B return requests found.'}</p>
          ) : (
            erpReturns.map((r: { _id: string; returnNumber: string; orderNumber: string; type: string; notes: string; status: string; createdAt?: string }) => (
              <div key={r._id} className="p-4 rounded-2xl border border-slate-200 flex flex-wrap justify-between items-center gap-3 text-xs">
                <div>
                  <div className="font-black text-sm text-slate-900">{r.returnNumber} · {r.orderNumber} <Badge tone="blue">{r.type}</Badge></div>
                  <p className="text-slate-600 mt-0.5">{r.notes} {r.createdAt ? `· ${formatDateIST(r.createdAt)}` : ''}</p>
                </div>
                <div className="flex items-center gap-2">
                  <StatusPill status={r.status} />
                  {r.status === 'requested' && (
                    <>
                      <Button size="sm" onClick={async () => { await api.patch(`/wholesalers/returns/${r._id}`, { status: 'approved' }); await Promise.all([qc.invalidateQueries({ queryKey: ['ws-returns'] }), qc.invalidateQueries({ queryKey: ['ws-erp-returns-disputes'] })]); notify(isHindi ? 'रिटर्न स्वीकृत किया गया' : 'Return request approved'); }}>
                        {isHindi ? 'स्वीकृत' : 'Approve'}
                      </Button>
                      <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/wholesalers/returns/${r._id}`, { status: 'rejected' }); await Promise.all([qc.invalidateQueries({ queryKey: ['ws-returns'] }), qc.invalidateQueries({ queryKey: ['ws-erp-returns-disputes'] })]); notify(isHindi ? 'रिटर्न अस्वीकार किया गया' : 'Return request rejected'); }}>
                        {isHindi ? 'अस्वीकार' : 'Reject'}
                      </Button>
                    </>
                  )}
                </div>
              </div>
            ))
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'B2B विवाद और एस्केलेशन प्रतिक्रिया' : 'B2B Order Disputes & Escalations'} ({b2bDisputes.length + supportDisputes.length})</h3>
          {b2bDisputes.length === 0 && supportDisputes.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'कोई सक्रिय B2B विवाद नहीं है।' : 'No open B2B disputes at this time.'}</p>
          ) : (
            <div className="space-y-3">
              {b2bDisputes.map((d: { _id: string; disputeRef?: string; orderNumber?: string; category?: string; description?: string; status: string; history?: Array<{ actorName?: string; notes: string; timestamp: string }> }) => (
                <div key={d._id} className="p-4 rounded-xl border space-y-2 text-xs">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <span className="font-black text-sm">{d.disputeRef || d._id} · {d.orderNumber || d.category || 'B2B'}</span>
                    <StatusPill status={d.status} />
                  </div>
                  <p className="text-slate-600">{d.description}</p>
                  {(d.history || []).slice(-2).map((h, i) => (
                    <p key={i} className="text-blue-700 bg-blue-50 p-2 rounded-lg font-semibold">
                      {h.actorName || 'Update'}: {h.notes}
                    </p>
                  ))}
                  <div className="flex gap-2">
                    <input
                      value={disputeNoteMap[d._id] || ''}
                      onChange={(e) => setDisputeNoteMap({ ...disputeNoteMap, [d._id]: e.target.value })}
                      placeholder={isHindi ? 'विवाद पर स्पष्टीकरण / समाधान दर्ज करें...' : 'Submit resolution response / evidence note...'}
                      className="flex-1 h-9 px-3 border rounded-xl"
                    />
                    <Button
                      size="sm"
                      onClick={async () => {
                        const note = (disputeNoteMap[d._id] || '').trim();
                        if (!note) return;
                        try {
                          await api.post(`/wholesalers/erp/disputes/${d._id}/respond`, { note });
                          setDisputeNoteMap({ ...disputeNoteMap, [d._id]: '' });
                          await qc.invalidateQueries({ queryKey: ['ws-erp-returns-disputes'] });
                          notify(isHindi ? 'विवाद प्रतिक्रिया भेजी गई' : 'Dispute response recorded');
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                    >
                      {isHindi ? 'प्रतिक्रिया भेजें' : 'Respond'}
                    </Button>
                  </div>
                </div>
              ))}
              {supportDisputes.map((sd: { _id: string; ticketNumber?: string; subject?: string; description?: string; status: string }) => (
                <div key={sd._id} className="p-3 rounded-xl border bg-slate-50 flex justify-between items-center text-xs">
                  <div>
                    <b>{sd.ticketNumber || sd._id}</b> · {sd.subject}
                    <p className="text-slate-500">{sd.description}</p>
                  </div>
                  <StatusPill status={sd.status} />
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  if (mode === 'rfqs') {
    return (
      <div className="space-y-5">
        <Card className="p-5 space-y-3">
          <h2 className="text-base font-black text-slate-900">
            {isHindi ? 'बाज़ार RFQ अनुरोध व कोटेशन वार्ता' : 'Marketplace RFQs & Quotation Negotiation'}
          </h2>
          {rfqs.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'कोई खुला RFQ नहीं है।' : 'No open RFQs available.'}</p>
          ) : (
            rfqs.map(
              (r: {
                _id: string;
                rfqNumber: string;
                productName: string;
                requiredQuantity: number;
                unit: string;
                expectedPricePaise: number;
                deliveryPincode: string;
                status: string;
              }) => (
                <div key={r._id} className="p-4 rounded-2xl border border-slate-200 flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-black text-sm text-slate-900">
                      {r.rfqNumber} — {r.productName} <StatusPill status={r.status} />
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      {r.requiredQuantity} {r.unit} · {isHindi ? 'लक्ष्य भाव:' : 'Target:'} {formatINR(r.expectedPricePaise)} · Pincode {r.deliveryPincode}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="number"
                      placeholder={isHindi ? 'भाव/इकाई (₹)' : 'Quote/unit (₹)'}
                      value={quotePrices[r._id] || ''}
                      onChange={(e) => setQuotePrices({ ...quotePrices, [r._id]: e.target.value })}
                      className="w-28 h-9 px-2.5 border rounded-xl"
                    />
                    <input
                      placeholder={isHindi ? 'टिप्पणी / शर्तें' : 'Terms / Note'}
                      value={quoteNotes[r._id] || ''}
                      onChange={(e) => setQuoteNotes({ ...quoteNotes, [r._id]: e.target.value })}
                      className="w-40 h-9 px-2.5 border rounded-xl"
                    />
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await api.post(`/b2b/wholesaler/rfqs/${r._id}/quote`, {
                            offeredPricePerUnitPaise: toPaiseInput(Number(quotePrices[r._id] || Math.round(r.expectedPricePaise / 100))),
                            notes: quoteNotes[r._id] || undefined,
                          });
                          await qc.invalidateQueries({ queryKey: ['ws-rfqs'] });
                          notify(isHindi ? 'कोटेशन खरीदार को भेजा गया!' : 'Quotation sent to buyer!');
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                    >
                      {isHindi ? 'कोटेशन भेजें' : 'Submit Quote'}
                    </Button>
                  </div>
                </div>
              )
            )
          )}
        </Card>

        <Card className="p-5 space-y-3">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'परचेज़ ऑर्डर (PO)' : 'Purchase Orders From Accepted Quotes'} ({pos.length})</h3>
          {pos.map((p: { _id: string; poNumber: string; totalPaise: number; status: string; paymentTerms?: string; buyerId?: { fullName?: string; mobile?: string } }) => (
            <div key={p._id} className="p-3 rounded-xl border flex justify-between items-center text-xs">
              <div>
                <b>{p.poNumber}</b> · {p.buyerId?.fullName} · {p.paymentTerms}
              </div>
              <div className="flex items-center gap-2">
                <b>{formatINR(p.totalPaise)}</b>
                <StatusPill status={p.status} />
              </div>
            </div>
          ))}
        </Card>
      </div>
    );
  }

  const submenus = [
    { id: 'all', label: isHindi ? 'सभी ऑर्डर' : 'All Orders' },
    { id: 'pending', label: isHindi ? 'स्वीकृति लंबित' : 'Pending Accept' },
    { id: 'accepted', label: isHindi ? 'स्वीकृत' : 'Accepted' },
    { id: 'processing', label: isHindi ? 'प्रोसेसिंग' : 'Processing' },
    { id: 'packed', label: isHindi ? 'पैक्ड' : 'Packed' },
    { id: 'ready_for_pickup', label: isHindi ? 'डिस्पैच तैयार' : 'Ready Dispatch' },
    { id: 'dispatched', label: isHindi ? 'डिस्पैच्ड' : 'Dispatched' },
    { id: 'delivered', label: isHindi ? 'डिलीवर्ड' : 'Delivered' },
    { id: 'partially_delivered', label: isHindi ? 'आंशिक / कमी' : 'Partial / Claims' },
    { id: 'cancelled', label: isHindi ? 'रद्द' : 'Cancelled' },
    { id: 'returns', label: isHindi ? 'रिटर्न' : 'Returns' },
  ];

  const updateStatus = async (orderId: string, nextStatus: string) => {
    try {
      await api.patch(`/wholesalers/erp/orders/${orderId}/status`, { status: nextStatus });
      await qc.invalidateQueries({ queryKey: ['ws-erp-orders'] });
      notify(isHindi ? `ऑर्डर स्थिति ${nextStatus} की गई` : `Order updated to ${nextStatus}`);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      <Card className="p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {submenus.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStatusFilter(s.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                statusFilter === s.id ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isHindi ? 'ऑर्डर नंबर से खोजें...' : 'Search by B2B order number...'}
            className="w-full h-9 pl-9 pr-3 border rounded-xl text-xs"
          />
        </div>
      </Card>

      {statusFilter === 'returns' ? (
        <div className="space-y-3">
          {returns.map((r: { _id: string; returnNumber: string; orderNumber: string; type: string; notes: string; status: string }) => (
            <Card key={r._id} className="p-4 flex justify-between items-center text-xs">
              <div>
                <b>{r.returnNumber}</b> · {r.orderNumber} ({r.type})
                <p className="text-slate-600">{r.notes}</p>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={r.status} />
                {r.status === 'requested' && (
                  <>
                    <Button size="sm" onClick={async () => { await api.patch(`/wholesalers/returns/${r._id}`, { status: 'approved' }); qc.invalidateQueries({ queryKey: ['ws-returns'] }); }}>
                      {isHindi ? 'स्वीकृत' : 'Approve'}
                    </Button>
                    <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/wholesalers/returns/${r._id}`, { status: 'rejected' }); qc.invalidateQueries({ queryKey: ['ws-returns'] }); }}>
                      {isHindi ? 'अस्वीकार' : 'Reject'}
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      ) : ordersLoading ? (
        <Card className="p-6 text-xs text-slate-500">{isHindi ? 'ऑर्डर लोड हो रहे हैं...' : 'Loading B2B orders...'}</Card>
      ) : orders.length === 0 ? (
        <Card className="p-8 text-center text-xs text-slate-500">{isHindi ? 'कोई B2B ऑर्डर नहीं मिला।' : 'No matching B2B orders.'}</Card>
      ) : (
        <div className="space-y-3">
          {orders.map(
            (o: {
              _id: string;
              orderNumber: string;
              invoiceNumber?: string;
              status: string;
              totalPaise: number;
              subtotalPaise: number;
              taxPaise: number;
              deliveryFeePaise: number;
              paymentMode: string;
              paymentStatus: string;
              fulfillmentType: string;
              createdAt: string;
              buyerId?: { fullName?: string; mobile?: string };
              deliveryAddress?: { line1?: string; city?: string; state?: string; pincode?: string };
              items: Array<{ productId: string; name: string; sku: string; quantity: number; unitPricePaise: number; lineTotalPaise: number }>;
              statusHistory?: Array<{ status: string; timestamp: string; note?: string }>;
            }) => (
              <Card key={o._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Package className="w-4 h-4 text-blue-600" />
                    <span className="font-black text-sm text-slate-900">{o.orderNumber}</span>
                    {o.invoiceNumber && <Badge tone="blue">{o.invoiceNumber}</Badge>}
                    <StatusPill status={o.status} />
                  </div>
                  <p className="text-slate-600">
                    {o.buyerId?.fullName || 'Retailer'} (+91 {o.buyerId?.mobile}) · {o.deliveryAddress?.pincode || ''} · {formatINR(o.totalPaise)} · {formatDateIST(o.createdAt)}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Button size="sm" variant="secondary" onClick={() => setSelectedOrder(o)}>
                    <Edit3 className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'विवरण / संशोधन' : 'Inspect & Modify'}
                  </Button>
                  {o.status === 'pending' && (
                    <>
                      <Button size="sm" onClick={() => updateStatus(o._id, 'accepted')}>{isHindi ? 'स्वीकारें' : 'Accept'}</Button>
                      <Button size="sm" variant="danger" onClick={() => updateStatus(o._id, 'rejected')}>{isHindi ? 'अस्वीकार' : 'Reject'}</Button>
                    </>
                  )}
                  {o.status === 'accepted' && <Button size="sm" onClick={() => updateStatus(o._id, 'processing')}>{isHindi ? 'प्रोसेस' : 'Process'}</Button>}
                  {o.status === 'processing' && <Button size="sm" onClick={() => updateStatus(o._id, 'packed')}>{isHindi ? 'पैक चिह्नित' : 'Pack'}</Button>}
                  {o.status === 'packed' && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => updateStatus(o._id, 'ready_for_pickup')}>{isHindi ? 'पिकअप तैयार' : 'Ready Pickup'}</Button>
                      <Button size="sm" onClick={() => updateStatus(o._id, 'dispatched')}><Truck className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'डिस्पैच' : 'Dispatch'}</Button>
                    </>
                  )}
                  {o.status === 'ready_for_pickup' && <Button size="sm" onClick={() => updateStatus(o._id, 'dispatched')}><Truck className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'डिस्पैच' : 'Dispatch'}</Button>}
                  {(o.status === 'dispatched' || o.status === 'out_for_delivery') && <Button size="sm" onClick={() => updateStatus(o._id, 'delivered')}>{isHindi ? 'डिलीवर चिह्नित' : 'Mark Delivered'}</Button>}
                </div>
              </Card>
            )
          )}
        </div>
      )}

      {/* Order Detail, Invoice Generation & Propose Modification Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <Card className="max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex justify-between items-start border-b pb-3">
              <div>
                <h3 className="text-lg font-black text-slate-900">{selectedOrder.orderNumber}</h3>
                <p className="text-slate-500">
                  {selectedOrder.buyerId?.fullName} · {selectedOrder.deliveryAddress?.line1}, {selectedOrder.deliveryAddress?.city} - {selectedOrder.deliveryAddress?.pincode}
                </p>
              </div>
              <button type="button" onClick={() => setSelectedOrder(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
            </div>

            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const res = await api.post('/wholesalers/erp/invoices', { orderId: selectedOrder._id, documentType: 'tax_invoice' });
                    await qc.invalidateQueries({ queryKey: ['ws-erp-orders'] });
                    notify(`${res.data.message}`);
                  } catch (err) {
                    notify(getApiError(err));
                  }
                }}
              >
                <FileText className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'GST कर चालान बनाएँ' : 'Generate Tax Invoice'}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  try {
                    const res = await api.post('/wholesalers/erp/invoices', { orderId: selectedOrder._id, documentType: 'delivery_challan' });
                    notify(`${res.data.message}`);
                  } catch (err) {
                    notify(getApiError(err));
                  }
                }}
              >
                {isHindi ? 'डिलीवरी चालान बनाएँ' : 'Generate Delivery Challan'}
              </Button>
            </div>

            {/* Propose Modification Without Silent Mutation */}
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post(`/wholesalers/erp/orders/${selectedOrder._id}/propose-modification`, {
                    reason: modReason,
                    proposedItems: selectedOrder.items.map((it) => ({
                      productId: it.productId,
                      quantity: Number(modQtyMap[it.productId] || it.quantity),
                      unitPricePaise: modPriceMap[it.productId]
                        ? toPaiseInput(Number(modPriceMap[it.productId]))
                        : it.unitPricePaise,
                    })),
                  });
                  setModReason('');
                  await qc.invalidateQueries({ queryKey: ['ws-erp-orders'] });
                  notify(isHindi ? 'संशोधन प्रस्ताव खरीदार को भेजा गया' : 'Modification proposal sent for buyer approval');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="p-3 rounded-xl bg-amber-50/70 border border-amber-200 space-y-2.5"
            >
              <div className="font-bold text-slate-900">
                {isHindi ? 'मात्रा/मूल्य संशोधन प्रस्तावित करें (खरीदार स्वीकृति आवश्यक)' : 'Propose Quantity / Price Modification (Requires Buyer Approval)'}
              </div>
              {selectedOrder.items.map((it) => (
                <div key={it.productId} className="grid grid-cols-3 gap-2 items-center bg-white p-2 rounded-lg border">
                  <span className="font-bold truncate">{it.name}</span>
                  <input
                    type="number"
                    min={1}
                    value={modQtyMap[it.productId] ?? String(it.quantity)}
                    onChange={(e) => setModQtyMap({ ...modQtyMap, [it.productId]: e.target.value })}
                    className="h-8 px-2 border rounded"
                    title="Proposed Qty"
                  />
                  <input
                    type="number"
                    min={1}
                    value={modPriceMap[it.productId] ?? String(Math.round(it.unitPricePaise / 100))}
                    onChange={(e) => setModPriceMap({ ...modPriceMap, [it.productId]: e.target.value })}
                    className="h-8 px-2 border rounded"
                    title="Proposed Unit Price (₹)"
                  />
                </div>
              ))}
              <div className="flex gap-2">
                <input required value={modReason} onChange={(e) => setModReason(e.target.value)} placeholder={isHindi ? 'संशोधन का कारण...' : 'Reason for quantity/delivery revision...'} className="flex-1 h-9 px-3 border rounded-lg bg-white" />
                <Button size="sm" type="submit">{isHindi ? 'प्रस्ताव भेजें' : 'Send Proposal'}</Button>
              </div>
            </form>

            {/* Timeline */}
            <div className="space-y-1.5">
              <h4 className="font-bold text-slate-800">{isHindi ? 'ऑर्डर टाइमलाइन' : 'Order Audit Timeline'}</h4>
              {(selectedOrder.statusHistory || []).map((h, i) => (
                <div key={i} className="p-2 rounded-lg bg-slate-50 border flex justify-between">
                  <span><b className="uppercase">{h.status}</b> {h.note ? `· ${h.note}` : ''}</span>
                  <span className="text-slate-500">{formatDateIST(h.timestamp)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
