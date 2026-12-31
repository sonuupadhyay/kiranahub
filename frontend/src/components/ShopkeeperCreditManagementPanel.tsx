import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileText,
  Printer,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card, StatCard, StatusPill } from './ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../utils/format';

type RetailerCreditView =
  | 'dashboard'
  | 'requests_all'
  | 'requests_pending'
  | 'approved_customers'
  | 'active_accounts'
  | 'suspended_accounts'
  | 'rejected_requests'
  | 'credit_limits'
  | 'outstanding_balances'
  | 'repayment_management'
  | 'credit_ledger'
  | 'overdue_accounts'
  | 'credit_statements'
  | 'credit_settings';

export function ShopkeeperCreditManagementPanel({
  shop,
  onNotify,
}: {
  shop?: {
    _id?: string;
    name?: string;
    creditEnabled?: boolean;
    creditPolicyText?: string;
    creditMaxLimitPaise?: number;
    creditMinOrderPaise?: number;
    creditMaxOrderPaise?: number;
    creditDefaultTenureDays?: number;
    creditDueDateRule?: string;
    creditAllowPartialRepayment?: boolean;
    creditAllowCashRepayment?: boolean;
    creditRequireDocs?: boolean;
    creditBlockWhenOverdue?: boolean;
  } | null;
  onNotify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [view, setView] = useState<RetailerCreditView>('dashboard');
  const [khataForm, setKhataForm] = useState({ customerMobile: '', creditLimitRupees: '5000', durationDays: '15' });
  const [amountInputs, setAmountInputs] = useState<Record<string, string>>({});
  const [selectedAccountId, setSelectedAccountId] = useState('');
  const [decisionNotes, setDecisionNotes] = useState<Record<string, string>>({});
  const [decisionLimits, setDecisionLimits] = useState<Record<string, string>>({});
  const [decisionDays, setDecisionDays] = useState<Record<string, string>>({});
  const [editLimitRupees, setEditLimitRupees] = useState<Record<string, string>>({});

  const [settingsForm, setSettingsForm] = useState({
    creditEnabled: shop?.creditEnabled ?? true,
    creditPolicyText: shop?.creditPolicyText || 'Interest-free monthly household Khata credit for verified shoppers.',
    creditMaxLimitRupees: String(Math.round((shop?.creditMaxLimitPaise || 5000000) / 100)),
    creditMinOrderRupees: String(Math.round((shop?.creditMinOrderPaise || 0) / 100)),
    creditMaxOrderRupees: String(Math.round((shop?.creditMaxOrderPaise || 2500000) / 100)),
    creditDefaultTenureDays: String(shop?.creditDefaultTenureDays || 15),
    creditDueDateRule: shop?.creditDueDateRule || 'days_after_purchase',
    creditAllowPartialRepayment: shop?.creditAllowPartialRepayment !== false,
    creditAllowCashRepayment: shop?.creditAllowCashRepayment !== false,
    creditRequireDocs: Boolean(shop?.creditRequireDocs),
    creditBlockWhenOverdue: shop?.creditBlockWhenOverdue !== false,
  });

  const { data: khataData } = useQuery({
    queryKey: ['shopkeeper-khata'],
    queryFn: async () => (await api.get('/shopkeeper/khata/accounts')).data.data,
  });

  useEffect(() => {
    const handler = () => {
      void qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
      void qc.invalidateQueries({ queryKey: ['shopkeeper-ledger'] });
    };
    window.addEventListener('rh:retailer-credit-event', handler);
    return () => window.removeEventListener('rh:retailer-credit-event', handler);
  }, [qc]);

  const { data: selectedLedger } = useQuery({
    queryKey: ['shopkeeper-ledger', selectedAccountId],
    queryFn: async () => (await api.get(`/shopkeeper/khata/accounts/${selectedAccountId}/ledger`)).data.data,
    enabled: Boolean(selectedAccountId),
  });

  const stats = khataData?.stats || {
    totalCreditIssuedPaise: 0,
    totalOutstandingPaise: khataData?.totalOutstandingPaise || 0,
    totalAvailableCreditPaise: 0,
    activeCreditCustomersCount: 0,
    pendingRequestsCount: 0,
    totalRepaymentsCollectedPaise: 0,
    overdueAmountPaise: 0,
    overdueCustomersCount: khataData?.overdueCount || 0,
    upcomingRepaymentsCount: 0,
  };
  const accounts = khataData?.accounts || [];
  const requests = khataData?.requests || [];
  const transactions = khataData?.transactions || [];

  const pendingCashRepayments = useMemo(
    () => transactions.filter((t: { verificationStatus?: string; type: string }) => t.verificationStatus === 'pending_verification'),
    [transactions]
  );

  const submenus: Array<[RetailerCreditView, string, number?]> = [
    ['dashboard', isHindi ? 'क्रेडिट डैशबोर्ड' : 'Credit Dashboard'],
    ['requests_all', isHindi ? 'सभी अनुरोध' : 'Credit Requests', requests.length],
    ['requests_pending', isHindi ? 'लंबित अनुरोध' : 'Pending Requests', stats.pendingRequestsCount],
    ['approved_customers', isHindi ? 'स्वीकृत ग्राहक' : 'Approved Customers'],
    ['active_accounts', isHindi ? 'सक्रिय खाते' : 'Active Accounts'],
    ['suspended_accounts', isHindi ? 'निलंबित खाते' : 'Suspended Accounts'],
    ['rejected_requests', isHindi ? 'अस्वीकृत अनुरोध' : 'Rejected Requests'],
    ['credit_limits', isHindi ? 'क्रेडिट सीमा' : 'Credit Limits'],
    ['outstanding_balances', isHindi ? 'बकाया राशि' : 'Outstanding Balances'],
    ['repayment_management', isHindi ? 'भुगतान प्रबंधन' : 'Repayment Management', pendingCashRepayments.length || undefined],
    ['credit_ledger', isHindi ? 'क्रेडिट बही' : 'Credit Ledger'],
    ['overdue_accounts', isHindi ? 'अतिदेय खाते' : 'Overdue Accounts', stats.overdueCustomersCount || undefined],
    ['credit_statements', isHindi ? 'क्रेडिट स्टेटमेंट' : 'Credit Statements'],
    ['credit_settings', isHindi ? 'क्रेडिट सेटिंग्स' : 'Credit Settings'],
  ];

  const handleDecideRequest = async (requestId: string, decision: 'approve' | 'reject' | 'request_info', defaultLimitPaise: number, defaultDays: number) => {
    try {
      await api.post(`/shopkeeper/khata/requests/${requestId}/decide`, {
        decision,
        approvedLimitPaise: decisionLimits[requestId] ? toPaiseInput(Number(decisionLimits[requestId])) : defaultLimitPaise,
        durationDays: Number(decisionDays[requestId] || defaultDays) as 7 | 15 | 30,
        notes: decisionNotes[requestId] || undefined,
        rejectionReason: decision === 'reject' ? (decisionNotes[requestId] || 'Eligibility policy not met') : undefined,
      });
      onNotify(`Request decision (${decision}) recorded.`);
      await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const handleDownloadStatement = async (acctId: string) => {
    try {
      const res = await api.get(`/shopkeeper/khata/accounts/${acctId}/statement?export=csv`, { responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `retailer-khata-${acctId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const visibleAccounts = useMemo(() => {
    if (view === 'approved_customers' || view === 'active_accounts') {
      return accounts.filter((a: { facilityStatus?: string; status: string }) => ['active', 'approved'].includes(a.facilityStatus || a.status));
    }
    if (view === 'suspended_accounts') {
      return accounts.filter((a: { facilityStatus?: string; status: string }) => a.status === 'blocked' || a.facilityStatus === 'suspended');
    }
    if (view === 'outstanding_balances') {
      return accounts.filter((a: { outstandingPaise: number }) => a.outstandingPaise > 0);
    }
    if (view === 'overdue_accounts') {
      return accounts.filter((a: { overdueAmountPaise?: number; outstandingPaise: number; nextDueDate?: string }) => (a.overdueAmountPaise || 0) > 0 || (a.outstandingPaise > 0 && a.nextDueDate && new Date(a.nextDueDate) < new Date()));
    }
    return accounts;
  }, [accounts, view]);

  const visibleRequests = useMemo(() => {
    if (view === 'requests_pending') {
      return requests.filter((r: { status: string }) => ['pending', 'under_review', 'more_info_required'].includes(r.status));
    }
    if (view === 'rejected_requests') {
      return requests.filter((r: { status: string }) => r.status === 'rejected');
    }
    return requests;
  }, [requests, view]);

  return (
    <div className="space-y-5">
      {/* 14 Submenu Pills */}
      <Card className="p-3 bg-white">
        <div className="flex flex-wrap gap-1.5">
          {submenus.map(([id, lbl, count]) => (
            <button
              key={id}
              type="button"
              onClick={() => setView(id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all ${
                view === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-surface text-slate-700 border-slate-200 hover:border-blue-300'
              }`}
            >
              {lbl} {count ? `(${count})` : ''}
            </button>
          ))}
        </div>
      </Card>

      {/* 1. CREDIT DASHBOARD (9 STATS) */}
      {view === 'dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <StatCard label={isHindi ? 'जारी कुल क्रेडिट' : 'Total Credit Issued'} value={formatINR(stats.totalCreditIssuedPaise)} tone="blue" icon={<CreditCard className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'कुल बकाया' : 'Total Outstanding'} value={formatINR(stats.totalOutstandingPaise)} tone="amber" icon={<Wallet className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit'} value={formatINR(stats.totalAvailableCreditPaise)} tone="green" icon={<CheckCircle2 className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'सक्रिय क्रेडिट ग्राहक' : 'Active Credit Customers'} value={String(stats.activeCreditCustomersCount)} tone="blue" icon={<Users className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'लंबित अनुरोध' : 'Pending Requests'} value={String(stats.pendingRequestsCount)} tone="amber" icon={<Clock className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'कुल वसूली' : 'Repayments Collected'} value={formatINR(stats.totalRepaymentsCollectedPaise)} tone="green" icon={<BookOpenCheck className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'अतिदेय राशि' : 'Overdue Amount'} value={formatINR(stats.overdueAmountPaise)} tone={stats.overdueAmountPaise > 0 ? 'amber' : 'green'} icon={<AlertTriangle className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'अतिदेय ग्राहक' : 'Overdue Customers'} value={String(stats.overdueCustomersCount)} tone={stats.overdueCustomersCount > 0 ? 'amber' : 'slate'} icon={<ShieldAlert className="w-4 h-4" />} />
            <StatCard label={isHindi ? 'आगामी देय' : 'Upcoming Repayments'} value={String(stats.upcomingRepaymentsCount)} tone="slate" icon={<Clock className="w-4 h-4" />} />
          </div>
        </div>
      )}

      {/* 2,3,7. REQUESTS REVIEW */}
      {(view === 'requests_all' || view === 'requests_pending' || view === 'rejected_requests') && (
        <div className="space-y-3">
          {visibleRequests.length === 0 ? (
            <Card className="p-6 text-center text-xs text-slate-500">No credit requests found in this view.</Card>
          ) : (
            visibleRequests.map((r: any) => (
              <Card key={r._id} className="p-4 space-y-3 text-xs">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <div>
                    <div className="font-black text-slate-900 text-sm">
                      {r.requestNumber} • {r.customerId?.fullName} (+91 {r.customerId?.mobile})
                    </div>
                    <div className="text-slate-500">
                      Requested: <strong>{formatINR(r.requestedLimitPaise)}</strong> ({r.preferredTenureDays} days) • {formatDateIST(r.createdAt)}
                    </div>
                    {r.reason && <p className="text-slate-700 mt-1">Reason: {r.reason}</p>}
                    {r.customerInfoReply && <p className="text-blue-700 font-semibold mt-1">Customer Info Reply: {r.customerInfoReply}</p>}
                    {r.customerHistory && (
                      <div className="text-[11px] text-slate-500 mt-1">
                        Past Orders: {r.customerHistory.ordersCount} ({formatINR(r.customerHistory.totalSpentPaise)}) • Past Repaid: {formatINR(r.customerHistory.totalRepaidPaise)} • Existing Due: {formatINR(r.customerHistory.existingOutstandingPaise)}
                      </div>
                    )}
                  </div>
                  <StatusPill status={r.status} />
                </div>

                {['pending', 'under_review', 'more_info_required'].includes(r.status) && (
                  <div className="grid grid-cols-1 sm:grid-cols-4 gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="number"
                      placeholder={`Limit ₹ (${Math.round(r.requestedLimitPaise / 100)})`}
                      value={decisionLimits[r._id] || ''}
                      onChange={(e) => setDecisionLimits({ ...decisionLimits, [r._id]: e.target.value })}
                      className="px-2.5 py-1.5 border rounded-lg"
                    />
                    <select
                      value={decisionDays[r._id] || String(r.preferredTenureDays)}
                      onChange={(e) => setDecisionDays({ ...decisionDays, [r._id]: e.target.value })}
                      className="px-2.5 py-1.5 border rounded-lg bg-white"
                    >
                      <option value="7">7 Days</option>
                      <option value="15">15 Days</option>
                      <option value="30">30 Days</option>
                    </select>
                    <input
                      placeholder="Decision notes / rejection reason"
                      value={decisionNotes[r._id] || ''}
                      onChange={(e) => setDecisionNotes({ ...decisionNotes, [r._id]: e.target.value })}
                      className="sm:col-span-2 px-2.5 py-1.5 border rounded-lg"
                    />
                    <div className="sm:col-span-4 flex flex-wrap gap-2">
                      <Button size="sm" onClick={() => void handleDecideRequest(r._id, 'approve', r.requestedLimitPaise, r.preferredTenureDays)}>
                        Approve & Activate
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => void handleDecideRequest(r._id, 'request_info', r.requestedLimitPaise, r.preferredTenureDays)}>
                        Request More Info
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => void handleDecideRequest(r._id, 'reject', r.requestedLimitPaise, r.preferredTenureDays)}>
                        Reject
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            ))
          )}
        </div>
      )}

      {/* 4,5,6,8,9,12. ACCOUNTS, LIMITS, BALANCES, OVERDUE & CREATE DIRECT */}
      {(['dashboard', 'approved_customers', 'active_accounts', 'suspended_accounts', 'credit_limits', 'outstanding_balances', 'overdue_accounts'].includes(view)) && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" /> {isHindi ? 'नया / प्रत्यक्ष ग्राहक खाता सेटअप' : 'Approve / Configure Customer Credit Facility'}
            </h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/shopkeeper/khata/accounts', {
                    customerMobile: khataForm.customerMobile,
                    creditLimitPaise: toPaiseInput(Number(khataForm.creditLimitRupees)),
                    durationDays: Number(khataForm.durationDays),
                  });
                  onNotify('Khata credit account configured for customer!');
                  await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                } catch (err) {
                  onNotify(getApiError(err));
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
                <option value="7">7 Days</option>
                <option value="15">15 Days</option>
                <option value="30">30 Days</option>
              </select>
              <Button type="submit">{isHindi ? 'स्वीकृत / सेव करें' : 'Approve & Save'}</Button>
            </form>
          </Card>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {visibleAccounts.map((a: any) => (
              <Card key={a._id} className="p-4 space-y-3 text-xs">
                <div className="flex justify-between items-start">
                  <div>
                    <h4 className="font-extrabold text-sm text-slate-900">{a.customerId?.fullName}</h4>
                    <p className="text-slate-500">
                      +91 {a.customerId?.mobile} • {a.durationDays} days • Due: {a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}
                    </p>
                  </div>
                  <StatusPill status={a.facilityStatus || a.status} />
                </div>
                <div className="grid grid-cols-4 gap-2 bg-surface p-2.5 rounded-xl">
                  <div><span className="text-slate-400 block">Limit</span><strong>{formatINR(a.creditLimitPaise)}</strong></div>
                  <div><span className="text-slate-400 block">Due</span><strong className="text-rose-600">{formatINR(a.outstandingPaise)}</strong></div>
                  <div><span className="text-slate-400 block">Avail</span><strong className="text-emerald-700">{formatINR(Math.max(0, a.creditLimitPaise - a.outstandingPaise))}</strong></div>
                  <div><span className="text-slate-400 block">Overdue</span><strong className={(a.overdueAmountPaise || 0) > 0 ? 'text-rose-600' : ''}>{formatINR(a.overdueAmountPaise || 0)}</strong></div>
                </div>

                <div className="flex flex-wrap gap-2 items-center">
                  <input
                    type="number"
                    placeholder="₹ Amt"
                    value={amountInputs[a._id] || ''}
                    onChange={(e) => setAmountInputs({ ...amountInputs, [a._id]: e.target.value })}
                    className="w-24 px-2.5 py-1.5 border rounded-lg"
                  />
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/shopkeeper/khata/accounts/${a._id}/credit-sale`, {
                          amountPaise: toPaiseInput(Number(amountInputs[a._id] || 0)),
                        });
                        onNotify('Credit sale posted.');
                        await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
                    }}
                  >
                    + Credit Sale
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        await api.post(`/shopkeeper/khata/accounts/${a._id}/repay`, {
                          amountPaise: toPaiseInput(Number(amountInputs[a._id] || 0)),
                          paymentMethod: 'cash',
                        });
                        onNotify('Repayment recorded.');
                        await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
                    }}
                  >
                    Record Repay
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => { setSelectedAccountId(a._id); setView('credit_ledger'); }}>
                    Ledger
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.patch(`/shopkeeper/khata/accounts/${a._id}/status`, { status: a.status === 'active' ? 'blocked' : 'active' });
                      await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                    }}
                  >
                    {a.status === 'active' ? 'Suspend' : 'Reactivate'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.post(`/shopkeeper/khata/accounts/${a._id}/remind`);
                      onNotify('Due reminder dispatched to customer!');
                    }}
                  >
                    <Bell className="w-3.5 h-3.5 mr-1" /> Remind
                  </Button>
                </div>

                {view === 'credit_limits' && (
                  <div className="flex gap-2 pt-2 border-t border-slate-100">
                    <input
                      type="number"
                      placeholder={`New Limit ₹ (${Math.round(a.creditLimitPaise / 100)})`}
                      value={editLimitRupees[a._id] || ''}
                      onChange={(e) => setEditLimitRupees({ ...editLimitRupees, [a._id]: e.target.value })}
                      className="flex-1 px-2.5 py-1.5 border rounded-lg"
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api.patch(`/shopkeeper/khata/accounts/${a._id}/terms`, {
                            creditLimitPaise: toPaiseInput(Number(editLimitRupees[a._id])),
                          });
                          onNotify('Credit limit updated.');
                          await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      Update Limit
                    </Button>
                  </div>
                )}
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 10. REPAYMENT MANAGEMENT (CONFIRM PENDING CASH REPAYMENTS) */}
      {view === 'repayment_management' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">
              {isHindi ? 'पुष्टि हेतु लंबित नकद भुगतान' : 'In-Person Cash Repayments Awaiting Confirmation'}
            </h3>
            {pendingCashRepayments.length === 0 ? (
              <p className="text-slate-500">No pending cash repayment confirmations right now.</p>
            ) : (
              pendingCashRepayments.map((pt: any) => (
                <div key={pt._id} className="p-3 rounded-xl bg-amber-50 border border-amber-200 flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <div className="font-bold text-slate-900">{pt.transactionRef} • {pt.customerId?.fullName} (+91 {pt.customerId?.mobile})</div>
                    <div className="text-amber-900 font-extrabold">Amount: {formatINR(pt.amountPaise)}</div>
                  </div>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={async () => {
                        try {
                          await api.post(`/shopkeeper/khata/repayments/${pt.transactionRef}/confirm`, { action: 'confirm' });
                          onNotify('In-person cash repayment verified & posted!');
                          await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      Confirm Receipt
                    </Button>
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        try {
                          await api.post(`/shopkeeper/khata/repayments/${pt.transactionRef}/confirm`, { action: 'reject' });
                          onNotify('Cash repayment request rejected.');
                          await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      Decline
                    </Button>
                  </div>
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {/* 11. LEDGER */}
      {view === 'credit_ledger' && (
        <Card className="p-5 space-y-3 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h3 className="text-sm font-extrabold text-slate-900">
              {selectedLedger ? `Ledger — ${selectedLedger.account?.customerId?.fullName}` : 'All Retailer Credit Ledger Entries'}
            </h3>
            {selectedAccountId && (
              <Button size="sm" variant="ghost" onClick={() => setSelectedAccountId('')}>Show All Customers</Button>
            )}
          </div>
          {(selectedLedger?.entries || transactions).map((e: any) => (
            <div key={e._id} className="flex flex-wrap items-center justify-between py-2.5 border-b gap-2">
              <div>
                <strong>{e.transactionRef}</strong> ({e.type.replace('_', ' ')}) {e.customerId?.fullName ? `• ${e.customerId.fullName}` : ''} — {e.notes}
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
                        onNotify('Reversal posted as immutable ledger entry.');
                        await qc.invalidateQueries({ queryKey: ['shopkeeper-khata'] });
                        if (selectedAccountId) await qc.invalidateQueries({ queryKey: ['shopkeeper-ledger', selectedAccountId] });
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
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

      {/* 13. STATEMENTS */}
      {view === 'credit_statements' && (
        <Card className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900">Customer Credit Statements (CSV & Print)</h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {accounts.map((a: any) => (
              <div key={a._id} className="p-3 rounded-xl bg-surface border border-slate-200 flex items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{a.customerId?.fullName}</div>
                  <div className="text-slate-500">Outstanding: {formatINR(a.outstandingPaise)} / Limit: {formatINR(a.creditLimitPaise)}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => void handleDownloadStatement(a._id)}>
                  <Download className="w-3.5 h-3.5 mr-1" /> CSV
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 14. CREDIT SETTINGS */}
      {view === 'credit_settings' && (
        <Card className="p-5 space-y-4 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600" /> {isHindi ? 'दुकानदार ग्राहक क्रेडिट सेटिंग्स' : 'Retailer Customer Credit Settings'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="font-bold block mb-1">Max Customer Limit (₹)</label>
              <input
                type="number"
                value={settingsForm.creditMaxLimitRupees}
                onChange={(e) => setSettingsForm({ ...settingsForm, creditMaxLimitRupees: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Default Tenure</label>
              <select
                value={settingsForm.creditDefaultTenureDays}
                onChange={(e) => setSettingsForm({ ...settingsForm, creditDefaultTenureDays: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="7">7 Days</option>
                <option value="15">15 Days</option>
                <option value="30">30 Days</option>
              </select>
            </div>
            <div>
              <label className="font-bold block mb-1">Due Date Rule</label>
              <select
                value={settingsForm.creditDueDateRule}
                onChange={(e) => setSettingsForm({ ...settingsForm, creditDueDateRule: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="days_after_purchase">Days After Purchase</option>
                <option value="fixed_tenure">Fixed Tenure</option>
                <option value="fixed_calendar_day">Fixed Calendar Day</option>
              </select>
            </div>
            <div className="sm:col-span-3">
              <label className="font-bold block mb-1">Customer-Facing Credit Policy</label>
              <textarea
                rows={2}
                value={settingsForm.creditPolicyText}
                onChange={(e) => setSettingsForm({ ...settingsForm, creditPolicyText: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl"
              />
            </div>
          </div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={settingsForm.creditEnabled} onChange={(e) => setSettingsForm({ ...settingsForm, creditEnabled: e.target.checked })} /> Enable Customer Khata</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settingsForm.creditAllowPartialRepayment} onChange={(e) => setSettingsForm({ ...settingsForm, creditAllowPartialRepayment: e.target.checked })} /> Allow Partial Repayment</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settingsForm.creditAllowCashRepayment} onChange={(e) => setSettingsForm({ ...settingsForm, creditAllowCashRepayment: e.target.checked })} /> Allow In-Person Cash Repayment</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={settingsForm.creditBlockWhenOverdue} onChange={(e) => setSettingsForm({ ...settingsForm, creditBlockWhenOverdue: e.target.checked })} /> Block Purchases When Overdue</label>
          </div>
          <Button
            onClick={async () => {
              try {
                await api.patch('/shopkeeper/khata/settings', {
                  creditEnabled: settingsForm.creditEnabled,
                  creditPolicyText: settingsForm.creditPolicyText,
                  creditMaxLimitPaise: toPaiseInput(Number(settingsForm.creditMaxLimitRupees || 50000)),
                  creditMinOrderPaise: toPaiseInput(Number(settingsForm.creditMinOrderRupees || 0)),
                  creditMaxOrderPaise: toPaiseInput(Number(settingsForm.creditMaxOrderRupees || 25000)),
                  creditDefaultTenureDays: Number(settingsForm.creditDefaultTenureDays) as 7 | 15 | 30,
                  creditDueDateRule: settingsForm.creditDueDateRule as 'days_after_purchase' | 'fixed_tenure' | 'fixed_calendar_day',
                  creditAllowPartialRepayment: settingsForm.creditAllowPartialRepayment,
                  creditAllowCashRepayment: settingsForm.creditAllowCashRepayment,
                  creditRequireDocs: settingsForm.creditRequireDocs,
                  creditBlockWhenOverdue: settingsForm.creditBlockWhenOverdue,
                });
                onNotify('Retailer credit settings updated!');
                await qc.invalidateQueries({ queryKey: ['shopkeeper-shop'] });
              } catch (err) {
                onNotify(getApiError(err));
              }
            }}
          >
            Save Credit Settings
          </Button>
        </Card>
      )}
    </div>
  );
}
