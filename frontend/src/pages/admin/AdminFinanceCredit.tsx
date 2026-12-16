import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { Box, Layers, ShieldAlert } from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card, StatCard } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { ConfirmDialog, ToolbarBar, downloadRowsAsCsv } from './AdminShared';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';

export function AdminFinanceCredit({ tab, onNotify }: { tab: string; onNotify: (m: string) => void }) {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [search, setSearch] = useState('');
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

      {/* MODULE 16: Payment Management */}
      {tab === 'payments' && (
        <>
          <ToolbarBar
            search={search}
            onSearchChange={setSearch}
            searchPlaceholder="Filter by payment ref, gateway or method..."
            onExportCsv={() => downloadRowsAsCsv('payments.csv', paymentsQ.data || [])}
          />
          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Payment Ref</th>
                  <th>Method</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Time</th>
                  <th>Inspect</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(paymentsQ.data || [])
                  .filter((p: Record<string, unknown>) => !search || JSON.stringify(p).toLowerCase().includes(search.toLowerCase()))
                  .map((p: Record<string, unknown>) => (
                    <tr key={String(p._id)}>
                      <td className="py-2 font-bold">{String(p.paymentRef)}</td>
                      <td>{String(p.method)} ({String(p.gateway || 'platform')})</td>
                      <td className="font-bold">{formatINR(Number(p.amountPaise || 0))}</td>
                      <td>
                        <Badge tone={p.status === 'verified' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>
                          {String(p.status)}
                        </Badge>
                      </td>
                      <td>{formatDateIST(String(p.createdAt))}</td>
                      <td>
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => navigate(`/admin/records/payment/${String(p._id)}?from=payments`)}
                        >
                          View Details
                        </Button>
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Card>
        </>
      )}

      {/* MODULE 17: Refund Management */}
      {tab === 'refunds' && (
        <Card className="p-4 overflow-x-auto">
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Refund Ref</th>
                <th>Amount</th>
                <th>Reason</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(refundsQ.data || []).map((r: { _id: string; refundRef: string; amountPaise: number; reason: string; status: string }) => (
                <tr key={r._id}>
                  <td className="py-2 font-bold">{r.refundRef}</td>
                  <td className="font-bold">{formatINR(r.amountPaise)}</td>
                  <td>{r.reason}</td>
                  <td><Badge tone={r.status === 'processed' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}>{r.status}</Badge></td>
                  <td className="flex gap-2 py-2">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/refund/${r._id}?from=refunds`)}
                    >
                      View Details
                    </Button>
                    {r.status !== 'processed' && (
                      <Button
                        size="sm"
                        onClick={() =>
                          setConfirmState({
                            title: `Process Refund ${r.refundRef}?`,
                            desc: `Issues verified refund of ${formatINR(r.amountPaise)} and records immutable ledger reversal.`,
                            action: async (reason) => {
                              await api.patch(`/admin/refunds/${r._id}`, { status: 'processed', notes: reason });
                              qc.invalidateQueries({ queryKey: ['admin-refunds'] });
                              onNotify(`Refund ${r.refundRef} processed`);
                            },
                          })
                        }
                      >
                        Process Refund
                      </Button>
                    )}
                    {r.status === 'requested' && (
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() =>
                          setConfirmState({
                            title: `Reject Refund ${r.refundRef}?`,
                            desc: 'Marks refund request rejected with audit log.',
                            tone: 'danger',
                            action: async (reason) => {
                              await api.patch(`/admin/refunds/${r._id}`, { status: 'rejected', notes: reason });
                              qc.invalidateQueries({ queryKey: ['admin-refunds'] });
                              onNotify(`Refund ${r.refundRef} rejected`);
                            },
                          })
                        }
                      >
                        Reject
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
              <h3 className="font-extrabold text-sm">Seller Settlement & Reconciliation Batches</h3>
              <p className="text-xs text-slate-500">Computes net payable after platform fee & verified refunds.</p>
            </div>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  const res = await api.post('/admin/settlements/generate');
                  qc.invalidateQueries({ queryKey: ['admin-settlements'] });
                  onNotify(res.data.message || 'Settlement batch generated');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Generate Pending Settlement Batch
            </Button>
          </Card>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Settlement Ref</th>
                  <th>Seller</th>
                  <th>Gross</th>
                  <th>Commission</th>
                  <th>Net Payable</th>
                  <th>Status</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(settlementsQ.data || []).map((s: { _id: string; settlementRef: string; sellerType: string; grossPaise: number; commissionPaise: number; netPayablePaise: number; status: string }) => (
                  <tr key={s._id}>
                    <td className="py-2 font-bold">{s.settlementRef}</td>
                    <td className="uppercase">{s.sellerType}</td>
                    <td>{formatINR(s.grossPaise)}</td>
                    <td className="text-amber-700">{formatINR(s.commissionPaise)}</td>
                    <td className="font-extrabold text-emerald-700">{formatINR(s.netPayablePaise)}</td>
                    <td><Badge tone={s.status === 'settled' ? 'green' : 'amber'}>{s.status}</Badge></td>
                    <td className="flex gap-1.5 py-2">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/settlement/${s._id}?from=settlements`)}
                      >
                        View Details
                      </Button>
                      {s.status !== 'settled' && (
                        <Button
                          size="sm"
                          onClick={() =>
                            setConfirmState({
                              title: `Mark ${s.settlementRef} Settled?`,
                              desc: `Enter bank payout UTR/reference for ${formatINR(s.netPayablePaise)}.`,
                              action: async (reason) => {
                                await api.patch(`/admin/settlements/${s._id}/settle`, { payoutReference: reason });
                                qc.invalidateQueries({ queryKey: ['admin-settlements'] });
                                onNotify(`Settlement ${s.settlementRef} reconciled & settled`);
                              },
                            })
                          }
                        >
                          Mark Settled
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
          <div className="p-3 rounded-xl bg-blue-50 border border-blue-100 text-xs text-blue-900">
            Shopkeeper Digital Khata accounts are strictly bilateral retail credit accounts, isolated from B2B Supplier Credit and Lender loans.
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Shop</th>
                <th>Customer</th>
                <th>Credit Limit</th>
                <th>Outstanding</th>
                <th>Duration</th>
                <th>Status</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.shopkeeperCredit || []).map((a: Record<string, unknown>) => (
                <tr key={String(a._id)}>
                  <td className="py-2 font-bold">{(a.shopId as { name?: string })?.name || '—'}</td>
                  <td>{(a.customerId as { fullName?: string; mobile?: string })?.fullName} ({(a.customerId as { mobile?: string })?.mobile})</td>
                  <td>{formatINR(Number(a.creditLimitPaise || 0))}</td>
                  <td className="font-bold text-rose-700">{formatINR(Number(a.outstandingPaise || 0))}</td>
                  <td>{String(a.durationDays)} days</td>
                  <td><Badge tone={a.status === 'active' ? 'green' : 'red'}>{String(a.status)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/shopkeeper_credit/${String(a._id)}?from=shopkeeper-credit`)}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}

      {/* MODULE 20: Supplier Credit Monitoring */}
      {tab === 'supplier-credit' && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-100 text-xs text-emerald-900">
            Wholesaler Supplier Credit accounts govern B2B trade payables independently from retail Khata and third-party loans.
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Wholesaler</th>
                <th>Business Buyer</th>
                <th>Credit Limit</th>
                <th>Outstanding</th>
                <th>Duration</th>
                <th>Status</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.supplierCredit || []).map((a: Record<string, unknown>) => (
                <tr key={String(a._id)}>
                  <td className="py-2 font-bold">{(a.wholesalerId as { companyName?: string })?.companyName || '—'}</td>
                  <td>{(a.buyerId as { fullName?: string; mobile?: string })?.fullName}</td>
                  <td>{formatINR(Number(a.creditLimitPaise || 0))}</td>
                  <td className="font-bold text-rose-700">{formatINR(Number(a.outstandingPaise || 0))}</td>
                  <td>{String(a.durationDays)} days</td>
                  <td><Badge tone={a.status === 'active' ? 'green' : 'amber'}>{String(a.status)}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/supplier_credit/${String(a._id)}?from=supplier-credit`)}
                    >
                      View Details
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
            <h3 className="font-extrabold text-sm">Configure Regulated Lending Partner</h3>
            <p className="text-[11px] text-slate-500">Sandbox adapter mode is clearly tagged TEST DATA until licensed RBI NBFC credentials are connected.</p>
            <input value={lenderForm.code} onChange={(e) => setLenderForm({ ...lenderForm, code: e.target.value })} placeholder="Partner Code" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={lenderForm.name} onChange={(e) => setLenderForm({ ...lenderForm, name: e.target.value })} placeholder="Partner Display Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <input value={lenderForm.rbiRegulatedEntityName} onChange={(e) => setLenderForm({ ...lenderForm, rbiRegulatedEntityName: e.target.value })} placeholder="RBI Regulated Entity Name" className="w-full px-3 py-2 text-xs rounded-xl border" />
            <div className="grid grid-cols-2 gap-2">
              <input type="number" value={lenderForm.minRupees} onChange={(e) => setLenderForm({ ...lenderForm, minRupees: e.target.value })} placeholder="Min ₹" className="px-3 py-2 text-xs rounded-xl border" />
              <input type="number" value={lenderForm.maxRupees} onChange={(e) => setLenderForm({ ...lenderForm, maxRupees: e.target.value })} placeholder="Max ₹" className="px-3 py-2 text-xs rounded-xl border" />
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
                  onNotify('Lender partner configuration saved');
                } catch (e) {
                  onNotify(getApiError(e));
                }
              }}
            >
              Save Partner Adapter
            </Button>
          </Card>

          <Card className="p-4 lg:col-span-2 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2">Code</th>
                  <th>Partner & RBI Entity</th>
                  <th>Ticket Limits</th>
                  <th>Mode</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(creditQ.data?.lenderConfigs || []).map((l: { _id: string; code: string; name: string; rbiRegulatedEntityName: string; minAmountPaise: number; maxAmountPaise: number; isMock: boolean }) => (
                  <tr key={l._id}>
                    <td className="py-2 font-bold">{l.code}</td>
                    <td><p className="font-semibold">{l.name}</p><p className="text-slate-500">{l.rbiRegulatedEntityName}</p></td>
                    <td>{formatINR(l.minAmountPaise)} – {formatINR(l.maxAmountPaise)}</td>
                    <td><Badge tone={l.isMock ? 'amber' : 'green'}>{l.isMock ? 'SANDBOX TEST' : 'LIVE'}</Badge></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* MODULE 22: Lender Transactions (Read-Only Compliance Guard) */}
      {tab === 'lender-transactions' && (
        <Card className="p-4 space-y-3 overflow-x-auto">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex items-start gap-2 text-xs text-amber-950">
            <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
            <span>
              RBI Digital Lending Guard: Underwriting approvals, APR/KFS disclosures, and repayments originate exclusively from the regulated partner lender. Administrators have read-only audit visibility and cannot modify loan approvals or customer repayments.
            </span>
          </div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2">Application #</th>
                <th>Borrower</th>
                <th>Requested</th>
                <th>Approved</th>
                <th>Status</th>
                <th>Data Source</th>
                <th>Details</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {(creditQ.data?.lenderApps || []).map((app: Record<string, unknown>) => (
                <tr key={String(app._id)}>
                  <td className="py-2 font-bold">{String(app.applicationNumber)}</td>
                  <td>{(app.applicantId as { fullName?: string })?.fullName || '—'}</td>
                  <td>{formatINR(Number(app.requestedAmountPaise || 0))}</td>
                  <td className="font-bold">{formatINR(Number(app.approvedAmountPaise || 0))}</td>
                  <td><Badge tone="blue">{String(app.status)}</Badge></td>
                  <td><Badge tone={app.isTestData ? 'amber' : 'green'}>{app.isTestData ? 'TEST DATA' : 'LIVE'}</Badge></td>
                  <td>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => navigate(`/admin/records/lender_app/${String(app._id)}?from=lender-transactions`)}
                    >
                      View Details
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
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
          { book: 'Shopkeeper Khata', LimitRupees: Math.round(khataLim / 100), OutstandingRupees: Math.round(khataOut / 100) },
          { book: 'Wholesaler Supplier Credit', LimitRupees: Math.round(suppLim / 100), OutstandingRupees: Math.round(suppOut / 100) },
          { book: 'Partner Lender (Test)', LimitRupees: Math.round(loanSum / 100), OutstandingRupees: Math.round(loanSum / 100) },
        ];

        return (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <StatCard label="Khata Utilization" value={formatINR(khataOut)} subtext={`Sanctioned Limit: ${formatINR(khataLim)}`} />
              <StatCard label="Supplier Credit Exposure" value={formatINR(suppOut)} subtext={`Sanctioned Limit: ${formatINR(suppLim)}`} tone="blue" />
              <StatCard label="Partner Lender Principal (Test)" value={formatINR(loanSum)} subtext={`${apps.length} applications`} tone="amber" />
            </div>
            <Card className="p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-extrabold uppercase text-slate-800">Isolated Credit Book Analytics (₹)</h3>
                  <p className="text-[11px] text-slate-500">Interactive 3D credit exposure vs approved limits across all 3 credit tiers</p>
                </div>
                <div className="flex items-center gap-0.5 bg-blue-50 p-1 rounded-xl text-xs border border-blue-200/80">
                  <button
                    type="button"
                    onClick={() => setCreditChartMode('3d')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold ${
                      creditChartMode === '3d' ? 'bg-blue-600 text-white shadow-xs' : 'text-blue-700'
                    }`}
                  >
                    <Box className="w-3.5 h-3.5" /> 3D View
                  </button>
                  <button
                    type="button"
                    onClick={() => setCreditChartMode('2d')}
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-bold ${
                      creditChartMode === '2d' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" /> 2D Classic
                  </button>
                </div>
              </div>

              {creditChartMode === '3d' ? (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <Bar3DChart
                    data={chartData}
                    xKey="book"
                    series={[
                      { key: 'LimitRupees', label: 'Approved Limit (₹)', color: '#94a3b8' },
                      { key: 'OutstandingRupees', label: 'Utilized / Outstanding (₹)', color: '#2563eb' },
                    ]}
                    valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
                    height={260}
                  />
                  <DonutPie3DChart
                    data={chartData.filter((d) => d.OutstandingRupees > 0)}
                    nameKey="book"
                    valueKey="OutstandingRupees"
                    colors={['#16a34a', '#2563eb', '#f59e0b']}
                    valueFormatter={(v) => `₹${v.toLocaleString('en-IN')}`}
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
                      <Tooltip />
                      <Bar dataKey="LimitRupees" name="Approved Limit (₹)" fill="#94a3b8" />
                      <Bar dataKey="OutstandingRupees" name="Utilized / Outstanding (₹)" fill="#2563eb" />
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
