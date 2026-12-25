import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  FileCheck2,
  Landmark,
  RefreshCcw,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../services/api';
import { useLanguage } from '../hooks/useLanguage';
import { Badge, Button, Card, EmptyState, StatCard, StatusPill } from './ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../utils/format';

interface LenderCreditPanelProps {
  onNotify: (msg: string) => void;
  onError: (err: unknown) => void;
  fromCheckoutReturnUrl?: string;
}

const CONSENT_ITEMS = [
  {
    key: 'data_sharing' as const,
    mandatory: true,
    en: 'I explicitly consent to share my profile and order eligibility data with the selected regulated lender.',
    hi: 'मैं चयनित विनियमित ऋणदाता के साथ अपनी प्रोफ़ाइल और ऑर्डर पात्रता विवरण साझा करने की स्पष्ट सहमति देता/देती हूँ।',
  },
  {
    key: 'kyc_processing' as const,
    mandatory: true,
    en: 'I consent to KYC identity verification through the lender-supported KYC provider.',
    hi: 'मैं ऋणदाता-समर्थित KYC प्रदाता के माध्यम से KYC पहचान सत्यापन की सहमति देता/देती हूँ।',
  },
  {
    key: 'credit_assessment' as const,
    mandatory: true,
    en: 'I authorize credit underwriting and applicable credit bureau checks by the lender.',
    hi: 'मैं ऋणदाता द्वारा क्रेडिट मूल्यांकन और लागू क्रेडिट ब्यूरो जांच की अनुमति देता/देती हूँ।',
  },
  {
    key: 'lender_terms' as const,
    mandatory: true,
    en: 'I have reviewed and accept the lender Key Fact Statement (KFS), pricing, fees, and repayment terms.',
    hi: 'मैंने ऋणदाता के KFS, ब्याज, शुल्क और पुनर्भुगतान नियमों की समीक्षा कर स्वीकार किया है।',
  },
  {
    key: 'communication' as const,
    mandatory: false,
    en: 'Optional: Receive lender repayment reminders and facility updates via SMS / WhatsApp.',
    hi: 'वैकल्पिक: SMS / WhatsApp द्वारा ऋणदाता भुगतान रिमाइंडर और सूचनाएँ प्राप्त करें।',
  },
];

