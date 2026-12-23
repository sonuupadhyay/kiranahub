import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Download, FileText, Landmark, Percent, Printer, Send, Wallet, X } from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card, StatCard, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export function WholesalerCreditFinanceInvoicesModule({
  mode,
  initialCreditFilter,
  notify,
}: {
  mode: 'credit' | 'invoices' | 'finance' | 'commissions';
  initialCreditFilter?: 'all' | 'outstanding' | 'overdue';
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [creditFilter, setCreditFilter] = useState<'all' | 'outstanding' | 'overdue'>(initialCreditFilter || 'all');
  useEffect(() => {
    if (initialCreditFilter) setCreditFilter(initialCreditFilter);
  }, [initialCreditFilter]);
  const [ledgerAcctId, setLedgerAcctId] = useState<string | null>(null);
  const [repayForm, setRepayForm] = useState({ amountRupees: '', method: 'upi', reference: '', notes: '' });
  const [docTypeFilter, setDocTypeFilter] = useState('all');
  const [seriesPrefix, setSeriesPrefix] = useState('');
  const [createInvForm, setCreateInvForm] = useState({ orderId: '', documentType: 'tax_invoice' as const, notes: '' });

  const { data: creditData } = useQuery({
    queryKey: ['ws-erp-credit'],
    queryFn: async () => (await api.get('/wholesalers/erp/credit/overview')).data.data,
    enabled: mode === 'credit',
  });

  const { data: ledgerData } = useQuery({
    queryKey: ['ws-erp-credit-ledger', ledgerAcctId],
    queryFn: async () => (await api.get(`/wholesalers/erp/credit/${ledgerAcctId}/ledger`)).data.data,
    enabled: Boolean(ledgerAcctId),
  });

  const { data: invData } = useQuery({
    queryKey: ['ws-erp-invoices', docTypeFilter],
    queryFn: async () => (await api.get('/wholesalers/erp/invoices', { params: { documentType: docTypeFilter } })).data.data,
    enabled: mode === 'invoices',
  });

  const { data: orders = [] } = useQuery({
    queryKey: ['ws-erp-orders'],
    queryFn: async () => (await api.get('/wholesalers/erp/orders')).data.data,
    enabled: mode === 'invoices',
  });

  const { data: finData } = useQuery({
    queryKey: ['ws-erp-finance'],
    queryFn: async () => (await api.get('/wholesalers/erp/finance/summary')).data.data,
    enabled: mode === 'finance',
  });

  const { data: commData } = useQuery({
    queryKey: ['ws-erp-commissions'],
    queryFn: async () => (await api.get('/wholesalers/erp/commissions')).data.data,
    enabled: mode === 'commissions',
  });

  const downloadAuthenticatedFile = async (urlPath: string, filename: string) => {
    const res = await fetch(`${api.defaults.baseURL}${urlPath}`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });
    if (!res.ok) throw new Error('Download failed');
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCreditCsv = async (accountId: string) => {
    await downloadAuthenticatedFile(`/wholesalers/erp/credit/${accountId}/ledger?format=csv`, `credit-statement-${accountId}.csv`);
  };

  if (mode === 'credit') {
    const k = creditData?.kpis || {};
    const rawAccounts = creditData?.accounts || [];
    const nowTime = Date.now();
    const accounts = rawAccounts.filter((a: { outstandingPaise?: number; nextDueDate?: string }) => {
      if (creditFilter === 'outstanding') return (a.outstandingPaise || 0) > 0;
      if (creditFilter === 'overdue') {
        return (a.outstandingPaise || 0) > 0 && Boolean(a.nextDueDate) && new Date(a.nextDueDate!).getTime() < nowTime;
      }
      return true;
    });
    const settings = creditData?.settings || {};

    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 lg:grid-cols-6 gap-3">
          <StatCard label={isHindi ? 'जारी क्रेडिट' : 'Total Issued'} value={formatINR(k.totalIssuedPaise)} tone="blue" icon={<Landmark className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'कुल बकाया' : 'Outstanding'} value={formatINR(k.totalOutstandingPaise)} tone="amber" />
          <StatCard label={isHindi ? 'उपलब्ध क्षमता' : 'Available Capacity'} value={formatINR(k.availableCapacityPaise)} />
          <StatCard label={isHindi ? 'कुल वसूली' : 'Amount Collected'} value={formatINR(k.amountCollectedPaise)} tone="blue" />
          <StatCard label={isHindi ? 'आगामी देय' : 'Upcoming Due'} value={formatINR(k.upcomingRepaymentsPaise)} />
          <StatCard label={isHindi ? 'अतिदेय राशि' : 'Overdue Amount'} value={formatINR(k.overdueAmountPaise)} tone="amber" />
        </div>

        {/* Credit Settings */}
        <Card className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'खुदरा क्रेडिट / उधार नीति सेटिंग्स' : 'Retailer Credit Policy & Settings'}</h3>
          <div className="grid sm:grid-cols-4 gap-3 items-end">
            <div>
              <label className="block font-bold mb-1">{isHindi ? 'अवधि (दिन)' : 'Default Tenure (Days)'}</label>
              <input defaultValue={settings.defaultTenureDays || 30} id="ws-cred-tenure" type="number" className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">{isHindi ? 'अधिकतम बकाया (₹)' : 'Max Credit Limit (₹)'}</label>
              <input defaultValue={Math.round((settings.maxOutstandingPaise || 50000000) / 100)} id="ws-cred-max" type="number" className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">{isHindi ? 'शर्तें' : 'Credit Terms'}</label>
              <input defaultValue={settings.terms || ''} id="ws-cred-terms" className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <Button
              size="sm"
              onClick={async () => {
                const tenure = Number((document.getElementById('ws-cred-tenure') as HTMLInputElement)?.value || 30);
                const maxRupees = Number((document.getElementById('ws-cred-max') as HTMLInputElement)?.value || 500000);
                const terms = (document.getElementById('ws-cred-terms') as HTMLInputElement)?.value || '';
                await api.patch('/wholesalers/erp/credit/settings', {
                  defaultTenureDays: tenure,
                  maxOutstandingPaise: maxRupees * 100,
                  terms,
                });
                await qc.invalidateQueries({ queryKey: ['ws-erp-credit'] });
                notify(isHindi ? 'क्रेडिट नीति सहेजी गई' : 'Credit settings updated');
              }}
            >
              {isHindi ? 'नीति सहेजें' : 'Save Settings'}
            </Button>
          </div>
        </Card>

        {/* Independent Retailer Credit Accounts */}
        <Card className="p-5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-blue-600" />
              {isHindi ? 'स्वतंत्र खुदरा विक्रेता उधार खाते' : 'Independent Per-Retailer Credit Ledgers'}
            </h3>
            <div className="flex gap-1.5 text-xs">
              {(['all', 'outstanding', 'overdue'] as const).map((cf) => (
                <button
                  key={cf}
                  type="button"
                  onClick={() => setCreditFilter(cf)}
                  className={`px-3 py-1 rounded-lg font-bold capitalize ${
                    creditFilter === cf ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
                  }`}
                >
                  {cf === 'all' ? (isHindi ? 'सभी' : 'All') : cf === 'outstanding' ? (isHindi ? 'बकाया' : 'Outstanding') : isHindi ? 'अतिदेय' : 'Overdue'}
                </button>
              ))}
            </div>
          </div>
          {accounts.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'कोई क्रेडिट खाता या अनुरोध नहीं।' : 'No credit requests or accounts yet.'}</p>
          ) : (
            accounts.map(
              (a: {
                _id: string;
                buyerId?: { fullName?: string; mobile?: string };
                creditLimitPaise: number;
                outstandingPaise: number;
                durationDays: number;
                nextDueDate?: string;
                status: string;
              }) => (
                <div key={a._id} className="p-4 rounded-xl border flex flex-wrap justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="font-black text-sm text-slate-900">
                      {a.buyerId?.fullName || 'Retailer'} (+91 {a.buyerId?.mobile})
                    </div>
                    <div className="text-slate-600">
                      {isHindi ? 'सीमा:' : 'Limit:'} <b>{formatINR(a.creditLimitPaise)}</b> · {isHindi ? 'बकाया:' : 'Outstanding:'}{' '}
                      <b className="text-amber-700">{formatINR(a.outstandingPaise)}</b> · {a.durationDays}d
                      {a.nextDueDate ? ` · Due ${formatDateIST(a.nextDueDate)}` : ''}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={a.status} />
                    <Button size="sm" variant="secondary" onClick={() => setLedgerAcctId(a._id)}>
                      {isHindi ? 'लेज़र और भुगतान' : 'Ledger & Repay'}
                    </Button>
                    <Button size="sm" variant="secondary" onClick={() => downloadCreditCsv(a._id)}>
                      <Download className="w-3.5 h-3.5 mr-1" /> CSV
                    </Button>
                    {a.status === 'pending' && (
                      <>
                        <Button
                          size="sm"
                          onClick={async () => {
                            try {
                              await api.post(`/wholesalers/erp/credit/requests/${a._id}/decide`, {
                                decision: 'active',
                                creditLimitRupees: Math.max(1000, Math.round((a.creditLimitPaise || 2500000) / 100)),
                                durationDays: a.durationDays || 30,
                              });
                              await qc.invalidateQueries({ queryKey: ['ws-erp-credit'] });
                              notify(isHindi ? 'क्रेडिट अनुरोध स्वीकृत किया गया' : 'Retailer credit account approved & activated');
                            } catch (err) {
                              notify(getApiError(err));
                            }
                          }}
                        >
                          {isHindi ? 'स्वीकृत' : 'Approve'}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.post(`/wholesalers/erp/credit/requests/${a._id}/decide`, {
                                decision: 'rejected',
                                reason: 'Declined after wholesaler credit assessment',
                              });
                              await qc.invalidateQueries({ queryKey: ['ws-erp-credit'] });
                              notify(isHindi ? 'क्रेडिट अनुरोध अस्वीकार किया गया' : 'Credit request declined');
                            } catch (err) {
                              notify(getApiError(err));
                            }
                          }}
                        >
                          {isHindi ? 'अस्वीकार' : 'Reject'}
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )
            )
          )}
        </Card>

        {ledgerAcctId && ledgerData && (
          <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
            <Card className="max-w-3xl w-full p-6 space-y-4 max-h-[90vh] overflow-y-auto text-xs">
              <div className="flex justify-between items-center border-b pb-3">
                <h3 className="text-base font-black text-slate-900">
                  {ledgerData.account?.buyerId?.fullName} — {isHindi ? 'क्रेडिट खाता बही' : 'Independent Credit Ledger'}
                </h3>
                <button type="button" onClick={() => setLedgerAcctId(null)} className="p-1.5 rounded-lg hover:bg-slate-100"><X className="w-4 h-4" /></button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api.post(`/wholesalers/erp/credit/${ledgerAcctId}/repayment`, {
                      amountPaise: toPaiseInput(Number(repayForm.amountRupees)),
                      paymentMethod: repayForm.method,
                      paymentReference: repayForm.reference || undefined,
                      notes: repayForm.notes || undefined,
                    });
                    setRepayForm({ amountRupees: '', method: 'upi', reference: '', notes: '' });
                    await Promise.all([
                      qc.invalidateQueries({ queryKey: ['ws-erp-credit-ledger', ledgerAcctId] }),
                      qc.invalidateQueries({ queryKey: ['ws-erp-credit'] }),
                    ]);
                    notify(isHindi ? 'भुगतान बही में दर्ज किया गया' : 'Repayment recorded in ledger');
                  } catch (err) {
                    notify(getApiError(err));
                  }
                }}
                className="grid sm:grid-cols-4 gap-2 p-3 rounded-xl bg-blue-50/70 border border-blue-100"
              >
                <input required type="number" placeholder={isHindi ? 'राशि (₹)' : 'Amount (₹)'} value={repayForm.amountRupees} onChange={(e) => setRepayForm({ ...repayForm, amountRupees: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
                <select value={repayForm.method} onChange={(e) => setRepayForm({ ...repayForm, method: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white">
                  <option value="upi">UPI</option>
                  <option value="neft">NEFT / RTGS</option>
                  <option value="cash">Cash</option>
                  <option value="cheque">Cheque</option>
                </select>
                <input placeholder="UTR / Ref" value={repayForm.reference} onChange={(e) => setRepayForm({ ...repayForm, reference: e.target.value })} className="h-9 px-2.5 border rounded-lg bg-white" />
                <Button size="sm" type="submit">{isHindi ? 'वसूली दर्ज करें' : 'Record Repayment'}</Button>
              </form>

              <div className="space-y-2">
                {(ledgerData.transactions || []).map((t: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; paymentMethod?: string; createdAt: string }) => (
                  <div key={t._id} className="p-2.5 rounded-xl border flex justify-between items-center">
                    <div>
                      <b className="font-mono text-blue-700">{t.transactionRef}</b> · <Badge tone={t.type === 'repayment' ? 'blue' : 'amber'}>{t.type}</Badge> · {formatDateIST(t.createdAt)}
                    </div>
                    <div className="text-right">
                      <b>{formatINR(t.amountPaise)}</b>
                      <div className="text-[11px] text-slate-500">Bal: {formatINR(t.balanceAfterPaise)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'invoices') {
    const invoices = invData?.invoices || [];
    const cfg = invData?.invoiceConfig || {};
    return (
      <div className="space-y-5">
        {/* Generate Invoice / Challan / Note + Configure Series */}
        <div className="grid lg:grid-cols-2 gap-4">
          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <FileText className="w-4 h-4 text-blue-600" />
              {isHindi ? 'GST कर चालान, प्रोफॉर्मा, चालान, क्रेडिट/डेबिट नोट बनाएँ' : 'Generate Tax Invoice, Proforma, Challan, Credit or Debit Note'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const res = await api.post('/wholesalers/erp/invoices', {
                    orderId: createInvForm.orderId || orders[0]?._id,
                    documentType: createInvForm.documentType,
                    notes: createInvForm.notes || undefined,
                  });
                  await qc.invalidateQueries({ queryKey: ['ws-erp-invoices'] });
                  notify(res.data.message);
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-3 gap-2.5"
            >
              <select value={createInvForm.orderId || orders[0]?._id || ''} onChange={(e) => setCreateInvForm({ ...createInvForm, orderId: e.target.value })} className="h-9 px-2.5 border rounded-xl bg-white">
                {orders.map((o: { _id: string; orderNumber: string; totalPaise: number }) => (
                  <option key={o._id} value={o._id}>{o.orderNumber} ({formatINR(o.totalPaise)})</option>
                ))}
              </select>
              <select value={createInvForm.documentType} onChange={(e) => setCreateInvForm({ ...createInvForm, documentType: e.target.value as 'tax_invoice' })} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="tax_invoice">Tax Invoice</option>
                <option value="proforma_invoice">Proforma Invoice</option>
                <option value="delivery_challan">Delivery Challan</option>
                <option value="credit_note">Credit Note</option>
                <option value="debit_note">Debit Note</option>
              </select>
              <Button size="sm" type="submit">{isHindi ? 'दस्तावेज़ बनाएँ' : 'Generate Document'}</Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'चालान संख्या श्रृंखला कॉन्फ़िगरेशन' : 'Invoice Number Series'}</h3>
            <div className="flex items-center gap-2">
              <input
                value={seriesPrefix || cfg.seriesPrefix || 'RH-INV'}
                onChange={(e) => setSeriesPrefix(e.target.value)}
                className="flex-1 h-9 px-3 border rounded-xl font-mono uppercase"
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={async () => {
                  await api.patch('/wholesalers/erp/invoice-series', { seriesPrefix: seriesPrefix || cfg.seriesPrefix || 'RH-INV' });
                  await qc.invalidateQueries({ queryKey: ['ws-erp-invoices'] });
                  notify(isHindi ? 'चालान श्रृंखला सहेजी गई' : 'Invoice series updated');
                }}
              >
                {isHindi ? 'श्रृंखला सहेजें' : 'Save Series'}
              </Button>
            </div>
            <p className="text-slate-500">Next sequence: #{cfg.nextSeq || 1001}</p>
          </Card>
        </div>

        {/* Filter & Invoices List */}
        <Card className="p-4 flex flex-wrap gap-1.5">
          {['all', 'tax_invoice', 'proforma_invoice', 'delivery_challan', 'credit_note', 'debit_note'].map((dt) => (
            <button
              key={dt}
              type="button"
              onClick={() => setDocTypeFilter(dt)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold capitalize ${
                docTypeFilter === dt ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'
              }`}
            >
              {dt.replace(/_/g, ' ')}
            </button>
          ))}
        </Card>

        <div className="space-y-3">
          {invoices.map((inv: { _id: string; invoiceNumber: string; documentType: string; orderNumber?: string; buyerTaxInfo?: { name?: string }; cgstPaise: number; sgstPaise: number; igstPaise: number; subtotalPaise: number; totalPaise: number; status: string; createdAt: string }) => (
            <Card key={inv._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-black text-sm text-blue-700">{inv.invoiceNumber}</span>
                  <Badge>{inv.documentType.replace(/_/g, ' ')}</Badge>
                  <StatusPill status={inv.status} />
                </div>
                <p className="text-slate-600 mt-1">
                  {inv.buyerTaxInfo?.name || 'Retailer'} · {inv.orderNumber} · Taxable {formatINR(inv.subtotalPaise)} · CGST {formatINR(inv.cgstPaise)} + SGST {formatINR(inv.sgstPaise)} + IGST {formatINR(inv.igstPaise)} · Total <b>{formatINR(inv.totalPaise)}</b>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => downloadAuthenticatedFile(`/wholesalers/erp/invoices/${inv._id}/pdf`, `${inv.invoiceNumber}.pdf`)}>
                  <Download className="w-3.5 h-3.5 mr-1" /> PDF
                </Button>
                <Button size="sm" variant="secondary" onClick={() => window.print()}>
                  <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'प्रिंट' : 'Print'}
                </Button>
                <Button
                  size="sm"
                  onClick={async () => {
                    await api.post(`/wholesalers/erp/invoices/${inv._id}/send`);
                    await qc.invalidateQueries({ queryKey: ['ws-erp-invoices'] });
                    notify(isHindi ? `चालान ${inv.invoiceNumber} भेजा गया` : `Invoice ${inv.invoiceNumber} sent to retailer`);
                  }}
                >
                  <Send className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'खरीदार को भेजें' : 'Send to Retailer'}
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  if (mode === 'commissions') {
    const s = commData?.summary || {};
    const entries = commData?.entries || [];
    const commOrders = commData?.orders || [];
    return (
      <div className="space-y-5">
        <div className="grid sm:grid-cols-3 gap-3">
          <StatCard label={isHindi ? 'कुल प्लेटफ़ॉर्म कमीशन' : 'Total Platform Commission'} value={formatINR(s.totalCommissionPaise)} tone="amber" icon={<Percent className="w-4 h-4" />} />
          <StatCard label={isHindi ? 'रद्द / वापस कमीशन' : 'Reversed Commission'} value={formatINR(s.reversedPaise)} tone="blue" />
          <StatCard label={isHindi ? 'लेज़र प्रविष्टियाँ' : 'Commission Ledger Entries'} value={s.ledgerCount ?? entries.length} />
        </div>

        <Card className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'ऑर्डर-वार कमीशन और शुद्ध विक्रेता आय' : 'Order-Wise Commission & Net Wholesaler Receivable'}</h3>
          {commOrders.length === 0 ? (
            <p className="text-slate-500">{isHindi ? 'कोई ऑर्डर कमीशन रिकॉर्ड नहीं।' : 'No order commission records yet.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="border-b text-slate-500 uppercase">
                  <tr>
                    <th className="py-2 pr-3">{isHindi ? 'ऑर्डर नंबर' : 'Order #'}</th>
                    <th className="pr-3">{isHindi ? 'स्थिति' : 'Status'}</th>
                    <th className="pr-3">{isHindi ? 'कुल राशि' : 'Order Total'}</th>
                    <th className="pr-3">{isHindi ? 'कमीशन कटौती' : 'Commission'}</th>
                    <th>{isHindi ? 'शुद्ध देय' : 'Net Payable'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {commOrders.map((o: { _id: string; orderNumber: string; status: string; totalPaise: number; platformFeePaise?: number; sellerPayablePaise?: number }) => (
                    <tr key={o._id}>
                      <td className="py-2 pr-3 font-black text-slate-900">{o.orderNumber}</td>
                      <td className="pr-3"><StatusPill status={o.status} /></td>
                      <td className="pr-3">{formatINR(o.totalPaise)}</td>
                      <td className="pr-3 text-amber-700 font-bold">{formatINR(o.platformFeePaise || 0)}</td>
                      <td className="font-bold text-blue-700">{formatINR(o.sellerPayablePaise || 0)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // FINANCE & PAYOUTS
  const m = finData?.metrics || {};
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap justify-between items-center gap-2">
        <h2 className="text-base font-black text-slate-900">{isHindi ? 'वित्त सारांश और बैंक सेटलमेंट स्टेटमेंट' : 'Finance Overview & Payout Statements'}</h2>
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={() => downloadAuthenticatedFile('/wholesalers/erp/finance/payouts/export?format=csv', 'wholesaler-payouts.csv')}>
            <Download className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पेआउट CSV' : 'Payout CSV'}
          </Button>
          <Button size="sm" variant="secondary" onClick={() => downloadAuthenticatedFile('/wholesalers/erp/finance/payouts/export?format=pdf', 'wholesaler-payouts.pdf')}>
            <Download className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'पेआउट PDF' : 'Payout PDF'}
          </Button>
        </div>
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label={isHindi ? 'कुल GMV' : 'Gross GMV'} value={formatINR(m.gmvPaise)} icon={<Wallet className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'कर-पूर्व थोक बिक्री' : 'Gross Revenue (Ex-Tax)'} value={formatINR(m.grossRevenuePaise)} />
        <StatCard label={isHindi ? 'प्लेटफ़ॉर्म कमीशन' : 'Platform Commission'} value={formatINR(m.platformCommissionPaise)} tone="amber" />
        <StatCard label={isHindi ? 'लागू GST कर' : 'Applicable Taxes'} value={formatINR(m.applicableTaxesPaise)} />
        <StatCard label={isHindi ? 'शुद्ध थोक विक्रेता देय' : 'Net Seller Payable'} value={formatINR(m.netPayablePaise)} tone="blue" />
        <StatCard label={isHindi ? 'लंबित सेटलमेंट' : 'Pending Settlement'} value={formatINR(m.pendingSettlementPaise)} tone="amber" />
        <StatCard label={isHindi ? 'पूर्ण पेआउट' : 'Completed Payouts'} value={formatINR(m.completedSettlementPaise)} tone="blue" />
        <StatCard label={isHindi ? 'उपलब्ध शेष' : 'Available Balance'} value={formatINR(m.availableBalancePaise)} />
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <Card className="p-5 space-y-2.5 text-xs">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'भुगतान लेनदेन' : 'Payment Transactions'}</h3>
          {(finData?.payments || []).map((p: { _id: string; paymentRef: string; mode: string; amountPaise: number; status: string; orderId?: { orderNumber?: string } }) => (
            <div key={p._id} className="p-2.5 rounded-xl border flex justify-between items-center">
              <div><b className="font-mono">{p.paymentRef}</b> · {p.orderId?.orderNumber} ({p.mode.toUpperCase()})</div>
              <div className="flex items-center gap-2"><b>{formatINR(p.amountPaise)}</b><StatusPill status={p.status} /></div>
            </div>
          ))}
        </Card>

        <Card className="p-5 space-y-2.5 text-xs">
          <h3 className="text-sm font-black text-slate-900">{isHindi ? 'बैंक निपटान व पेआउट इतिहास' : 'Settlements & Payout History'}</h3>
          {(finData?.settlements || []).map((s: { _id: string; settlementRef: string; grossPaise: number; platformFeePaise: number; netPayablePaise: number; utrNumber?: string; status: string }) => (
            <div key={s._id} className="p-2.5 rounded-xl border flex justify-between items-center">
              <div>
                <b className="font-mono">{s.settlementRef}</b> · Gross {formatINR(s.grossPaise)} · Fee {formatINR(s.platformFeePaise)} {s.utrNumber ? `· UTR ${s.utrNumber}` : ''}
              </div>
              <div className="flex items-center gap-2"><b>{formatINR(s.netPayablePaise)}</b><StatusPill status={s.status} /></div>
            </div>
          ))}
        </Card>
      </div>
    </div>
  );
}
