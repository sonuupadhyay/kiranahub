import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  BookOpenCheck,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  FileText,
  Info,
  Printer,
  RefreshCw,
  ShieldCheck,
  Store,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card, EmptyState, StatCard } from './ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../utils/format';

type KhataSubTab = 'overview' | 'requests' | 'ledger' | 'obligations';

interface KhataShopInfo {
  _id: string;
  name: string;
  slug?: string;
  mobile?: string;
  city?: string;
  pincode?: string;
  shopPhotoUrl?: string;
  creditEnabled?: boolean;
  creditPolicyText?: string;
  creditMaxLimitPaise?: number;
  creditDefaultTenureDays?: number;
  creditDueDateRule?: string;
  creditAllowPartialRepayment?: boolean;
  creditAllowCashRepayment?: boolean;
}

interface KhataAccount {
  _id: string;
  shopId?: KhataShopInfo;
  creditLimitPaise: number;
  outstandingPaise: number;
  usedCreditPaise?: number;
  availableCreditPaise?: number;
  isOverLimit?: boolean;
  overLimitPaise?: number;
  utilizationPct?: number;
  overdueAmountPaise?: number;
  upcomingRepaymentPaise?: number;
  totalRepaidPaise?: number;
  durationDays: number;
  dueDateRule?: string;
  repaymentTerms?: string;
  conditions?: string;
  status: string;
  facilityStatus?: string;
  isCustomerVerified?: boolean;
  requiresExplicitTermsAcceptance?: boolean;
  termsAccepted?: boolean;
  termsAcceptedAt?: string;
  termsVersion?: string;
  creditAgreementRef?: string;
  nextDueDate?: string;
  suspensionReason?: string;
  rejectionReason?: string;
}

interface KhataRequest {
  _id: string;
  requestNumber: string;
  shopId?: { _id: string; name: string };
  requestedLimitPaise: number;
  preferredTenureDays: number;
  reason?: string;
  status: string;
  retailerResponseNotes?: string;
  rejectionReason?: string;
  approvedLimitPaise?: number;
  decidedAt?: string;
  createdAt: string;
}

interface KhataTxn {
  _id: string;
  transactionRef: string;
  accountId: string;
  shopId?: { _id: string; name: string } | string;
  orderNumber?: string;
  type: string;
  amountPaise: number;
  balanceBeforePaise: number;
  balanceAfterPaise: number;
  dueDate?: string;
  paymentMethod?: string;
  paymentReference?: string;
  verificationStatus?: string;
  notes?: string;
  disputed?: boolean;
  disputeNotes?: string;
  createdAt: string;
}

interface KhataObligation {
  _id: string;
  obligationNumber: string;
  accountId: string;
  shopId?: { _id: string; name: string } | string;
  orderNumber?: string;
  creditTxnRef: string;
  principalPaise: number;
  paidPaise: number;
  remainingPaise: number;
  dueDate: string;
  status: 'open' | 'partial' | 'paid' | 'overdue';
  disputed?: boolean;
  termsSnapshot?: { durationDays?: number; repaymentTerms?: string };
}

