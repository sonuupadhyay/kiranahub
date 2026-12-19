import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Box, Layers, ShieldAlert } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card, StatCard } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { ConfirmDialog, ToolbarBar, downloadRowsAsCsv } from './AdminShared';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatus } from '../../i18n/helpers';

export function AdminFinanceCredit({ tab, onNotify }: { tab: string; onNotify: (m: string) => void }) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
  const [paySubTab, setPaySubTab] = useState<'all' | 'b2c' | 'b2b' | 'failed' | 'ledger'>('all');
  const [payModeFilter, setPayModeFilter] = useState('');
  const [settlementFilter, setSettlementFilter] = useState<'' | 'settled' | 'pending'>('');
  const [overdueOnly, setOverdueOnly] = useState(false);

  useEffect(() => {
    const sub = searchParams.get('subtab');
    if (sub === 'all' || sub === 'b2c' || sub === 'b2b' || sub === 'failed' || sub === 'ledger') {
      setPaySubTab(sub);
    } else if (tab === 'payments') {
      setPaySubTab('all');
    }
    const sf = searchParams.get('settlementFilter');
    setSettlementFilter(sf === 'settled' || sf === 'pending' ? sf : '');
    setOverdueOnly(searchParams.get('overdue') === 'true');
  }, [tab, searchParams]);
  const [selectedLenderId, setSelectedLenderId] = useState('');
  const [credForm, setCredForm] = useState({ apiKey: '', apiSecret: '', webhookUrl: '', webhookSecret: '', environment: 'sandbox' as 'sandbox' | 'production' });
  const [creditChartMode, setCreditChartMode] = useState<'3d' | '2d'>('3d');
  const [confirmState, setConfirmState] = useState<{
    title: string;
    desc: string;
    tone?: 'primary' | 'danger';
    action: (reason: string) => Promise<void>;
  } | null>(null);
  const [lenderForm, setLenderForm] = useState({
    code: 'BHOPAL_NBFC_SANDBOX',
    name: 'Partner NBFC Lending (Sandbox)',
    rbiRegulatedEntityName: 'Sandbox FinServ NBFC Pvt. Ltd.',
    minRupees: '500',
    maxRupees: '500000',
  });

  const paymentsQ = useQuery({
    queryKey: ['admin-payments'],
    queryFn: async () => (await api.get('/admin/payments')).data.data,
    enabled: tab === 'payments',
  });
  const financeSummaryQ = useQuery({
    queryKey: ['admin-finance-summary'],
    queryFn: async () => (await api.get('/admin/finance/summary')).data.data,
    enabled: tab === 'payments' || tab === 'refunds' || tab === 'settlements',
  });
  const refundsQ = useQuery({
    queryKey: ['admin-refunds'],
    queryFn: async () => (await api.get('/admin/refunds')).data.data,
    enabled: tab === 'refunds',
  });
  const settlementsQ = useQuery({
    queryKey: ['admin-settlements'],
    queryFn: async () => (await api.get('/admin/settlements')).data.data,
    enabled: tab === 'settlements',
  });
  const creditQ = useQuery({
    queryKey: ['admin-credit-monitoring'],
    queryFn: async () => (await api.get('/admin/credit-monitoring')).data.data,
    enabled: ['shopkeeper-credit', 'supplier-credit', 'lender-management', 'lender-transactions', 'credit-analytics'].includes(tab),
  });

  const runConfirm = async (reason: string) => {
    if (!confirmState) return;
    try {
      await confirmState.action(reason);
      setConfirmState(null);
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  return (
    <div className="space-y-4">
      <ConfirmDialog
        open={Boolean(confirmState)}
        title={confirmState?.title || ''}
        description={confirmState?.desc || ''}
        requireReason
        tone={confirmState?.tone}
        onCancel={() => setConfirmState(null)}
        onConfirm={runConfirm}
      />

      {/* MODULE 16: Payment Management + Finance Summary & Double-Entry Ledger */}
      {tab === 'payments' && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard label={isHindi ? 'सकल GMV' : 'Gross GMV'} value={formatINR(financeSummaryQ.data?.gmvPaise)} />
            <StatCard label={isHindi ? 'प्लेटफ़ॉर्म कमीशन' : 'Commission Revenue'} value={formatINR(financeSummaryQ.data?.commissionPaise)} tone="blue" />
            <StatCard label={isHindi ? 'कुल कर (GST) / रिफंड' : 'Taxes / Refunds'} value={`${formatINR(financeSummaryQ.data?.taxPaise)} / ${formatINR(financeSummaryQ.data?.refundsPaise)}`} tone="amber" />
            <StatCard label={isHindi ? 'प्राप्य / देय (Payables)' : 'Receivables / Payables'} value={`${formatINR(financeSummaryQ.data?.receivablesPaise)} / ${formatINR(financeSummaryQ.data?.payablesPaise)}`} />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
              {[
                { id: 'all', label: isHindi ? 'सभी लेनदेन' : 'All Transactions' },
                { id: 'b2c', label: isHindi ? 'B2C भुगतान' : 'B2C Payments' },
                { id: 'b2b', label: isHindi ? 'B2B भुगतान' : 'B2B Payments' },
                { id: 'failed', label: isHindi ? 'विफल लेनदेन' : 'Failed' },
                { id: 'ledger', label: isHindi ? 'डबल-एंट्री लेजर' : 'Double-Entry Ledger' },
              ].map((st) => (
                <button
                  key={st.id}
                  type="button"
                  onClick={() => setPaySubTab(st.id as typeof paySubTab)}
                  className={`px-3 py-1.5 rounded-lg transition ${paySubTab === st.id ? 'bg-blue-600 text-white shadow-xs' : 'text-slate-600'}`}
                >
                  {st.label}
                </button>
              ))}
            </div>
            {paySubTab !== 'ledger' && (
              <select
                value={payModeFilter}
                onChange={(e) => setPayModeFilter(e.target.value)}
                className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white font-semibold"
              >
                <option value="">{isHindi ? 'सभी भुगतान माध्यम' : 'All Modes'}</option>
                <option value="upi">{translatePaymentMode('upi', t)}</option>
                <option value="card">{isHindi ? 'कार्ड' : 'Card'}</option>
                <option value="cash">{isHindi ? 'नकद (COD)' : 'COD / Cash'}</option>
                <option value="wallet">{isHindi ? 'वॉलेट' : 'Wallet'}</option>
                <option value="shopkeeper_credit">{isHindi ? 'खाता क्रेडिट' : 'Khata Credit'}</option>
                <option value="supplier_credit">{isHindi ? 'सप्लायर क्रेडिट' : 'Supplier Credit'}</option>
              </select>
            )}
          </div>

          <ToolbarBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder={isHindi ? 'भुगतान संदर्भ, गेटवे या विधि से फ़िल्टर करें...' : 'Filter by payment ref, gateway or method...'}
            onExportCsv={() =>
              downloadRowsAsCsv(
                paySubTab === 'ledger' ? 'financial-ledger.csv' : 'payments.csv',
                paySubTab === 'ledger' ? financeSummaryQ.data?.ledger || [] : paymentsQ.data || []
              )
            }
          />

          {paySubTab === 'ledger' ? (
            <Card className="p-4 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'प्रविष्टि संदर्भ' : 'Entry Ref'}</th>
                    <th>{isHindi ? 'डोमेन' : 'Domain'}</th>
                    <th>{isHindi ? 'संदर्भ' : 'Reference'}</th>
                    <th>{isHindi ? 'डेबिट' : 'Debit'}</th>
                    <th>{isHindi ? 'क्रेडिट' : 'Credit'}</th>
                    <th>{isHindi ? 'विवरण' : 'Description'}</th>
                    <th>{isHindi ? 'समय' : 'Time'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(financeSummaryQ.data?.ledger || [])
                    .filter((l: Record<string, unknown>) => !search || JSON.stringify(l).toLowerCase().includes(search.toLowerCase()))
                    .map((l: Record<string, unknown>) => (
                      <tr key={String(l._id)}>
                        <td className="py-2 font-mono font-bold">{String(l.entryRef)}</td>
                        <td className="uppercase">{String(l.domain)}</td>
                        <td>{String(l.referenceType)} #{String(l.referenceId)}</td>
                        <td className="font-bold text-rose-700">{formatINR(Number(l.debitPaise || 0))}</td>
                        <td className="font-bold text-emerald-700">{formatINR(Number(l.creditPaise || 0))}</td>
                        <td>{String(l.description)}</td>
                        <td>{formatDateIST(String(l.createdAt))}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </Card>
          ) : (
            <Card className="p-4 overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2">{isHindi ? 'भुगतान संदर्भ' : 'Payment Ref'}</th>
                    <th>{isHindi ? 'ऑर्डर / चैनल' : 'Order / Channel'}</th>
                    <th>{isHindi ? 'विधि' : 'Method'}</th>
                    <th>{isHindi ? 'राशि' : 'Amount'}</th>
                    <th>{t('common:labels.status')}</th>
                    <th>{isHindi ? 'समय' : 'Time'}</th>
                    <th>{isHindi ? 'निरीक्षण' : 'Inspect'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(paymentsQ.data || [])
                    .filter((p: Record<string, unknown>) => {
                      if (search && !JSON.stringify(p).toLowerCase().includes(search.toLowerCase())) return false;
                      if (payModeFilter && String(p.mode).toLowerCase() !== payModeFilter) return false;
                      const ord = p.orderId as { orderType?: string } | undefined;
                      if (paySubTab === 'b2c' && ord?.orderType !== 'b2c') return false;
                      if (paySubTab === 'b2b' && ord?.orderType !== 'b2b') return false;
                      if (paySubTab === 'failed' && p.status !== 'failed') return false;
                      return true;
                    })
                    .map((p: Record<string, unknown>) => {
                      const ord = p.orderId as { orderNumber?: string; orderType?: string } | undefined;
                      return (
                        <tr key={String(p._id)}>
                          <td className="py-2 font-bold">{String(p.paymentRef)}</td>
                          <td>{ord?.orderNumber || '—'} {ord?.orderType ? `(${ord.orderType.toUpperCase()})` : ''}</td>
                          <td>{translatePaymentMode(String(p.mode), t)} ({String(p.gateway || 'platform')})</td>
                          <td className="font-bold">{formatINR(Number(p.amountPaise || 0))}</td>
                          <td>
                            <Badge tone={p.status === 'verified' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>
                              {translateStatus(String(p.status), t)}
                            </Badge>
                          </td>
                          <td>{formatDateIST(String(p.createdAt))}</td>
                          <td>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => navigate(`/admin/records/payment/${String(p._id)}?from=payments`)}
                            >
                              {t('common:actions.viewDetails')}
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                </tbody>
              </table>
            </Card>
          )}
        </>
      )}

      {/* MODULE 17: Refund Management */}
      {tab === 'refunds' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'रिफंड संदर्भ' : 'Refund Ref'}</th>
                <th>{isHindi ? 'राशि' : 'Amount'}</th>
                <th>{isHindi ? 'कारण' : 'Reason'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{t('common:labels.actions')}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(refundsQ.data || []).map((r: { _id: string; refundRef: string; amountPaise: number; reason: string; status: string }) => (
                <tr key={r._id}>
                  <td className="py-2 font-bold">{r.refundRef}</td>
                  <td className="font-bold">{formatINR(r.amountPaise)}</td>
                  <td>{r.reason}</td>
                  <td><Badge tone={r.status === 'processed' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}>{translateStatus(r.status, t)}</Badge></td>
                  <td className="flex gap-2 py-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/refund/${r._id}?from=refunds`)}
                    >
                      {t('common:actions.viewDetails')}
                    </Button>
                    {r.status !== 'processed' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          setConfirmState({
                            title: isHindi ? `रिफंड ${r.refundRef} संसाधित करें?` : `Process Refund ${r.refundRef}?`,
                            desc: isHindi
                              ? `${formatINR(r.amountPaise)} का सत्यापित रिफंड जारी करता है और अपरिवर्तनीय लेजर रिवर्सल दर्ज करता है।`
                              : `Issues verified refund of ${formatINR(r.amountPaise)} and records immutable ledger reversal.`,
                            action: async (reason) => {
                              await api.patch(`/admin/refunds/${r._id}`, { status: 'processed', notes: reason });
                              qc.invalidateQueries({ queryKey: ['admin-refunds'] });
                              onNotify(isHindi ? `रिफंड ${r.refundRef} संसाधित हुआ` : `Refund ${r.refundRef} processed`);
                            },
                          })
                        }
                      >
                        {isHindi ? 'रिफंड संसाधित करें' : 'Process Refund'}
                      </Button>
                    )}
                    {r.status === 'requested' && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setConfirmState({
                            title: isHindi ? `रिफंड ${r.refundRef} अस्वीकृत करें?` : `Reject Refund ${r.refundRef}?`,
                            desc: isHindi ? 'ऑडिट लॉग के साथ रिफंड अनुरोध अस्वीकृत चिह्नित करता है।' : 'Marks refund request rejected with audit log.',
                            tone: 'danger',
                            action: async (reason) => {
                              await api.patch(`/admin/refunds/${r._id}`, { status: 'rejected', notes: reason });
                              qc.invalidateQueries({ queryKey: ['admin-refunds'] });
                              onNotify(isHindi ? `रिफंड ${r.refundRef} अस्वीकृत` : `Refund ${r.refundRef} rejected`);
                            },
                          })
                        }
                      >
                        {t('admin:records.rejectBtn')}
                      </Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 18: Settlement Management */}
      {tab === 'settlements' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="font-extrabold text-sm">{isHindi ? 'विक्रेता निपटान व मिलान बैच' : 'Seller Settlement & Reconciliation Batches'}</h3>
              <p className="text-xs text-slate-500">{isHindi ? 'प्लेटफ़ॉर्म शुल्क व सत्यापित रिफंड के बाद शुद्ध देय की गणना करता है।' : 'Computes net payable after platform fee & verified refunds.'}</p>
            </div>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  const res = await api.post('/admin/settlements/generate');
                  qc.invalidateQueries({ queryKey: ['admin-settlements'] });
                  onNotify(res.data.message || (isHindi ? 'निपटान बैच तैयार किया गया' : 'Settlement batch generated'));
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {isHindi ? 'लंबित निपटान बैच बनाएं' : 'Generate Pending Settlement Batch'}
            </Button>
          </Card>

          <Card className="p-4 overflow-x-auto space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
                {[
                  { id: '', label: isHindi ? 'सभी निपटान' : 'All Settlements' },
                  { id: 'settled', label: isHindi ? 'निपटाए गए (Payouts)' : 'Settled Payouts' },
                  { id: 'pending', label: isHindi ? 'लंबित / विफल' : 'Pending / Failed' },
                ].map((opt) => (
                  <button
                    key={opt.id || 'all'}
                    onClick={() => {
                      const val = opt.id as '' | 'settled' | 'pending';
                      setSettlementFilter(val);
                      if (val) setSearchParams({ tab: 'settlements', settlementFilter: val }, { replace: true });
                      else setSearchParams({ tab: 'settlements' }, { replace: true });
                    }}
                    className={`px-3 py-1 rounded-lg transition-colors ${
                      settlementFilter === opt.id ? 'bg-blue-600 text-white' : 'text-slate-600 hover:bg-white/70'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'निपटान संदर्भ' : 'Settlement Ref'}</th>
                  <th>{isHindi ? 'विक्रेता' : 'Seller'}</th>
                  <th>{isHindi ? 'सकल' : 'Gross'}</th>
                  <th>{isHindi ? 'कमीशन' : 'Commission'}</th>
                  <th>{isHindi ? 'शुद्ध देय' : 'Net Payable'}</th>
                  <th>{t('common:labels.status')}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(settlementsQ.data || [])
                  .filter((s: { status: string }) => {
                    if (settlementFilter === 'settled') return s.status === 'settled';
                    if (settlementFilter === 'pending') return s.status !== 'settled';
                    return true;
                  })
                  .map((s: { _id: string; settlementRef: string; sellerType: string; grossPaise: number; commissionPaise: number; netPayablePaise: number; status: string }) => (
                  <tr key={s._id}>
                    <td className="py-2 font-bold">{s.settlementRef}</td>
                    <td className="uppercase">{s.sellerType}</td>
                    <td>{formatINR(s.grossPaise)}</td>
                    <td className="text-amber-700">{formatINR(s.commissionPaise)}</td>
                    <td className="font-extrabold text-emerald-700">{formatINR(s.netPayablePaise)}</td>
                    <td><Badge tone={s.status === 'settled' ? 'green' : 'amber'}>{translateStatus(s.status, t)}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/settlement/${s._id}?from=settlements`)}
                      >
                        {t('common:actions.viewDetails')}
                      </Button>
                      {s.status !== 'settled' && (
                        <Button
                          size="sm"
                          onClick={() =>
                            setConfirmState({
                              title: isHindi ? `${s.settlementRef} निपटाया चिह्नित करें?` : `Mark ${s.settlementRef} Settled?`,
                              desc: isHindi ? `${formatINR(s.netPayablePaise)} के लिए बैंक भुगतान UTR/संदर्भ दर्ज करें।` : `Enter bank payout UTR/reference for ${formatINR(s.netPayablePaise)}.`,
                              action: async (reason) => {
                                await api.patch(`/admin/settlements/${s._id}/settle`, { utrNumber: reason });
                                qc.invalidateQueries({ queryKey: ['admin-settlements'] });
                                onNotify(isHindi ? `निपटान ${s.settlementRef} मिलान व निपटाया गया` : `Settlement ${s.settlementRef} reconciled & settled`);
                              },
                            })
                          }
                        >
                          {isHindi ? 'निपटाया चिह्नित करें' : 'Mark Settled'}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 19: Shopkeeper Credit Monitoring (Isolated Ledger) */}
      {tab === 'shopkeeper-credit' && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-blue-50 border border-blue-100 text-xs text-blue-900">
            <span>
              {isHindi
                ? 'दुकानदार डिजिटल खाता पूर्णतः द्विपक्षीय खुदरा क्रेडिट खाते हैं, जो B2B आपूर्तिकर्ता क्रेडिट और ऋणदाता ऋणों से अलग हैं।'
                : 'Shopkeeper Digital Khata accounts are strictly bilateral retail credit accounts, isolated from B2B Supplier Credit and Lender loans.'}
            </span>
            <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
              <input type="checkbox" checked={overdueOnly} onChange={(e) => setOverdueOnly(e.target.checked)} />
              {isHindi ? 'केवल अतिदेय खाते' : 'Overdue Only'}
            </label>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'दुकान' : 'Shop'}</th>
                <th>{isHindi ? 'ग्राहक' : 'Customer'}</th>
                <th>{isHindi ? 'क्रेडिट सीमा' : 'Credit Limit'}</th>
                <th>{isHindi ? 'बकाया' : 'Outstanding'}</th>
                <th>{isHindi ? 'देय तिथि' : 'Due Date'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'विवरण' : 'Details'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.shopkeeperCredit || [])
                .filter((a: Record<string, unknown>) => {
                  if (!overdueOnly) return true;
                  const due = a.nextDueDate ? new Date(String(a.nextDueDate)) : null;
                  return Number(a.outstandingPaise || 0) > 0 && due && due < new Date();
                })
                .map((a: Record<string, unknown>) => {
                  const due = a.nextDueDate ? new Date(String(a.nextDueDate)) : null;
                  const isOverdue = Number(a.outstandingPaise || 0) > 0 && due && due < new Date();
                  return (
                    <tr key={String(a._id)}>
                      <td className="py-2 font-bold">{(a.shopId as { name?: string })?.name || '—'}</td>
                      <td>{(a.customerId as { fullName?: string; mobile?: string })?.fullName} ({(a.customerId as { mobile?: string })?.mobile})</td>
                      <td>{formatINR(Number(a.creditLimitPaise || 0))}</td>
                      <td className="font-bold text-rose-700">{formatINR(Number(a.outstandingPaise || 0))}</td>
                      <td>
                        {a.nextDueDate ? formatDateIST(String(a.nextDueDate)) : `${String(a.durationDays)}d`}
                        {isOverdue && <Badge tone="red" className="ml-1">{isHindi ? 'अतिदेय' : 'OVERDUE'}</Badge>}
                      </td>
                      <td><Badge tone={a.status === 'active' ? 'green' : 'red'}>{translateStatus(String(a.status), t)}</Badge></td>
                      <td>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/admin/records/shopkeeper_credit/${String(a._id)}?from=shopkeeper-credit`)}
                        >
                          {t('common:actions.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                })}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 20: Supplier Credit Monitoring */}
      {tab === 'supplier-credit' && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-xs text-emerald-900">
            {isHindi
              ? 'थोक विक्रेता आपूर्तिकर्ता क्रेडिट खाते खुदरा खाता और तृतीय-पक्ष ऋणों से स्वतंत्र रूप से B2B व्यापार देय को नियंत्रित करते हैं।'
              : 'Wholesaler Supplier Credit accounts govern B2B trade payables independently from retail Khata and third-party loans.'}
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'थोक विक्रेता' : 'Wholesaler'}</th>
                <th>{isHindi ? 'बिज़नेस खरीदार' : 'Business Buyer'}</th>
                <th>{isHindi ? 'क्रेडिट सीमा' : 'Credit Limit'}</th>
                <th>{isHindi ? 'बकाया' : 'Outstanding'}</th>
                <th>{isHindi ? 'अवधि' : 'Duration'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'विवरण' : 'Details'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.supplierCredit || []).map((a: Record<string, unknown>) => (
                <tr key={String(a._id)}>
                  <td className="py-2 font-bold">{(a.wholesalerId as { companyName?: string })?.companyName || '—'}</td>
                  <td>{(a.buyerId as { fullName?: string; mobile?: string })?.fullName}</td>
                  <td>{formatINR(Number(a.creditLimitPaise || 0))}</td>
                  <td className="font-bold text-rose-700">{formatINR(Number(a.outstandingPaise || 0))}</td>
                  <td>{String(a.durationDays)} {isHindi ? 'दिन' : 'days'}</td>
                  <td><Badge tone={a.status === 'active' ? 'green' : 'amber'}>{translateStatus(String(a.status), t)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/supplier_credit/${String(a._id)}?from=supplier-credit`)}
                    >
                      {t('common:actions.viewDetails')}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 21: Lender Management */}
      {tab === 'lender-management' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <Card className="p-4 space-y-3">
            <h3 className="font-extrabold text-sm">{isHindi ? 'विनियमित ऋणदाता साझेदार कॉन्फ़िगर करें' : 'Configure Regulated Lending Partner'}</h3>
            <p className="text-[11px] text-slate-500">
              {isHindi
                ? 'लाइसेंस प्राप्त RBI NBFC क्रेडेंशियल जुड़ने तक सैंडबॉक्स एडाप्टर मोड स्पष्ट रूप से टेस्ट डेटा के रूप में टैग रहता है।'
                : 'Sandbox adapter mode is clearly tagged TEST DATA until licensed RBI NBFC credentials are connected.'}
            </p>
            <input value={lenderForm.code} onChange={(e) => setLenderForm({ ...lenderForm, code: e.target.value })} placeholder={isHindi ? 'पार्टनर कोड' : 'Partner Code'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={lenderForm.name} onChange={(e) => setLenderForm({ ...lenderForm, name: e.target.value })} placeholder={isHindi ? 'पार्टनर प्रदर्शन नाम' : 'Partner Display Name'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={lenderForm.rbiRegulatedEntityName} onChange={(e) => setLenderForm({ ...lenderForm, rbiRegulatedEntityName: e.target.value })} placeholder={isHindi ? 'RBI विनियमित इकाई नाम' : 'RBI Regulated Entity Name'} className="w-full px-3 py-2 text-xs rounded-xl border" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={lenderForm.minRupees} onChange={(e) => setLenderForm({ ...lenderForm, minRupees: e.target.value })} placeholder={isHindi ? 'न्यूनतम ₹' : 'Min ₹'} className="px-3 py-2 text-xs rounded-xl border" />
              <input type="number" value={lenderForm.maxRupees} onChange={(e) => setLenderForm({ ...lenderForm, maxRupees: e.target.value })} placeholder={isHindi ? 'अधिकतम ₹' : 'Max ₹'} className="px-3 py-2 text-xs rounded-xl border" />
            </div>
            <Button
              size="sm"
              className="w-full"
              onClick={async () => {
                try {
                  await api.post('/admin/lenders', {
                    code: lenderForm.code,
                    name: lenderForm.name,
                    rbiRegulatedEntityName: lenderForm.rbiRegulatedEntityName,
                    isMock: true,
                    minAmountPaise: toPaiseInput(Number(lenderForm.minRupees)),
                    maxAmountPaise: toPaiseInput(Number(lenderForm.maxRupees)),
                  });
                  qc.invalidateQueries({ queryKey: ['admin-credit-monitoring'] });
                  onNotify(isHindi ? 'ऋणदाता साझेदार कॉन्फ़िगरेशन सहेजा गया' : 'Lender partner configuration saved');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              {isHindi ? 'साझेदार एडाप्टर सहेजें' : 'Save Partner Adapter'}
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 space-y-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">{isHindi ? 'कोड' : 'Code'}</th>
                  <th>{isHindi ? 'साझेदार व RBI इकाई' : 'Partner & RBI Entity'}</th>
                  <th>{isHindi ? 'टिकट सीमा' : 'Ticket Limits'}</th>
                  <th>{isHindi ? 'मोड / स्वास्थ्य' : 'Mode / Health'}</th>
                  <th>{t('common:labels.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(creditQ.data?.lenderConfigs || []).map((l: { _id: string; code: string; name: string; rbiRegulatedEntityName: string; minAmountPaise: number; maxAmountPaise: number; isMock: boolean; environment?: string; healthStatus?: string; webhookUrl?: string }) => (
                  <tr key={l._id}>
                    <td className="py-2 font-bold">{l.code}</td>
                    <td>
                      <p className="font-semibold">{l.name}</p>
                      <p className="text-slate-500">{l.rbiRegulatedEntityName}</p>
                      {l.webhookUrl && <p className="text-[10px] font-mono text-slate-400">{l.webhookUrl}</p>}
                    </td>
                    <td>{formatINR(l.minAmountPaise)} – {formatINR(l.maxAmountPaise)}</td>
                    <td>
                      <Badge tone={l.isMock ? 'amber' : 'green'}>{l.environment || (l.isMock ? 'SANDBOX' : 'LIVE')}</Badge>{' '}
                      <Badge tone={l.healthStatus === 'healthy' ? 'green' : 'slate'}>{l.healthStatus || 'healthy'}</Badge>
                    </td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelectedLenderId(l._id);
                          setCredForm({ apiKey: '', apiSecret: '', webhookUrl: l.webhookUrl || '', webhookSecret: '', environment: (l.environment as 'sandbox' | 'production') || 'sandbox' });
                        }}
                      >
                        {isHindi ? 'क्रेडेंशियल' : 'Credentials'}
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={async () => {
                          const r = await api.post(`/admin/lenders/${l._id}/health-check`);
                          qc.invalidateQueries({ queryKey: ['admin-credit-monitoring'] });
                          onNotify(`${r.data.data.code}: ${r.data.data.healthStatus}`);
                        }}
                      >
                        {isHindi ? 'स्वास्थ्य जांच' : 'Health Check'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {selectedLenderId && (
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5 text-xs">
                <div className="flex justify-between items-center">
                  <span className="font-extrabold text-slate-800">{isHindi ? 'एन्क्रिप्टेड API क्रेडेंशियल व वेबहुक अपडेट (write-only)' : 'Encrypted API Credentials & Webhook Update (Write-Only)'}</span>
                  <button type="button" onClick={() => setSelectedLenderId('')} className="text-slate-400 hover:text-slate-700 font-bold">✕</button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input value={credForm.apiKey} onChange={(e) => setCredForm({ ...credForm, apiKey: e.target.value })} placeholder={isHindi ? 'API कुंजी (AES-256 एन्क्रिप्टेड)' : 'API Key (AES-256 Encrypted)'} className="px-3 py-2 rounded-xl border bg-white" />
                  <input type="password" value={credForm.apiSecret} onChange={(e) => setCredForm({ ...credForm, apiSecret: e.target.value })} placeholder={isHindi ? 'API सीक्रेट (केवल लिखने हेतु)' : 'API Secret (Write-Only)'} className="px-3 py-2 rounded-xl border bg-white" />
                  <input value={credForm.webhookUrl} onChange={(e) => setCredForm({ ...credForm, webhookUrl: e.target.value })} placeholder={isHindi ? 'वेबहुक कॉलबैक URL (https://...)' : 'Webhook Callback URL (https://...)'} className="px-3 py-2 rounded-xl border bg-white" />
                  <select value={credForm.environment} onChange={(e) => setCredForm({ ...credForm, environment: e.target.value as 'sandbox' | 'production' })} className="px-3 py-2 rounded-xl border bg-white">
                    <option value="sandbox">{isHindi ? 'सैंडबॉक्स (परीक्षण)' : 'Sandbox'}</option>
                    <option value="production">{isHindi ? 'प्रोडक्शन (लाइव)' : 'Production'}</option>
                  </select>
                </div>
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.put(`/admin/lenders/${selectedLenderId}/credentials`, {
                        apiKey: credForm.apiKey || undefined,
                        apiSecret: credForm.apiSecret || undefined,
                        webhookUrl: credForm.webhookUrl || undefined,
                        environment: credForm.environment,
                      });
                      setSelectedLenderId('');
                      qc.invalidateQueries({ queryKey: ['admin-credit-monitoring'] });
                      onNotify(isHindi ? 'एन्क्रिप्टेड ऋणदाता क्रेडेंशियल सहेजे गए' : 'Encrypted lender credentials saved');
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  {isHindi ? 'एन्क्रिप्ट करके सहेजें' : 'Encrypt & Save Credentials'}
                </Button>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* MODULE 22: Lender Transactions (Read-Only Compliance Guard) */}
      {tab === 'lender-transactions' && (
        <div className="space-y-4">
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-950">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              {isHindi
                ? 'RBI डिजिटल लेंडिंग सुरक्षा: अंडरराइटिंग अनुमोदन, APR/KFS खुलासे और पुनर्भुगतान विशेष रूप से विनियमित ऋणदाता साझेदार से आते हैं। प्रशासकों के पास केवल पठनीय ऑडिट दृश्यता है।'
                : 'RBI Digital Lending Guard: Underwriting approvals, APR/KFS disclosures, and repayments originate exclusively from the regulated partner lender. Administrators have read-only audit visibility and cannot modify loan approvals or customer repayments.'}
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'आवेदन #' : 'Application #'}</th>
                <th>{isHindi ? 'उधारकर्ता' : 'Borrower'}</th>
                <th>{isHindi ? 'माँगी गई राशि' : 'Requested'}</th>
                <th>{isHindi ? 'स्वीकृत राशि' : 'Approved'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'डेटा स्रोत' : 'Data Source'}</th>
                <th>{isHindi ? 'विवरण' : 'Details'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.lenderApps || []).map((app: Record<string, unknown>) => (
                <tr key={String(app._id)}>
                  <td className="py-2 font-bold">{String(app.applicationNumber)}</td>
                  <td>{(app.applicantId as { fullName?: string })?.fullName || '—'}</td>
                  <td>{formatINR(Number(app.requestedAmountPaise || 0))}</td>
                  <td className="font-bold">{formatINR(Number(app.approvedAmountPaise || 0))}</td>
                  <td><Badge tone="blue">{translateStatus(String(app.status), t)}</Badge></td>
                  <td><Badge tone={app.isTestData ? 'amber' : 'green'}>{app.isTestData ? (isHindi ? 'टेस्ट डेटा' : 'TEST DATA') : (isHindi ? 'लाइव' : 'LIVE')}</Badge></td>
                    <td>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/lender_app/${String(app._id)}?from=lender-transactions`)}
                      >
                        {t('common:actions.viewDetails')}
                      </Button>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </Card>

        <Card className="p-4 space-y-2 overflow-x-auto">
          <h4 className="font-extrabold text-xs uppercase text-slate-700">
            {isHindi ? 'ऋणदाता API व वेबहुक ऑडिट लॉग' : 'Lender API & Webhook Audit Logs'}
          </h4>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">{isHindi ? 'लेनदेन संदर्भ' : 'Txn Ref'}</th>
                <th>{isHindi ? 'इवेंट' : 'Event'}</th>
                <th>{isHindi ? 'राशि' : 'Amount'}</th>
                <th>{t('common:labels.status')}</th>
                <th>{isHindi ? 'समय' : 'Time'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.lenderTransactions || []).map((lt: Record<string, unknown>) => (
                <tr key={String(lt._id)}>
                  <td className="py-2 font-mono font-bold">{String(lt.transactionRef)}</td>
                  <td>{String(lt.eventType)}</td>
                  <td>{formatINR(Number(lt.amountPaise || 0))}</td>
                  <td><Badge tone="slate">{translateStatus(String(lt.status), t)}</Badge></td>
                  <td>{formatDateIST(String(lt.createdAt))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        </div>
      )}

      {/* MODULE 23: Credit Analytics */}
      {tab === 'credit-analytics' && (() => {
        const khata = (creditQ.data?.shopkeeperCredit || []) as { creditLimitPaise: number; outstandingPaise: number }[];
        const supp = (creditQ.data?.supplierCredit || []) as { creditLimitPaise: number; outstandingPaise: number }[];
        const apps = (creditQ.data?.lenderApps || []) as { requestedAmountPaise: number; approvedAmountPaise?: number }[];
        const khataOut = khata.reduce((s, a) => s + a.outstandingPaise, 0);
        const khataLim = khata.reduce((s, a) => s + a.creditLimitPaise, 0);
        const suppOut = supp.reduce((s, a) => s + a.outstandingPaise, 0);
        const suppLim = supp.reduce((s, a) => s + a.creditLimitPaise, 0);
        const loanSum = apps.reduce((s, a) => s + (a.approvedAmountPaise || 0), 0);

        const chartData = [
          { book: isHindi ? 'दुकानदार खाता' : 'Shopkeeper Khata', LimitRupees: Math.round(khataLim / 100), OutstandingRupees: Math.round(khataOut / 100) },
          { book: isHindi ? 'थोक आपूर्तिकर्ता क्रेडिट' : 'Wholesaler Supplier Credit', LimitRupees: Math.round(suppLim / 100), OutstandingRupees: Math.round(suppOut / 100) },
          { book: isHindi ? 'साझेदार ऋणदाता (टेस्ट)' : 'Partner Lender (Test)', LimitRupees: Math.round(loanSum / 100), OutstandingRupees: Math.round(loanSum / 100) },
        ];

        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatCard label={isHindi ? 'खाता उपयोग' : 'Khata Utilization'} value={formatINR(khataOut)} subtext={`${isHindi ? 'स्वीकृत सीमा' : 'Sanctioned Limit'}: ${formatINR(khataLim)}`} />
              <StatCard label={isHindi ? 'आपूर्तिकर्ता क्रेडिट एक्सपोज़र' : 'Supplier Credit Exposure'} value={formatINR(suppOut)} subtext={`${isHindi ? 'स्वीकृत सीमा' : 'Sanctioned Limit'}: ${formatINR(suppLim)}`} tone="blue" />
              <StatCard label={isHindi ? 'साझेदार ऋणदाता मूलधन (टेस्ट)' : 'Partner Lender Principal (Test)'} value={formatINR(loanSum)} subtext={`${apps.length} ${isHindi ? 'आवेदन' : 'applications'}`} tone="amber" />
            </div>
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-extrabold uppercase text-slate-800">{isHindi ? 'पृथक क्रेडिट बुक विश्लेषण (₹)' : 'Isolated Credit Book Analytics (₹)'}</h3>
                  <p className="text-[11px] text-slate-500">
                    {isHindi ? 'तीनों क्रेडिट स्तरों पर इंटरैक्टिव 3D क्रेडिट एक्सपोज़र बनाम स्वीकृत सीमाएं' : 'Interactive 3D credit exposure vs approved limits across all 3 credit tiers'}
                  </p>
                </div>
                <div className="flex items-center gap-0.5 bg-blue-50 p-1 rounded-xl text-xs border border-blue-200/80">
                  <button
                    type="button"
                    onClick={() => setCreditChartMode('3d')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold ${
                      creditChartMode === '3d' ? 'bg-blue-600 text-white shadow-xs' : 'text-blue-700'
                    }`}
                  >
                    <Box className="w-3.5 h-3.5" /> {t('admin:charts.view3d')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditChartMode('2d')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold ${
                      creditChartMode === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" /> {t('admin:charts.view2d')}
                  </button>
                </div>
              </div>

              {creditChartMode === '3d' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Bar3DChart
                    data={chartData}
                    xKey="book"
                    series={[
                      { key: 'LimitRupees', label: t('admin:charts.approvedLimit'), color: '#94a3b8' },
                      { key: 'OutstandingRupees', label: t('admin:charts.utilizedOutstanding'), color: '#2563eb' },
                    ]}
                    valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
                    height={260}
                  />
                  <DonutPie3DChart
                    data={chartData.filter((d) => d.OutstandingRupees > 0)}
                    nameKey="book"
                    valueKey="OutstandingRupees"
                    colors={['#16a34a', '#2563eb', '#f59e0b']}
                    valueFormatter={(v) => `₹${v.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`}
                    height={260}
                  />
                </div>
              ) : (
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="book" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 11 }} />
                      <Tooltip formatter={(val: number) => `₹${val.toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}`} />
                      <Bar dataKey="LimitRupees" name={t('admin:charts.approvedLimit')} fill="#94a3b8" />
                      <Bar dataKey="OutstandingRupees" name={t('admin:charts.utilizedOutstanding')} fill="#2563eb" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              )}
            </Card>
          </div>
        );
      })()}
    </div>
  );
}