export function CustomerLenderCreditPanel({ onNotify, onError, fromCheckoutReturnUrl }: LenderCreditPanelProps) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();

  const [selectedProductId, setSelectedProductId] = useState<string>('');
  const [wizardApp, setWizardApp] = useState<any>(null);
  const [reqAmountRupees, setReqAmountRupees] = useState('5000');
  const [tenureDays, setTenureDays] = useState(30);

  // Separate explicit unchecked consents (never preselected!)
  const [consentsState, setConsentsState] = useState<Record<string, boolean>>({
    data_sharing: false,
    kyc_processing: false,
    credit_assessment: false,
    lender_terms: false,
    communication: false,
  });

  const [infoReplyText, setInfoReplyText] = useState('');
  const [selectedFacilityId, setSelectedFacilityId] = useState<string | null>(null);
  const [repayAmountRupees, setRepayAmountRupees] = useState('');
  const [repayMethod, setRepayMethod] = useState<'upi' | 'card' | 'netbanking'>('upi');
  const [pendingGatewaySession, setPendingGatewaySession] = useState<{
    paymentRef: string;
    gatewayOrderId: string;
    amountPaise: number;
    isSandbox: boolean;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const productsQ = useQuery({
    queryKey: ['lender-credit-products'],
    queryFn: async () => (await api.get('/lender-credit/products?applicantType=customer')).data.data,
  });

  const productDetailQ = useQuery({
    queryKey: ['lender-credit-product-terms', selectedProductId],
    enabled: Boolean(selectedProductId),
    queryFn: async () => (await api.get(`/lender-credit/products/${selectedProductId}`)).data.data,
  });

  const dashboardQ = useQuery({
    queryKey: ['lender-credit-dashboard'],
    queryFn: async () => (await api.get('/lender-credit/dashboard')).data.data,
  });

  const facilityDetailQ = useQuery({
    queryKey: ['lender-credit-facility', selectedFacilityId],
    enabled: Boolean(selectedFacilityId),
    queryFn: async () => (await api.get(`/lender-credit/facilities/${selectedFacilityId}`)).data.data,
  });

  const summary = dashboardQ.data?.summary || {
    totalApprovedCreditLimitPaise: 0,
    availableCreditPaise: 0,
    usedCreditPaise: 0,
    totalOutstandingPaise: 0,
    totalAmountRepaidPaise: 0,
    upcomingRepaymentPaise: 0,
    nextDueDate: null,
    overdueAmountPaise: 0,
  };
  const facilities: any[] = dashboardQ.data?.facilities || [];
  const applications: any[] = dashboardQ.data?.applications || [];
  const consents: any[] = dashboardQ.data?.consents || [];
  const products: any[] = productsQ.data?.products || [];
  const providers: any[] = productsQ.data?.providers || [];

  const refreshAll = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['lender-credit-dashboard'] }),
      qc.invalidateQueries({ queryKey: ['lender-credit-products'] }),
      qc.invalidateQueries({ queryKey: ['my-lender-apps'] }),
      selectedFacilityId ? qc.invalidateQueries({ queryKey: ['lender-credit-facility', selectedFacilityId] }) : Promise.resolve(),
    ]);
  };

  const handleSelectProduct = (prod: any) => {
    setSelectedProductId(String(prod._id));
    setWizardApp(null);
    const mid = Math.min(prod.maxAmountPaise || 500000, Math.max(prod.minAmountPaise || 50000, 500000));
    setReqAmountRupees(String(Math.round(mid / 100)));
    setTenureDays((prod.tenureOptionsDays && prod.tenureOptionsDays[0]) || 30);
    setConsentsState({
      data_sharing: false,
      kyc_processing: false,
      credit_assessment: false,
      lender_terms: false,
      communication: false,
    });
  };

  const handleInitiateApp = async () => {
    const pd = productDetailQ.data?.product;
    if (!pd) return;
    setBusy(true);
    try {
      const res = await api.post('/lender-credit/applications/initiate', {
        lenderCode: pd.lenderCode,
        productId: String(pd._id),
        requestedAmountPaise: toPaiseInput(Number(reqAmountRupees)),
        tenureDays,
        lendingType: 'b2c_personal',
      });
      setWizardApp(res.data.data.application);
      onNotify(
        isHindi
          ? `आवेदन ${res.data.data.application.applicationNumber} शुरू किया गया। सहमति और KYC पूरा करें।`
          : `Application ${res.data.data.application.applicationNumber} initiated. Review & record explicit consents next.`
      );
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitConsents = async () => {
    if (!wizardApp) return;
    setBusy(true);
    try {
      const payloadConsents = CONSENT_ITEMS.map((ci) => ({
        consentType: ci.key,
        consentVersion: 'v1.0',
        mandatory: ci.mandatory,
        accepted: Boolean(consentsState[ci.key]),
        termsSnapshotUrl: productDetailQ.data?.terms?.termsUrl || '',
        evidenceText: isHindi ? ci.hi : ci.en,
      }));
      const res = await api.post(`/lender-credit/applications/${wizardApp._id}/consent`, { consents: payloadConsents });
      setWizardApp(res.data.data.application);
      onNotify(isHindi ? 'स्पष्ट सहमति दर्ज की गई। अब ऋणदाता KYC पूरा करें।' : 'Explicit consents recorded. Proceed to lender-supported KYC.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleInitiateKyc = async () => {
    if (!wizardApp) return;
    setBusy(true);
    try {
      const res = await api.post(`/lender-credit/applications/${wizardApp._id}/kyc/initiate`, {
        kycMethod: productDetailQ.data?.terms?.kycFlowType || wizardApp.kycMethod || 'provider_api',
      });
      setWizardApp(res.data.data.application);
      onNotify(isHindi ? 'ऋणदाता KYC सत्र प्रारंभ हुआ।' : 'Lender KYC session initiated.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSandboxKycCallback = async (status: 'verified' | 'failed' | 'expired') => {
    if (!wizardApp) return;
    setBusy(true);
    try {
      const res = await api.post(`/lender-credit/applications/${wizardApp._id}/kyc/callback`, {
        kycStatus: status,
        reason: status === 'verified' ? undefined : `Sandbox KYC ${status}`,
      });
      setWizardApp(res.data.data);
      onNotify(`KYC ${status}`);
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitToLender = async () => {
    if (!wizardApp) return;
    setBusy(true);
    try {
      const res = await api.post(`/lender-credit/applications/${wizardApp._id}/submit`, {});
      const updatedApp = res.data.data.application || res.data.data;
      setWizardApp(updatedApp);
      onNotify(isHindi ? `आवेदन ऋणदाता API को भेजा गया (${updatedApp.status})` : `Application submitted to lender (${updatedApp.status})`);
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleAcceptAgreement = async (appId: string) => {
    setBusy(true);
    try {
      const res = await api.post(`/lender-credit/applications/${appId}/accept-agreement`, {});
      setWizardApp(res.data.data.application);
      onNotify(isHindi ? 'KFS स्वीकार किया गया और क्रेडिट सुविधा सक्रिय हो गई।' : 'Lender KFS accepted and facility activated.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAppStatus = async (appId: string) => {
    setBusy(true);
    try {
      const res = await api.get(`/lender-credit/applications/${appId}/status`);
      if (wizardApp && String(wizardApp._id) === String(appId)) {
        setWizardApp(res.data.data.application);
      }
      onNotify(isHindi ? 'ऋणदाता से नवीनतम स्थिति सिंक की गई।' : 'Latest status synchronized from lender.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleSendAdditionalInfo = async (appId: string) => {
    if (!infoReplyText.trim()) return;
    setBusy(true);
    try {
      await api.post(`/lender-credit/applications/${appId}/reply`, { customerInfoReply: infoReplyText });
      setInfoReplyText('');
      onNotify(isHindi ? 'अतिरिक्त जानकारी ऋणदाता को भेजी गई।' : 'Additional details submitted to lender.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleWithdrawConsent = async (consentId: string) => {
    setBusy(true);
    try {
      await api.post(`/lender-credit/consents/${consentId}/withdraw`, { reason: 'Customer withdrew consent' });
      onNotify(isHindi ? 'सहमति वापस ले ली गई।' : 'Consent withdrawn.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleInitiateRepay = async () => {
    if (!selectedFacilityId || !repayAmountRupees) return;
    setBusy(true);
    try {
      const amtPaise = toPaiseInput(Number(repayAmountRupees));
      const res = await api.post(`/lender-credit/facilities/${selectedFacilityId}/repay/initiate`, {
        amountPaise: amtPaise,
        paymentMethod: repayMethod,
      });
      setPendingGatewaySession({
        paymentRef: res.data.data.paymentRef,
        gatewayOrderId: res.data.data.gateway.gatewayOrderId,
        amountPaise: amtPaise,
        isSandbox: Boolean(res.data.data.gateway.isSandbox),
      });
      onNotify(isHindi ? 'भुगतान सत्र तैयार है। बैलेंस अपडेट करने के लिए सत्यापन पूरा करें।' : 'Payment session created. Complete gateway verification to update balance.');
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyRepay = async () => {
    if (!pendingGatewaySession) return;
    setBusy(true);
    try {
      await api.post(`/lender-credit/repayments/${pendingGatewaySession.paymentRef}/verify`, {
        gatewayOrderId: pendingGatewaySession.gatewayOrderId,
        gatewayPaymentId: `gw_lnd_${Date.now()}`,
        sandboxSimulateSuccess: pendingGatewaySession.isSandbox,
      });
      setPendingGatewaySession(null);
      setRepayAmountRupees('');
      onNotify(isHindi ? 'पुनर्भुगतान सत्यापित एवं दर्ज किया गया।' : 'Lender repayment verified & updated.');
      await refreshAll();
    } catch (err) {
      onError(err);
    } finally {
      setBusy(false);
    }
  };

  const facDetail = facilityDetailQ.data;

  return (
    <div className="space-y-6">
      {/* Compliance Notice */}
      <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 font-semibold flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
          <span>
            {isHindi
              ? 'तृतीय-पक्ष ऋणदाता क्रेडिट: सभी ऋण सीमाएँ, KYC, ब्याज व स्वीकृति केवल अधिकृत विनियमित ऋणदाता API द्वारा तय होती हैं। KiranaHub स्वयं ऋण स्वीकृत नहीं करता।'
              : 'Regulated Partner Credit: All eligibility decisions, limits, KYC, interest rates, and KFS terms come strictly from authorized third-party lenders. KiranaHub never self-approves credit.'}
          </span>
        </div>
        {fromCheckoutReturnUrl && (
          <a href={fromCheckoutReturnUrl} className="px-3 py-1 rounded-lg bg-amber-700 text-white font-bold hover:bg-amber-800">
            {isHindi ? 'चेकआउट पर लौटें →' : 'Return to Checkout →'}
          </a>
        )}
      </div>

      {/* 1. EIGHT CUSTOMER DASHBOARD STATS */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <StatCard label={isHindi ? 'स्वीकृत कुल सीमा' : 'Total Approved Limit'} value={formatINR(summary.totalApprovedCreditLimitPaise)} tone="blue" icon={<Landmark className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'उपलब्ध क्रेडिट' : 'Available Credit'} value={formatINR(summary.availableCreditPaise)} tone="green" icon={<CheckCircle2 className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'प्रयुक्त क्रेडिट' : 'Used Credit'} value={formatINR(summary.usedCreditPaise)} tone="amber" icon={<CreditCard className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'कुल बकाया' : 'Total Outstanding'} value={formatINR(summary.totalOutstandingPaise)} tone="amber" icon={<Wallet className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'कुल चुकाया गया' : 'Total Amount Repaid'} value={formatINR(summary.totalAmountRepaidPaise)} tone="green" icon={<FileCheck2 className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'आगामी भुगतान' : 'Upcoming Repayment'} value={formatINR(summary.upcomingRepaymentPaise)} tone="blue" icon={<Clock className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'अगली देय तिथि' : 'Next Due Date'} value={summary.nextDueDate ? formatDateIST(summary.nextDueDate) : '—'} tone="slate" icon={<Clock className="w-4 h-4" />} />
        <StatCard label={isHindi ? 'अतिदेय राशि' : 'Overdue Amount'} value={formatINR(summary.overdueAmountPaise)} tone={summary.overdueAmountPaise > 0 ? 'amber' : 'green'} icon={<AlertTriangle className="w-4 h-4" />} />
      </div>

      {/* 2. APPROVED LENDER FACILITIES (SEPARATE PER LENDER) */}
      <div className="space-y-3">
        <h3 className="text-sm font-extrabold text-slate-900">
          {isHindi ? 'मेरी सक्रिय ऋणदाता सुविधाएँ (प्रत्येक ऋणदाता अलग)' : 'My Third-Party Lender Facilities (Separate per Lender)'}
        </h3>
        {facilities.length === 0 ? (
          <Card className="p-4 text-xs text-slate-500">
            {isHindi
              ? 'अभी कोई स्वीकृत ऋणदाता सुविधा सक्रिय नहीं है। नीचे उपलब्ध ऋणदाता उत्पाद चुनें।'
              : 'No verified lender facilities active yet. Explore available regulated lenders below.'}
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {facilities.map((f) => (
              <Card key={f._id} className="p-5 space-y-3 border-slate-200">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-extrabold text-slate-900">{f.lenderName}</span>
                      {f.isTestData && <Badge tone="amber">SANDBOX</Badge>}
                    </div>
                    <p className="text-xs text-slate-500">
                      {f.productName} • Ref: <span className="font-mono">{f.facilityRef}</span> ({f.applicationNumber})
                    </p>
                  </div>
                  <StatusPill status={f.facilityStatus} />
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-50 p-3 rounded-xl text-xs">
                  <div><span className="text-slate-500 block">Approved</span><strong>{formatINR(f.approvedLimitPaise)}</strong></div>
                  <div><span className="text-slate-500 block">Available</span><strong className="text-emerald-700">{formatINR(f.availableCreditPaise)}</strong></div>
                  <div><span className="text-slate-500 block">Used</span><strong>{formatINR(f.usedCreditPaise)}</strong></div>
                  <div><span className="text-slate-500 block">Outstanding</span><strong className="text-rose-600">{formatINR(f.outstandingPaise)}</strong></div>
                </div>
                <div className="flex flex-wrap justify-between items-center text-[11px] text-slate-600 gap-2">
                  <span>APR: {(f.aprBps / 100).toFixed(2)}% • Fee: {formatINR(f.processingFeePaise)}</span>
                  <span>{f.nextDueDate ? `Next Due: ${formatDateIST(f.nextDueDate)}` : 'No pending dues'}</span>
                </div>
                <div className="flex justify-end">
                  <Button size="sm" variant={selectedFacilityId === f._id ? 'primary' : 'outline'} onClick={() => setSelectedFacilityId(selectedFacilityId === f._id ? null : f._id)}>
                    {selectedFacilityId === f._id
                      ? isHindi ? 'विवरण छिपाएँ' : 'Hide Dashboard'
                      : isHindi ? 'वित्तीय विवरण और भुगतान देखें' : 'View Financial Dashboard & Repay'}
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* FACILITY FINANCIAL DASHBOARD, SCHEDULE & PAYMENT-VERIFIED REPAYMENT */}
      {selectedFacilityId && facDetail && (
        <Card className="p-5 border-blue-200 bg-blue-50/20 space-y-5">
          <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-3">
            <div>
              <h4 className="font-extrabold text-slate-900">
                {facDetail.facility.lenderName} — {facDetail.facility.productName} ({facDetail.facility.facilityRef})
              </h4>
              <p className="text-xs text-slate-500">
                Last Synced: {formatDateIST(facDetail.facility.lastVerifiedSyncAt)} • Conditions: {facDetail.facility.validityConditions}
              </p>
            </div>
            <Badge tone={facDetail.facility.facilityStatus === 'active' ? 'green' : 'amber'}>
              {String(facDetail.facility.facilityStatus).toUpperCase()}
            </Badge>
          </div>

          {/* Financing Charges */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs bg-white p-3.5 rounded-xl border">
            <div><span className="text-slate-500 block">Interest / APR</span><strong>{(facDetail.facility.aprBps / 100).toFixed(2)}% p.a.</strong></div>
            <div><span className="text-slate-500 block">Processing Fee</span><strong>{formatINR(facDetail.facility.processingFeePaise)}</strong></div>
            <div><span className="text-slate-500 block">Other Charges + Tax</span><strong>{formatINR((facDetail.facility.otherChargesPaise || 0) + (facDetail.facility.taxOnChargesPaise || 0))}</strong></div>
            <div><span className="text-slate-500 block">Grievance Officer</span><strong className="truncate block">{facDetail.facility.grievanceContact || 'As per Lender KFS'}</strong></div>
          </div>

          {/* Supported Repayment Initiation & Verification */}
          {facDetail.facility.outstandingPaise > 0 && (
            <div className="p-4 rounded-xl bg-white border space-y-3 text-xs">
              <h5 className="font-extrabold text-slate-900">{isHindi ? 'सत्यापित ऋणदाता पुनर्भुगतान' : 'Make Verified Repayment'}</h5>
              <div className="flex flex-wrap gap-2 items-center">
                <input
                  type="number"
                  min={1}
                  placeholder={isHindi ? 'राशि (₹)' : 'Amount (₹)'}
                  value={repayAmountRupees}
                  onChange={(e) => setRepayAmountRupees(e.target.value)}
                  className="w-36 px-3 py-2 border rounded-lg"
                />
                <select value={repayMethod} onChange={(e) => setRepayMethod(e.target.value as any)} className="px-3 py-2 border rounded-lg bg-white">
                  <option value="upi">UPI</option>
                  <option value="card">Card</option>
                  <option value="netbanking">Net Banking</option>
                </select>
                <Button size="sm" disabled={busy || !repayAmountRupees} onClick={handleInitiateRepay}>
                  {isHindi ? 'भुगतान शुरू करें' : 'Initiate Repayment'}
                </Button>
              </div>
              {pendingGatewaySession && (
                <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap items-center justify-between gap-2">
                  <span>
                    Gateway Ref: <strong className="font-mono">{pendingGatewaySession.paymentRef}</strong> ({formatINR(pendingGatewaySession.amountPaise)}) — Awaiting verified confirmation
                  </span>
                  <Button size="sm" disabled={busy} onClick={handleVerifyRepay}>
                    {pendingGatewaySession.isSandbox ? 'Verify Sandbox Gateway Callback' : 'Complete Provider Verification'}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* Repayment Obligations Schedule */}
          <div className="space-y-2 text-xs">
            <h5 className="font-extrabold text-slate-900">{isHindi ? 'किस्त और पुनर्भुगतान अनुसूची' : 'Repayment Schedule & History'}</h5>
            {(facDetail.repayments || []).length === 0 ? (
              <p className="text-slate-500">No repayment instalments scheduled yet.</p>
            ) : (
              <div className="bg-white rounded-xl border divide-y">
                {facDetail.repayments.map((r: any) => (
                  <div key={r._id} className="p-3 flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <span className="font-bold">#{r.installmentNo} • {r.repaymentRef}</span>
                      <div className="text-[11px] text-slate-500">
                        Due: {formatDateIST(r.dueDate)} {r.providerPaymentRef ? `• Provider Ref: ${r.providerPaymentRef}` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-3">
                      <div className="text-right">
                        <div className="font-bold">{formatINR(r.amountDuePaise)}</div>
                        <div className="text-[11px] text-slate-500">Paid: {formatINR(r.amountPaidPaise)}</div>
                      </div>
                      <StatusPill status={r.paymentStatus} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Utilizations & Refund Status */}
          <div className="space-y-2 text-xs">
            <h5 className="font-extrabold text-slate-900">{isHindi ? 'ऑर्डर उपयोग और रिफंड इतिहास' : 'Credit Utilization & Refund History'}</h5>
            {(facDetail.utilizations || []).length === 0 ? (
              <p className="text-slate-500">No purchases utilized on this facility yet.</p>
            ) : (
              <div className="bg-white rounded-xl border divide-y">
                {facDetail.utilizations.map((u: any) => (
                  <div key={u._id} className="p-3 flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <span className="font-bold font-mono">{u.utilizationRef}</span> • Order <strong>{u.orderNumber}</strong>
                      <div className="text-[11px] text-slate-500">
                        Authorized: {formatINR(u.authorizedAmountPaise)} {u.refundRef ? `• Refund Ref: ${u.refundRef} (${formatINR(u.refundAmountPaise)})` : ''}
                      </div>
                    </div>
                    <StatusPill status={u.utilizationStatus} />
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 3. AVAILABLE LENDER PRODUCTS & APPLICATION WIZARD */}
      <div className="space-y-3">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
            <Sparkles className="w-4 h-4 text-blue-600" />
            {isHindi ? 'उपलब्ध विनियमित ऋणदाता और उत्पाद' : 'Available Regulated Lenders & Credit Products'}
          </h3>
          <Button size="sm" variant="outline" onClick={() => api.get('/lender-credit/products?applicantType=customer&refresh=true').then(() => refreshAll())}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'ऋणदाता उत्पाद सिंक करें' : 'Refresh Live Products'}
          </Button>
        </div>

        {/* Provider connectivity summary when no catalog products synced yet */}
        {products.length === 0 ? (
          <Card className="p-5 space-y-2 text-xs">
            <EmptyState
              title={isHindi ? 'कोई सक्रिय ऋणदाता उत्पाद कॉन्फ़िगर नहीं है' : 'No verified lender products published yet'}
              description={
                providers.length > 0
                  ? `${providers.map((p) => `${p.name} (${p.availabilityStatus})`).join(' • ')}`
                  : 'Admins must configure authorized lender integrations & credentials in Admin Panel -> Lender Management.'
              }
            />
          </Card>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {products.map((p) => (
              <Card key={p._id} className="p-5 space-y-3">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <Building2 className="w-4 h-4 text-blue-600" />
                      <span className="font-extrabold text-slate-900">{p.lenderName}</span>
                      {p.isTestData && <Badge tone="amber">SANDBOX</Badge>}
                    </div>
                    <h4 className="font-bold text-slate-800 text-sm mt-0.5">{p.name}</h4>
                    <p className="text-[11px] text-slate-500">
                      {p.regulatedEntityName} • {String(p.productType || 'credit_line').replace('_', ' ').toUpperCase()}
                    </p>
                  </div>
                  <Badge tone={p.providerConnected ? 'green' : 'amber'}>
                    {p.availabilityStatus === 'connected_http'
                      ? 'LIVE API READY'
                      : p.availabilityStatus === 'sandbox_mock'
                        ? 'SANDBOX READY'
                        : 'API UNCONFIGURED'}
                  </Badge>
                </div>

                <div className="grid grid-cols-3 gap-2 bg-slate-50 p-2.5 rounded-xl text-xs">
                  <div><span className="text-slate-500 block">Credit Range</span><strong>{formatINR(p.minAmountPaise)} – {formatINR(p.maxAmountPaise)}</strong></div>
                  <div><span className="text-slate-500 block">APR / Pricing</span><strong>{(p.aprBps / 100).toFixed(2)}% p.a.</strong></div>
                  <div><span className="text-slate-500 block">Processing Fee</span><strong>{(p.processingFeeBps / 100).toFixed(2)}%</strong></div>
                </div>

                <div className="text-[11px] text-slate-600 space-y-0.5">
                  <div>Tenures: {(p.tenureOptionsDays || [30]).join(', ')} days • Frequency: {p.repaymentFrequency || 'monthly'}</div>
                  <div>KYC: {(p.kycRequirements || ['Identity Verification']).join(', ')}</div>
                  {p.eligibilityCriteria && <div>Eligibility: {p.eligibilityCriteria}</div>}
                </div>

                <div className="flex justify-end">
                  <Button
                    size="sm"
                    disabled={!p.providerConnected}
                    onClick={() => handleSelectProduct(p)}
                  >
                    {p.providerConnected
                      ? (isHindi ? 'शर्तें देखें और आवेदन करें' : 'View Terms & Apply')
                      : (isHindi ? 'प्रदाता कॉन्फ़िगर नहीं है' : 'Provider Not Connected')}
                    <ArrowRight className="w-3.5 h-3.5 ml-1" />
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>

      {/* STEP-BY-STEP LENDER APPLICATION WIZARD */}
      {selectedProductId && productDetailQ.data && (
        <Card className="p-5 border-2 border-blue-200 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2 border-b pb-3">
            <div>
              <h3 className="text-base font-extrabold text-slate-900">
                {productDetailQ.data.lender.name} — {productDetailQ.data.product.name}
              </h3>
              <p className="text-xs text-slate-500">
                {isHindi ? 'संकेतक शर्तें — अंतिम सीमा और दरें ऋणदाता द्वारा स्वीकृत होने पर लागू होंगी' : 'Indicative Terms & KFS Disclosure (Final approved amount & terms decided exclusively by lender)'}
              </p>
            </div>
            <Button size="sm" variant="ghost" onClick={() => setSelectedProductId('')}>Close</Button>
          </div>

          {/* Step 2: Full Terms & Conditions */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-50 p-3.5 rounded-xl border">
            <div><strong>APR & Interest:</strong> {(productDetailQ.data.terms.aprBps / 100).toFixed(2)}% ({productDetailQ.data.terms.interestInfo})</div>
            <div><strong>Processing & Charges:</strong> {(productDetailQ.data.terms.processingFeeBps / 100).toFixed(2)}% + {formatINR(productDetailQ.data.terms.otherChargesPaise)}</div>
            <div><strong>Late Payment:</strong> {productDetailQ.data.terms.lateChargeInfo}</div>
            <div><strong>Prepayment / Foreclosure:</strong> {productDetailQ.data.terms.prepaymentConditions}</div>
            <div><strong>Cancellation / Cooling-off:</strong> {productDetailQ.data.terms.cancellationConditions}</div>
            <div><strong>Refund Rules:</strong> {productDetailQ.data.terms.refundHandlingRules}</div>
            <div><strong>Grievance Officer:</strong> {productDetailQ.data.terms.grievanceContact}</div>
            {productDetailQ.data.terms.termsUrl && (
              <div>
                <a href={productDetailQ.data.terms.termsUrl} target="_blank" rel="noreferrer" className="text-blue-700 font-bold inline-flex items-center gap-1 underline">
                  Full Lender Terms <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
          </div>

          {!wizardApp ? (
            <div className="flex flex-wrap gap-3 items-end text-xs">
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'अनुरोधित राशि (₹)' : 'Requested Credit Amount (₹)'}</label>
                <input
                  type="number"
                  value={reqAmountRupees}
                  onChange={(e) => setReqAmountRupees(e.target.value)}
                  className="px-3 py-2 border rounded-xl w-44"
                />
              </div>
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'अवधि (दिन)' : 'Tenure (Days)'}</label>
                <select value={tenureDays} onChange={(e) => setTenureDays(Number(e.target.value))} className="px-3 py-2 border rounded-xl bg-white">
                  {(productDetailQ.data.terms.tenureOptionsDays || [15, 30, 60]).map((d: number) => (
                    <option key={d} value={d}>{d} Days</option>
                  ))}
                </select>
              </div>
              <Button disabled={busy} onClick={handleInitiateApp}>
                {isHindi ? 'आवेदन शुरू करें (कदम 1)' : 'Proceed to Explicit Consent (Step 1)'}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-mono font-bold text-slate-900">
                  {wizardApp.applicationNumber} • Requested {formatINR(wizardApp.requestedAmountPaise)}
                </span>
                <div className="flex items-center gap-2">
                  <Badge tone="blue">KYC: {wizardApp.kycStatus}</Badge>
                  <StatusPill status={wizardApp.status} />
                </div>
              </div>

              {/* Step 3: Explicit Separate Consents (Never Preselected!) */}
              {wizardApp.status === 'consent_pending' && (
                <div className="p-4 rounded-xl bg-white border space-y-2.5 text-xs">
                  <h4 className="font-extrabold text-slate-900">{isHindi ? 'कदम 2: अलग-अलग स्पष्ट सहमति दर्ज करें' : 'Step 2: Explicit Customer Consent (No Pre-selection)'}</h4>
                  {CONSENT_ITEMS.map((c) => (
                    <label key={c.key} className="flex items-start gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(consentsState[c.key])}
                        onChange={(e) => setConsentsState({ ...consentsState, [c.key]: e.target.checked })}
                        className="mt-0.5"
                      />
                      <span>
                        {isHindi ? c.hi : c.en}{' '}
                        {c.mandatory ? <strong className="text-rose-600">*</strong> : null}
                      </span>
                    </label>
                  ))}
                  <Button size="sm" disabled={busy} onClick={handleSubmitConsents}>
                    {isHindi ? 'सहमति सुरक्षित करें और आगे बढ़ें' : 'Record Consents & Continue to KYC'}
                  </Button>
                </div>
              )}

              {/* Step 4: Lender-Supported KYC */}
              {['kyc_pending', 'kyc_in_progress', 'kyc_failed'].includes(wizardApp.status) && (
                <div className="p-4 rounded-xl bg-white border space-y-3 text-xs">
                  <h4 className="font-extrabold text-slate-900">{isHindi ? 'कदम 3: ऋणदाता KYC सत्यापन' : 'Step 3: Lender-Supported KYC Flow'}</h4>
                  <p className="text-slate-600">
                    Session Ref: <strong className="font-mono">{wizardApp.kycSessionRef || 'Not initiated'}</strong> • Status: <strong>{wizardApp.kycStatus}</strong>
                    {wizardApp.kycFailureReason ? <span className="text-rose-600"> ({wizardApp.kycFailureReason})</span> : null}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button size="sm" disabled={busy} onClick={handleInitiateKyc}>
                      {wizardApp.kycSessionRef ? 'Re-initiate KYC Session' : 'Start Lender KYC Session'}
                    </Button>
                    {wizardApp.isTestData && wizardApp.kycSessionRef && (
                      <>
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => handleSandboxKycCallback('verified')}>
                          Complete Sandbox KYC (Pass)
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleSandboxKycCallback('failed')}>
                          Simulate KYC Fail
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              )}

              {/* Step 5: Submit to Lender API */}
              {wizardApp.kycStatus === 'verified' && ['initiated', 'kyc_pending', 'kyc_in_progress'].includes(wizardApp.status) && (
                <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <span className="font-bold text-emerald-900">
                    {isHindi ? 'सहमति व KYC सत्यापित। अब आवेदन ऋणदाता को सबमिट करें।' : 'Consents & KYC verified. Ready to submit application to lender API.'}
                  </span>
                  <Button size="sm" disabled={busy} onClick={handleSubmitToLender}>
                    {isHindi ? 'ऋणदाता API पर भेजें' : 'Submit to Lender API'}
                  </Button>
                </div>
              )}

              {/* Step 6: Agreement Acceptance / Additional Info */}
              {wizardApp.status === 'agreement_pending' && (
                <div className="p-4 rounded-xl bg-blue-50 border border-blue-200 flex flex-wrap justify-between items-center gap-2 text-xs">
                  <div>
                    <strong>Approved Limit: {formatINR(wizardApp.approvedLimitPaise)}</strong> • APR: {(wizardApp.aprBps / 100).toFixed(2)}%
                    {wizardApp.kfsDocument && (
                      <div className="text-slate-600">
                        KFS Total Repayable: {formatINR(wizardApp.kfsDocument.totalRepayablePaise)} • Processing Fee: {formatINR(wizardApp.kfsDocument.processingFeePaise)}
                      </div>
                    )}
                  </div>
                  <Button size="sm" disabled={busy} onClick={() => handleAcceptAgreement(wizardApp._id)}>
                    {isHindi ? 'KFS स्वीकारें व सुविधा सक्रिय करें' : 'Accept KFS & Activate Facility'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      )}

      {/* 4. ALL APPLICATIONS TIMELINE & CONSENT AUDIT LOGS */}
      {applications.length > 0 && (
        <Card className="p-5 space-y-3 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900">
            {isHindi ? 'ऋणदाता आवेदन ट्रैकिंग' : 'Lender Applications & Verified Status Timeline'}
          </h3>
          <div className="divide-y">
            {applications.map((a) => (
              <div key={a._id} className="py-3 space-y-2">
                <div className="flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="font-bold text-slate-900">{a.applicationNumber}</span> • {a.lenderCode}{' '}
                    {a.isTestData && <Badge tone="amber">SANDBOX</Badge>}
                    {a.externalApplicationRef && <span className="text-slate-500 ml-1 font-mono">(Ref: {a.externalApplicationRef})</span>}
                    <div className="text-slate-500">
                      Requested: {formatINR(a.requestedAmountPaise)} • Approved: <strong>{formatINR(a.approvedLimitPaise)}</strong> • KYC: {a.kycStatus}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill status={a.status} />
                    {a.status === 'agreement_pending' && (
                      <Button size="sm" disabled={busy} onClick={() => handleAcceptAgreement(a._id)}>Accept KFS</Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleSyncAppStatus(a._id)}>
                      <RefreshCcw className="w-3.5 h-3.5 mr-1" /> Sync Status
                    </Button>
                  </div>
                </div>
                {a.rejectionReason && (
                  <p className="text-rose-700 font-semibold">Lender Note: {a.rejectionReason}</p>
                )}
                {a.status === 'additional_info_required' && (
                  <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 flex flex-wrap gap-2 items-center">
                    <span className="text-amber-900 font-semibold">{a.additionalInfoRequiredNote || 'Lender requested additional info:'}</span>
                    <input
                      value={infoReplyText}
                      onChange={(e) => setInfoReplyText(e.target.value)}
                      placeholder="Reply to lender..."
                      className="px-2.5 py-1 border rounded-lg flex-1 bg-white"
                    />
                    <Button size="sm" disabled={busy} onClick={() => handleSendAdditionalInfo(a._id)}>Send Reply</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        </Card>
      )}

      {consents.length > 0 && (
        <Card className="p-5 space-y-2 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'मेरा सहमति रिकॉर्ड' : 'Recorded Customer Consents'}</h3>
          <div className="divide-y">
            {consents.slice(0, 12).map((c) => (
              <div key={c._id} className="py-2 flex flex-wrap justify-between items-center gap-2">
                <div>
                  <span className="font-mono font-bold">{c.consentRef}</span> • {c.lenderCode} • {String(c.consentType).replace('_', ' ')} ({c.consentVersion})
                  <div className="text-[11px] text-slate-400">{formatDateIST(c.acceptedAt || c.createdAt)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={c.consentStatus === 'accepted' ? 'green' : 'red'}>{c.consentStatus.toUpperCase()}</Badge>
                  {c.consentStatus === 'accepted' && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => handleWithdrawConsent(c._id)}>
                      Withdraw
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}