export function CustomerRetailerCreditPanel({
  shops = [],
  defaultShopId = '',
  onNotify,
  onError,
}: {
  shops: KhataShopInfo[];
  defaultShopId?: string;
  onNotify: (msg: string) => void;
  onError: (err: unknown) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [subTab, setSubTab] = useState<KhataSubTab>('overview');
  const [selectedAccountId, setSelectedAccountId] = useState<string>('');
  const [repayAmounts, setRepayAmounts] = useState<Record<string, string>>({});
  const [repayMethod, setRepayMethod] = useState<'upi' | 'card' | 'netbanking' | 'cash'>('upi');
  const [pendingRepaySession, setPendingRepaySession] = useState<{
    accountId: string;
    paymentRef: string;
    gatewayOrderId: string;
    amountPaise: number;
  } | null>(null);

  const [reqForm, setReqForm] = useState({
    shopId: defaultShopId || '',
    requestedRupees: '2500',
    durationDays: '15',
    reason: '',
    termsAccepted: true,
  });
  const [infoReply, setInfoReply] = useState<Record<string, string>>({});
  const [disputeInputs, setDisputeInputs] = useState<Record<string, string>>({});
  const [openDisputeRef, setOpenDisputeRef] = useState<string | null>(null);

  // Filters
  const [filterShopId, setFilterShopId] = useState('all');
  const [filterType, setFilterType] = useState('all');
  const [filterObStatus, setFilterObStatus] = useState('all');
  const [busy, setBusy] = useState(false);

  const { data: khataData } = useQuery({
    queryKey: ['my-khata'],
    queryFn: async () => (await api.get('/khata/my')).data.data,
  });

  useEffect(() => {
    const handler = () => {
      void qc.invalidateQueries({ queryKey: ['my-khata'] });
      void qc.invalidateQueries({ queryKey: ['customer-overview'] });
      void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('khata-detail-') });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
    };
    window.addEventListener('rh:retailer-credit-event', handler);
    return () => window.removeEventListener('rh:retailer-credit-event', handler);
  }, [qc]);

  const {
    data: allRetailersData = [],
    isFetching: retailersFetching,
    refetch: refetchAllRetailers,
  } = useQuery({
    queryKey: ['all-retailer-shops'],
    queryFn: async () => (await api.get('/shops?limit=200')).data.data || [],
    refetchInterval: 15_000,
  });

  const allRetailers: KhataShopInfo[] = useMemo(() => {
    const merged = new Map<string, KhataShopInfo>();
    for (const s of shops) {
      if (s?._id) merged.set(String(s._id), s);
    }
    for (const s of allRetailersData as KhataShopInfo[]) {
      if (s?._id && !merged.has(String(s._id))) {
        merged.set(String(s._id), s);
      }
    }
    return Array.from(merged.values());
  }, [shops, allRetailersData]);
  const nearbyIds = useMemo(() => new Set(shops.map((s) => String(s._id))), [shops]);
  const nearbyRetailers = useMemo(() => allRetailers.filter((s) => nearbyIds.has(String(s._id))), [allRetailers, nearbyIds]);
  const otherRetailers = useMemo(() => allRetailers.filter((s) => !nearbyIds.has(String(s._id))), [allRetailers, nearbyIds]);

  const summary = khataData?.summary || {
    totalApprovedLimitPaise: 0,
    usedCreditPaise: 0,
    availableCreditPaise: 0,
    totalOutstandingPaise: khataData?.totalOutstandingPaise || 0,
    overdueAmountPaise: 0,
    upcomingRepaymentPaise: 0,
    nextDueDate: null,
    totalRepaidPaise: 0,
  };
  const accounts: KhataAccount[] = khataData?.accounts || [];
  const requests: KhataRequest[] = khataData?.requests || [];
  const transactions: KhataTxn[] = khataData?.transactions || [];
  const obligations: KhataObligation[] = khataData?.obligations || [];

  const selectedShopForReq = allRetailers.find((s) => s._id === reqForm.shopId);
  const selectedAccount = accounts.find((a) => a._id === selectedAccountId) || null;

  const filteredTransactions = useMemo(() => {
    return transactions.filter((tx) => {
      const sid = typeof tx.shopId === 'object' ? tx.shopId?._id : tx.shopId;
      if (filterShopId !== 'all' && String(sid) !== filterShopId) return false;
      if (filterType !== 'all' && tx.type !== filterType) return false;
      return true;
    });
  }, [transactions, filterShopId, filterType]);

  const filteredObligations = useMemo(() => {
    return obligations.filter((ob) => {
      const sid = typeof ob.shopId === 'object' ? ob.shopId?._id : ob.shopId;
      if (filterShopId !== 'all' && String(sid) !== filterShopId) return false;
      if (filterObStatus !== 'all') {
        if (filterObStatus === 'disputed') return Boolean(ob.disputed);
        if (ob.status !== filterObStatus) return false;
      }
      return true;
    });
  }, [obligations, filterShopId, filterObStatus]);

  const handleRequestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reqForm.termsAccepted) return;
    setBusy(true);
    try {
      await api.post('/khata/request', {
        shopId: reqForm.shopId,
        requestedLimitPaise: toPaiseInput(Number(reqForm.requestedRupees)),
        durationDays: Number(reqForm.durationDays),
        reason: reqForm.reason.trim() || undefined,
        termsAccepted: true,
      });
      onNotify(isHindi ? 'दुकानदार को क्रेडिट अनुरोध सफलतापूर्वक भेजा गया।' : 'Credit request submitted for retailer approval.');
      setReqForm((f) => ({ ...f, reason: '' }));
      await qc.invalidateQueries({ queryKey: ['my-khata'] });
      await qc.invalidateQueries({ queryKey: ['customer-overview'] });
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleInitiateRepayment = async (accountId: string, fullBalancePaise?: number) => {
    const amountPaise = fullBalancePaise ?? toPaiseInput(Number(repayAmounts[accountId] || 0));
    if (!amountPaise || amountPaise <= 0) return;
    setBusy(true);
    try {
      const res = await api.post(`/khata/my/${accountId}/repay/initiate`, {
        amountPaise,
        paymentMethod: repayMethod,
      });
      const d = res.data.data;
      if (d.mode === 'cash_pending_confirmation') {
        onNotify(
          isHindi
            ? 'नकद भुगतान अनुरोध दर्ज किया गया — दुकानदार द्वारा पुष्टि के बाद शेष राशि अपडेट होगी।'
            : 'In-person cash repayment submitted. Outstanding updates after retailer confirms receipt.'
        );
        await qc.invalidateQueries({ queryKey: ['my-khata'] });
        await qc.invalidateQueries({ queryKey: ['customer-overview'] });
      } else {
        setPendingRepaySession({
          accountId,
          paymentRef: d.paymentRef,
          gatewayOrderId: d.gateway.gatewayOrderId,
          amountPaise,
        });
      }
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRepayment = async (simulateSuccess: boolean) => {
    if (!pendingRepaySession) return;
    setBusy(true);
    try {
      if (simulateSuccess) {
        await api.post(`/khata/repayments/${pendingRepaySession.paymentRef}/verify`, {
          gatewayOrderId: pendingRepaySession.gatewayOrderId,
          gatewayPaymentId: `gw_rpy_${Date.now()}`,
          sandboxSimulateSuccess: true,
        });
        onNotify(
          isHindi
            ? `सत्यापित पुनर्भुगतान ${formatINR(pendingRepaySession.amountPaise)} सफलतापूर्वक जमा हुआ!`
            : `Verified repayment of ${formatINR(pendingRepaySession.amountPaise)} posted to your Udhaar ledger!`
        );
        setPendingRepaySession(null);
        await qc.invalidateQueries({ queryKey: ['my-khata'] });
        await qc.invalidateQueries({ queryKey: ['customer-overview'] });
        await qc.invalidateQueries({ queryKey: ['notifications'] });
        await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
      } else {
        await api.post(`/khata/repayments/${pendingRepaySession.paymentRef}/fail`);
        onError(new Error(isHindi ? 'भुगतान रद्द / विफल हुआ। बकाया राशि अपरिवर्तित है।' : 'Payment cancelled or failed. Balance unchanged.'));
        setPendingRepaySession(null);
      }
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadCsvStatement = async (accountId: string) => {
    try {
      const res = await api.get(`/khata/my/${accountId}/statement?export=csv`, { responseType: 'blob' });
      const blob = new Blob([res.data], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `khata-statement-${accountId}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      onError(err);
    }
  };

  const handlePrintStatement = async (accountId: string) => {
    try {
      const res = await api.get(`/khata/my/${accountId}/statement`);
      const st = res.data.data;
      const win = window.open('', '_blank', 'width=850,height=900');
      if (!win) return;
      const rowsHtml = (st.entries || [])
        .map(
          (e: KhataTxn) =>
            `<tr><td>${e.transactionRef}</td><td>${new Date(e.createdAt).toLocaleDateString()}</td><td>${e.type}</td><td>${e.orderNumber || '-'}</td><td>${e.type === 'credit_sale' ? formatINR(e.amountPaise) : '-'}</td><td>${e.type !== 'credit_sale' ? formatINR(e.amountPaise) : '-'}</td><td>${formatINR(e.balanceAfterPaise)}</td></tr>`
        )
        .join('');
      win.document.write(
        `<html><head><title>Khata Statement</title><style>body{font-family:sans-serif;padding:28px;color:#0f172a}table{width:100%;border-collapse:collapse;margin-top:16px}th,td{border-bottom:1px solid #cbd5e1;padding:7px;text-align:left;font-size:12px}</style></head><body>` +
          `<h2>Customer Digital Khata / Udhaar Statement</h2>` +
          `<p><strong>Customer:</strong> ${st.customer?.fullName || ''} (${st.customer?.mobile || ''})<br/><strong>Retailer:</strong> ${st.retailer?.name || ''} (${st.retailer?.address || ''})</p>` +
          `<p><strong>Opening Balance:</strong> ${formatINR(st.openingBalancePaise)} &bull; <strong>Purchases:</strong> ${formatINR(st.totalPurchasesPaise)} &bull; <strong>Repayments:</strong> ${formatINR(st.totalRepaymentsPaise)} &bull; <strong>Closing Due:</strong> ${formatINR(st.closingBalancePaise)}</p>` +
          `<table><thead><tr><th>Ref</th><th>Date</th><th>Type</th><th>Order #</th><th>Debit</th><th>Credit</th><th>Balance</th></tr></thead><tbody>${rowsHtml}</tbody></table>` +
          `<script>window.print();</script></body></html>`
      );
      win.document.close();
    } catch (err) {
      onError(err);
    }
  };

  return (
    <div className="space-y-5">
      {/* 8 Summary KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard
          label={isHindi ? 'स्वीकृत क्रेडिट सीमा' : 'Total Approved Limit'}
          value={formatINR(summary.totalApprovedLimitPaise)}
          tone="blue"
          icon={<CreditCard className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'उपयोग किया गया क्रेडिट' : 'Used Credit'}
          value={formatINR(summary.usedCreditPaise)}
          tone="amber"
          icon={<Wallet className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit'}
          value={formatINR(summary.availableCreditPaise)}
          tone="green"
          icon={<CheckCircle2 className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'कुल बकाया राशि' : 'Total Outstanding'}
          value={formatINR(summary.totalOutstandingPaise)}
          tone="amber"
          icon={<BookOpenCheck className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'अतिदेय राशि' : 'Overdue Amount'}
          value={formatINR(summary.overdueAmountPaise)}
          tone={summary.overdueAmountPaise > 0 ? 'amber' : 'green'}
          icon={<AlertTriangle className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'आगामी देय (7 दिन)' : 'Upcoming Repayment'}
          value={formatINR(summary.upcomingRepaymentPaise)}
          tone="blue"
          icon={<Clock className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'अगली देय तिथि' : 'Next Due Date'}
          value={summary.nextDueDate ? formatDateIST(summary.nextDueDate) : '—'}
          tone="slate"
          icon={<Clock className="w-4 h-4" />}
        />
        <StatCard
          label={isHindi ? 'कुल भुगतान जमा' : 'Total Repaid'}
          value={formatINR(summary.totalRepaidPaise)}
          tone="green"
          icon={<ShieldCheck className="w-4 h-4" />}
        />
      </div>

      {/* Sub-navigation inside Retailer Credit */}
      <div className="flex flex-wrap gap-1.5">
        {([
          ['overview', isHindi ? `रिटेलर खाते (${accounts.length})` : `Retailer Facilities (${accounts.length})`],
          ['requests', isHindi ? `क्रेडिट अनुरोध (${requests.length})` : `Credit Requests (${requests.length})`],
          ['ledger', isHindi ? `खाता बही (${transactions.length})` : `Credit Ledger (${transactions.length})`],
          ['obligations', isHindi ? `देय तिथियां (${obligations.length})` : `Outstanding & Due Dates (${obligations.length})`],
        ] as [KhataSubTab, string][]).map(([id, lbl]) => (
          <button
            key={id}
            type="button"
            onClick={() => setSubTab(id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
              subTab === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
            }`}
          >
            {lbl}
          </button>
        ))}
      </div>

      {/* Pending Gateway Verification Modal Box */}
      {pendingRepaySession && (
        <Card className="p-4 border-amber-300 bg-amber-50 space-y-2.5 text-xs">
          <p className="font-extrabold text-amber-950">
            {isHindi
              ? `भुगतान सत्यापन लंबित (${pendingRepaySession.paymentRef}) — राशि ${formatINR(pendingRepaySession.amountPaise)}`
              : `Verify Online Repayment (${pendingRepaySession.paymentRef}) — Amount ${formatINR(pendingRepaySession.amountPaise)}`}
          </p>
          <p className="text-amber-800">
            {isHindi
              ? 'केवल गेटवे पुष्टि के बाद ही आपका उधार बकाया कम होगा।'
              : 'Outstanding credit decreases only after verified server-side gateway confirmation.'}
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={busy} onClick={() => void handleVerifyRepayment(true)}>
              {isHindi ? 'सत्यापित भुगतान पूर्ण करें' : 'Complete Verified Payment'}
            </Button>
            <Button size="sm" variant="danger" disabled={busy} onClick={() => void handleVerifyRepayment(false)}>
              {isHindi ? 'भुगतान रद्द / विफल जांचें' : 'Cancel / Payment Failed'}
            </Button>
          </div>
        </Card>
      )}

      {/* TAB 1: RETAILER FACILITIES & REPAYMENT */}
      {subTab === 'overview' && (
        <div className="space-y-4">
          {accounts.length === 0 ? (
            <EmptyState
              title={isHindi ? 'अभी कोई रिटेलर खाता नहीं' : 'No Retailer Credit Accounts Yet'}
              description={isHindi ? 'क्रेडिट अनुरोध टैब से अपने नज़दीकी किराना स्टोर से डिजिटल खाता मांगें।' : 'Request Digital Khata credit from a verified retailer store below.'}
              action={<Button onClick={() => setSubTab('requests')}>{isHindi ? 'क्रेडिट अनुरोध करें' : 'Request Credit'}</Button>}
            />
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {accounts.map((a) => {
                const effStatus = a.facilityStatus || a.status;
                const avail = a.availableCreditPaise ?? Math.max(0, a.creditLimitPaise - a.outstandingPaise);
                const statusTone =
                  effStatus === 'active' || effStatus === 'approved'
                    ? 'green'
                    : ['request_pending', 'under_review'].includes(effStatus)
                      ? 'amber'
                      : 'red';
                return (
                  <Card key={a._id} className="p-5 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center overflow-hidden shrink-0">
                          {a.shopId?.shopPhotoUrl ? (
                            <img src={a.shopId.shopPhotoUrl} alt={a.shopId.name} className="w-full h-full object-cover" />
                          ) : (
                            <Store className="w-5 h-5 text-blue-600" />
                          )}
                        </div>
                        <div>
                          <h3 className="font-extrabold text-slate-900">{a.shopId?.name || 'Retail Store'}</h3>
                          <p className="text-[11px] text-slate-500">
                            {a.durationDays} {isHindi ? 'दिन अवधि' : 'days tenure'} • Due:{' '}
                            {a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}
                          </p>
                        </div>
                      </div>
                      <Badge tone={statusTone}>{effStatus.replace('_', ' ').toUpperCase()}</Badge>
                    </div>

                    <div className="grid grid-cols-4 gap-2 text-xs bg-surface p-3 rounded-xl">
                      <div>
                        <span className="text-slate-400 block">{isHindi ? 'सीमा' : 'Limit'}</span>
                        <strong>{formatINR(a.creditLimitPaise)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">{isHindi ? 'उपयोग' : 'Used'}</span>
                        <strong className="text-amber-700">{formatINR(a.outstandingPaise)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">{isHindi ? 'उपलब्ध' : 'Available'}</span>
                        <strong className="text-emerald-700">{formatINR(avail)}</strong>
                      </div>
                      <div>
                        <span className="text-slate-400 block">{isHindi ? 'अतिदेय' : 'Overdue'}</span>
                        <strong className={(a.overdueAmountPaise || 0) > 0 ? 'text-rose-600' : 'text-slate-700'}>
                          {formatINR(a.overdueAmountPaise || 0)}
                        </strong>
                      </div>
                    </div>

                    {a.creditLimitPaise > 0 && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-semibold text-slate-600">
                          <span>{isHindi ? 'क्रेडिट उपयोग' : 'Credit Utilization'}</span>
                          <span>{a.utilizationPct ?? Math.min(100, Math.round((a.outstandingPaise / a.creditLimitPaise) * 100))}%</span>
                        </div>
                        <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                          <div
                            className={`h-full rounded-full transition-all ${
                              a.outstandingPaise > a.creditLimitPaise
                                ? 'bg-rose-600'
                                : (a.utilizationPct ?? 0) >= 80
                                  ? 'bg-amber-500'
                                  : 'bg-emerald-600'
                            }`}
                            style={{ width: `${Math.min(100, a.utilizationPct ?? Math.round((a.outstandingPaise / a.creditLimitPaise) * 100))}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {(a.isOverLimit || a.outstandingPaise > a.creditLimitPaise) && (
                      <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-[11px] font-bold text-rose-800 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
                        <span>
                          {isHindi
                            ? `वर्तमान बकाया स्वीकृत सीमा से ${formatINR(a.overLimitPaise ?? Math.max(0, a.outstandingPaise - a.creditLimitPaise))} अधिक है। उपलब्ध क्रेडिट ₹0 है।`
                            : `Over-limit by ${formatINR(a.overLimitPaise ?? Math.max(0, a.outstandingPaise - a.creditLimitPaise))}. Available credit is ₹0 until repaid.`}
                        </span>
                      </div>
                    )}

                    {(a.suspensionReason || a.rejectionReason) && (
                      <p className="text-[11px] text-rose-700 font-semibold">
                        Note: {a.suspensionReason || a.rejectionReason}
                      </p>
                    )}

                    {a.requiresExplicitTermsAcceptance && !a.termsAcceptedAt && (
                      <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-2">
                        <p className="font-bold text-amber-950">
                          {isHindi
                            ? 'क्रेडिट का उपयोग करने से पहले दुकान की शर्तें स्वीकार करें:'
                            : 'Accept Retailer Credit Terms before placing Pay Later orders:'}
                        </p>
                        <p className="text-amber-900">
                          {a.repaymentTerms || `${a.durationDays} days tenure`} • {a.conditions || 'Zero-interest store Khata credit.'}
                        </p>
                        <Button
                          size="sm"
                          disabled={busy}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              await api.post(`/khata/my/${a._id}/accept-terms`, {
                                termsAccepted: true,
                                termsVersion: a.termsVersion || 'v1.0',
                                acceptanceMethod: 'customer_portal',
                              });
                              onNotify(isHindi ? 'क्रेडिट शर्तें स्वीकार की गईं।' : 'Credit terms accepted.');
                              await qc.invalidateQueries({ queryKey: ['my-khata'] });
                              await qc.invalidateQueries({ queryKey: ['customer-overview'] });
                            } catch (err) {
                              onError(err);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          {isHindi ? 'शर्तें स्वीकार करें' : 'Accept Credit Terms'}
                        </Button>
                      </div>
                    )}

                    {a.outstandingPaise > 0 && (
                      <div className="space-y-2 pt-1 border-t border-slate-100">
                        <div className="flex flex-wrap gap-2 items-center text-xs">
                          <select
                            value={repayMethod}
                            onChange={(e) => setRepayMethod(e.target.value as typeof repayMethod)}
                            className="px-2.5 py-2 border border-slate-200 rounded-xl bg-white font-semibold"
                          >
                            <option value="upi">UPI (Verified)</option>
                            <option value="card">Debit / Credit Card</option>
                            <option value="netbanking">Net Banking</option>
                            {a.shopId?.creditAllowCashRepayment !== false && (
                              <option value="cash">In-Person Cash (Retailer Confirm)</option>
                            )}
                          </select>
                          <input
                            type="number"
                            min={1}
                            placeholder={isHindi ? 'राशि (₹)' : 'Amount (₹)'}
                            value={repayAmounts[a._id] || ''}
                            onChange={(e) => setRepayAmounts({ ...repayAmounts, [a._id]: e.target.value })}
                            className="px-3 py-2 border border-slate-300 rounded-xl text-xs flex-1 min-w-[100px]"
                          />
                          <Button size="sm" disabled={busy} onClick={() => void handleInitiateRepayment(a._id)}>
                            {isHindi ? 'भुगतान करें' : 'Repay'}
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void handleInitiateRepayment(a._id, a.outstandingPaise)}
                          >
                            {isHindi ? 'पूरा चुकाएँ' : 'Pay Full'}
                          </Button>
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap gap-2 pt-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedAccountId((cur) => (cur === a._id ? '' : a._id))}
                      >
                        <Info className="w-3.5 h-3.5 mr-1" />
                        {selectedAccountId === a._id
                          ? isHindi
                            ? 'विवरण छुपाएँ'
                            : 'Hide Details'
                          : isHindi
                            ? 'विवरण देखें'
                            : 'View Details'}
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void handleDownloadCsvStatement(a._id)}>
                        <Download className="w-3.5 h-3.5 mr-1" /> CSV
                      </Button>
                      <Button size="sm" variant="ghost" onClick={() => void handlePrintStatement(a._id)}>
                        <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्टेटमेंट' : 'Statement PDF'}
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}

          {selectedAccount && (
            <Card className="p-5 border-blue-200 bg-blue-50/30 space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="font-extrabold text-sm text-slate-900">
                  {selectedAccount.shopId?.name} — {isHindi ? 'सुविधा शर्तें व बकाया विवरण' : 'Facility Terms & Summary'}
                </h4>
                <button
                  type="button"
                  onClick={() => setSelectedAccountId('')}
                  className="text-xs font-bold text-blue-700 underline"
                >
                  {isHindi ? 'बंद करें' : 'Close'}
                </button>
              </div>
              <p className="text-xs text-slate-600">
                {selectedAccount.repaymentTerms || selectedAccount.shopId?.creditPolicyText || 'Standard Khata repayment terms'}
                {selectedAccount.conditions ? ` • Conditions: ${selectedAccount.conditions}` : ''}
              </p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => { setFilterShopId(String(selectedAccount.shopId?._id)); setSubTab('ledger'); }}>
                  <FileText className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'खाता बही देखें' : 'Inspect Ledger'}
                </Button>
                <Button size="sm" variant="outline" onClick={() => { setFilterShopId(String(selectedAccount.shopId?._id)); setSubTab('obligations'); }}>
                  <Clock className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'देय तिथियां देखें' : 'Inspect Obligations'}
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* TAB 2: CREDIT REQUEST FORM & HISTORY */}
      {subTab === 'requests' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isHindi ? 'रिटेलर से डिजिटल खाता क्रेडिट के लिए आवेदन करें' : 'Request Retailer Digital Khata Credit'}
              </h3>
              <div className="flex items-center gap-2 text-[11px] text-slate-500">
                <span>
                  {allRetailers.length} {isHindi ? 'सक्रिय स्टोर उपलब्ध' : 'live stores loaded'}
                </span>
                <button
                  type="button"
                  onClick={() => void refetchAllRetailers()}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-semibold"
                >
                  <RefreshCw className={`w-3 h-3 ${retailersFetching ? 'animate-spin' : ''}`} />
                  {isHindi ? 'ताज़ा करें' : 'Refresh'}
                </button>
              </div>
            </div>
            <form onSubmit={handleRequestSubmit} className="space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <select
                  required
                  value={reqForm.shopId}
                  onChange={(e) => setReqForm({ ...reqForm, shopId: e.target.value })}
                  className="px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="">{isHindi ? '-- स्टोर चुनें --' : '-- Select Retailer Store --'}</option>
                  {nearbyRetailers.length > 0 && (
                    <optgroup label={isHindi ? 'आपके पिनकोड में नज़दीकी स्टोर' : 'Nearby Retailers (Your Pincode)'}>
                      {nearbyRetailers.map((s) => (
                        <option key={s._id} value={s._id} disabled={s.creditEnabled === false}>
                          {s.name}
                          {s.city || s.pincode ? ` — ${[s.city, s.pincode ? `PIN ${s.pincode}` : ''].filter(Boolean).join(' • ')}` : ''}
                          {s.creditEnabled === false ? (isHindi ? ' (क्रेडिट बंद)' : ' (Credit Disabled)') : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {(nearbyRetailers.length > 0 ? otherRetailers : allRetailers).length > 0 && (
                    <optgroup
                      label={
                        nearbyRetailers.length > 0
                          ? isHindi
                            ? 'सभी स्वीकृत किराना स्टोर'
                            : 'All Approved Retailers on RashanHub'
                          : isHindi
                            ? `सभी उपलब्ध स्टोर (${allRetailers.length})`
                            : `All Approved Retailers (${allRetailers.length})`
                      }
                    >
                      {(nearbyRetailers.length > 0 ? otherRetailers : allRetailers).map((s) => (
                        <option key={s._id} value={s._id} disabled={s.creditEnabled === false}>
                          {s.name}
                          {s.city || s.pincode ? ` — ${[s.city, s.pincode ? `PIN ${s.pincode}` : ''].filter(Boolean).join(' • ')}` : ''}
                          {s.creditEnabled === false ? (isHindi ? ' (क्रेडिट बंद)' : ' (Credit Disabled)') : ''}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
                <input
                  type="number"
                  min={100}
                  required
                  value={reqForm.requestedRupees}
                  onChange={(e) => setReqForm({ ...reqForm, requestedRupees: e.target.value })}
                  placeholder={isHindi ? 'अनुरोधित सीमा (₹)' : 'Requested Limit (₹)'}
                  className="px-3 py-2 border border-slate-200 rounded-xl"
                />
                <select
                  value={reqForm.durationDays}
                  onChange={(e) => setReqForm({ ...reqForm, durationDays: e.target.value })}
                  className="px-3 py-2 border border-slate-200 rounded-xl bg-white"
                >
                  <option value="7">7 Days</option>
                  <option value="15">15 Days</option>
                  <option value="30">30 Days</option>
                </select>
              </div>
              {selectedShopForReq && (
                <div className="p-3 rounded-xl bg-surface border border-slate-200 text-slate-700 space-y-1">
                  <div className="font-bold text-slate-900">
                    {selectedShopForReq.name} — {isHindi ? 'क्रेडिट नीति' : 'Retailer Credit Policy'}
                  </div>
                  <p>{selectedShopForReq.creditPolicyText || 'Interest-free neighborhood household grocery credit.'}</p>
                  {selectedShopForReq.creditMaxLimitPaise && (
                    <p className="text-slate-500">Max Limit: {formatINR(selectedShopForReq.creditMaxLimitPaise)}</p>
                  )}
                </div>
              )}
              <input
                value={reqForm.reason}
                onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })}
                placeholder={isHindi ? 'क्रेडिट अनुरोध का कारण (उदा. मासिक राशन खरीद)' : 'Reason for requesting credit (e.g. monthly household groceries)'}
                className="w-full px-3 py-2 border border-slate-200 rounded-xl"
              />
              <label className="flex items-center gap-2 text-slate-700">
                <input
                  type="checkbox"
                  checked={reqForm.termsAccepted}
                  onChange={(e) => setReqForm({ ...reqForm, termsAccepted: e.target.checked })}
                  required
                />
                <span>
                  {isHindi
                    ? 'मैं रिटेलर की उधार भुगतान शर्तों और देय तिथि नियमों से सहमत हूँ।'
                    : 'I confirm & accept the retailer credit repayment terms and due-date policy.'}
                </span>
              </label>
              <Button type="submit" disabled={busy || !reqForm.termsAccepted}>
                {isHindi ? 'अनुरोध सबमिट करें' : 'Submit Credit Request'}
              </Button>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">
              {isHindi ? 'मेरे क्रेडिट अनुरोध इतिहास' : 'Credit Request History'}
            </h3>
            {requests.length === 0 ? (
              <p className="text-xs text-slate-500">{isHindi ? 'अभी कोई आवेदन नहीं।' : 'No credit requests submitted yet.'}</p>
            ) : (
              <div className="space-y-2.5 text-xs">
                {requests.map((r) => (
                  <div key={r._id} className="p-3.5 rounded-xl bg-surface border border-slate-200 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-black text-slate-900">{r.requestNumber}</span> •{' '}
                        <span className="font-bold text-blue-700">{r.shopId?.name || 'Retail Store'}</span>
                        <div className="text-slate-500 mt-0.5">
                          Requested: {formatINR(r.requestedLimitPaise)} ({r.preferredTenureDays} days) • {formatDateIST(r.createdAt)}
                        </div>
                      </div>
                      <Badge tone={r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}>
                        {r.status.replace('_', ' ').toUpperCase()}
                      </Badge>
                    </div>
                    {r.approvedLimitPaise && r.status === 'approved' && (
                      <p className="text-emerald-700 font-bold">
                        Approved Limit: {formatINR(r.approvedLimitPaise)}
                      </p>
                    )}
                    {(r.rejectionReason || r.retailerResponseNotes) && (
                      <p className="text-slate-700">
                        <strong>{isHindi ? 'दुकानदार प्रतिक्रिया:' : 'Retailer Response:'}</strong>{' '}
                        {r.rejectionReason || r.retailerResponseNotes}
                      </p>
                    )}
                    {r.status === 'more_info_required' && (
                      <div className="flex gap-2 pt-1">
                        <input
                          value={infoReply[r._id] || ''}
                          onChange={(e) => setInfoReply({ ...infoReply, [r._id]: e.target.value })}
                          placeholder={isHindi ? 'अतिरिक्त विवरण दर्ज करें...' : 'Submit requested details...'}
                          className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded-lg bg-white"
                        />
                        <Button
                          size="sm"
                          onClick={async () => {
                            if (!infoReply[r._id]?.trim()) return;
                            try {
                              await api.post(`/khata/requests/${r._id}/reply`, { customerInfoReply: infoReply[r._id].trim() });
                              onNotify(isHindi ? 'अतिरिक्त जानकारी भेजी गई।' : 'Additional info sent to retailer.');
                              await qc.invalidateQueries({ queryKey: ['my-khata'] });
                            } catch (err) {
                              onError(err);
                            }
                          }}
                        >
                          {isHindi ? 'भेजें' : 'Submit Info'}
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* TAB 3: COMPLETE CREDIT LEDGER */}
      {subTab === 'ledger' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900">
              {isHindi ? 'खाता बही लेनदेन विवरण' : 'Immutable Retailer Credit Ledger'}
            </h3>
            <div className="flex flex-wrap gap-2 text-xs">
              <select
                value={filterShopId}
                onChange={(e) => setFilterShopId(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white"
              >
                <option value="all">{isHindi ? 'सभी स्टोर' : 'All Retailers'}</option>
                {accounts.map((a) => (
                  <option key={a._id} value={String(a.shopId?._id || '')}>
                    {a.shopId?.name || 'Retail Store'}
                  </option>
                ))}
              </select>
              <select
                value={filterType}
                onChange={(e) => setFilterType(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white"
              >
                <option value="all">{isHindi ? 'सभी प्रकार' : 'All Types'}</option>
                <option value="credit_sale">Credit Purchase</option>
                <option value="partial_repayment">Partial Repayment</option>
                <option value="full_repayment">Full Repayment</option>
                <option value="repayment">Repayment</option>
                <option value="reversal">Reversal</option>
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 text-slate-500">
                <tr>
                  <th className="py-2 pr-3">Txn ID</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Retailer</th>
                  <th className="py-2 pr-3">Order</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Debit / Credit</th>
                  <th className="py-2 pr-3">Balance</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredTransactions.map((tx) => {
                  const sName = typeof tx.shopId === 'object' ? tx.shopId?.name : 'Store';
                  const isDebit = tx.type === 'credit_sale' || tx.type === 'fee';
                  return (
                    <tr key={tx._id}>
                      <td className="py-2.5 pr-3 font-bold text-slate-900">{tx.transactionRef}</td>
                      <td className="py-2.5 pr-3 text-slate-500 whitespace-nowrap">{formatDateIST(tx.createdAt)}</td>
                      <td className="py-2.5 pr-3">{sName}</td>
                      <td className="py-2.5 pr-3 font-mono">{tx.orderNumber || '—'}</td>
                      <td className="py-2.5 pr-3 uppercase text-[10px] font-bold">{tx.type.replace('_', ' ')}</td>
                      <td className={`py-2.5 pr-3 font-extrabold ${isDebit ? 'text-rose-600' : 'text-emerald-700'}`}>
                        {isDebit ? `+${formatINR(tx.amountPaise)}` : `-${formatINR(tx.amountPaise)}`}
                      </td>
                      <td className="py-2.5 pr-3 font-bold">{formatINR(tx.balanceAfterPaise)}</td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={tx.verificationStatus === 'pending_verification' ? 'amber' : tx.verificationStatus === 'rejected' ? 'red' : 'green'}>
                          {(tx.verificationStatus || 'verified').replace('_', ' ')}
                        </Badge>
                        {tx.disputed && <Badge tone="red">Disputed</Badge>}
                      </td>
                      <td className="py-2.5">
                        {!tx.disputed && (
                          <button
                            type="button"
                            onClick={() => setOpenDisputeRef(tx.transactionRef)}
                            className="text-blue-700 font-semibold hover:underline"
                          >
                            {isHindi ? 'विवाद' : 'Dispute'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {openDisputeRef && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 flex flex-wrap gap-2 items-center text-xs">
              <span className="font-bold text-rose-900">Flag Dispute ({openDisputeRef}):</span>
              <input
                value={disputeInputs[openDisputeRef] || ''}
                onChange={(e) => setDisputeInputs({ ...disputeInputs, [openDisputeRef]: e.target.value })}
                placeholder="Describe discrepancy..."
                className="flex-1 px-2.5 py-1.5 border border-rose-200 rounded-lg bg-white"
              />
              <Button
                size="sm"
                variant="danger"
                onClick={async () => {
                  try {
                    await api.post(`/khata/transactions/${openDisputeRef}/dispute`, {
                      disputeNotes: disputeInputs[openDisputeRef] || 'Transaction discrepancy reported',
                    });
                    onNotify('Transaction flagged as disputed and retailer notified.');
                    setOpenDisputeRef(null);
                    await qc.invalidateQueries({ queryKey: ['my-khata'] });
                  } catch (err) {
                    onError(err);
                  }
                }}
              >
                Submit Dispute
              </Button>
            </div>
          )}
        </Card>
      )}

      {/* TAB 4: REPAYMENT OBLIGATIONS & OVERDUE MANAGEMENT */}
      {subTab === 'obligations' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-extrabold text-slate-900">
              {isHindi ? 'ऑर्डर-वार बकाया व देय तिथियां' : 'Per-Order Repayment Obligations & Due Dates'}
            </h3>
            <div className="flex flex-wrap gap-2 text-xs">
              <select
                value={filterObStatus}
                onChange={(e) => setFilterObStatus(e.target.value)}
                className="px-2.5 py-1.5 border border-slate-200 rounded-xl bg-white"
              >
                <option value="all">{isHindi ? 'सभी स्थिति' : 'All Obligations'}</option>
                <option value="open">Current / Open</option>
                <option value="partial">Partially Repaid</option>
                <option value="overdue">Overdue</option>
                <option value="paid">Fully Repaid</option>
                <option value="disputed">Disputed</option>
              </select>
            </div>
          </div>

          {filteredObligations.length === 0 ? (
            <p className="text-xs text-slate-500">{isHindi ? 'कोई बकाया रिकॉर्ड नहीं।' : 'No matching obligations found.'}</p>
          ) : (
            <div className="space-y-2.5 text-xs">
              {filteredObligations.map((ob) => {
                const sName = typeof ob.shopId === 'object' ? ob.shopId?.name : 'Store';
                return (
                  <div key={ob._id} className="p-3.5 rounded-xl bg-surface border border-slate-200 flex flex-wrap justify-between items-center gap-3">
                    <div>
                      <div className="font-extrabold text-slate-900">
                        {ob.obligationNumber} • {ob.orderNumber || ob.creditTxnRef}
                      </div>
                      <div className="text-slate-500">
                        {sName} • Due: <strong>{formatDateIST(ob.dueDate)}</strong> • Terms: {ob.termsSnapshot?.repaymentTerms || `${ob.termsSnapshot?.durationDays || 15} days`}
                      </div>
                    </div>
                    <div className="text-right space-y-1">
                      <div className="font-black text-slate-900">
                        Remaining {formatINR(ob.remainingPaise)} / {formatINR(ob.principalPaise)}
                      </div>
                      <Badge tone={ob.status === 'paid' ? 'green' : ob.status === 'overdue' ? 'red' : 'amber'}>
                        {ob.status.toUpperCase()}
                      </Badge>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Card>
      )}
    </div>
  );
}
