import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Eye,
  FileCheck2,
  FileSignature,
  FileText,
  MapPin,
  Package,
  Percent,
  Plus,
  RefreshCcw,
  ShieldAlert,
  ShoppingBag,
  UserCheck,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

type DetailTab =
  | 'overview'
  | 'owner'
  | 'documents'
  | 'verification'
  | 'warehouses'
  | 'locations'
  | 'products'
  | 'inventory'
  | 'pricing'
  | 'relationships'
  | 'orders'
  | 'invoices'
  | 'commission'
  | 'payouts'
  | 'credit'
  | 'agreements'
  | 'reports'
  | 'audit';

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'active':
    case 'approved':
    case 'verified':
    case 'delivered':
    case 'settled':
    case 'reconciled':
    case 'signed':
      return 'green';
    case 'blocked':
    case 'suspended':
    case 'rejected':
    case 'failed':
    case 'expired':
    case 'revoked':
    case 'cancelled':
      return 'red';
    case 'pending':
    case 'pending_approval':
    case 'draft':
    case 'submitted':
    case 'under_review':
    case 'additional_docs_required':
    case 'additional_info_required':
    case 'on_hold':
      return 'amber';
    case 'processing':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminWholesalerDetailPage({
  wholesalerId,
  backTab = 'ws-all',
  onBack,
  onNotify,
}: {
  wholesalerId: string;
  backTab?: string;
  onBack?: () => void;
  onNotify: (msg: string) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);
  const [sectionTab, setSectionTab] = useState<DetailTab>('overview');
  const [busy, setBusy] = useState(false);

  // Modals
  const [approveModal, setApproveModal] = useState(false);
  const [approveDecision, setApproveDecision] = useState<'approved' | 'rejected' | 'under_review' | 'additional_docs_required'>('approved');
  const [approveReason, setApproveReason] = useState('');
  const [approveNotes, setApproveNotes] = useState('');

  const [statusModal, setStatusModal] = useState<'active' | 'inactive' | 'blocked' | 'suspended' | null>(null);
  const [statusReason, setStatusReason] = useState('');

  const [docModal, setDocModal] = useState<{ docId: string; name: string } | null>(null);
  const [docStatus, setDocStatus] = useState<'verified' | 'rejected' | 'additional_info_required'>('verified');
  const [docReason, setDocReason] = useState('');

  const [whModal, setWhModal] = useState(false);
  const [whForm, setWhForm] = useState({ code: '', name: '', address: '', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', serviceablePincodes: '462001', assignedZoneCode: '' });

  const [pinsModal, setPinsModal] = useState(false);
  const [pinsInput, setPinsInput] = useState('');
  const [zoneInput, setZoneInput] = useState('');

  const [stockModal, setStockModal] = useState<{ inventoryId: string; productName: string } | null>(null);
  const [stockDelta, setStockDelta] = useState('0');
  const [stockReason, setStockReason] = useState('');

  const [payoutModal, setPayoutModal] = useState<{ settlementId: string; ref: string; action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' } | null>(null);
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutUtr, setPayoutUtr] = useState('');

  const [agreeModal, setAgreeModal] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'wholesalers.view_sensitive' && perms.has('wholesalers.manage'));
    return {
      approve: has('wholesalers.approve'),
      status: has('wholesalers.manage_status'),
      docs: has('wholesalers.verify_documents'),
      products: has('wholesalers.manage_products'),
      inventory: has('wholesalers.manage_inventory'),
      serviceAreas: has('wholesalers.manage_service_areas'),
      payouts: has('wholesalers.manage_payout'),
      agreements: has('wholesalers.manage_agreements'),
    };
  }, [user]);

  const detailQ = useQuery({
    queryKey: ['admin-wholesaler-detail', wholesalerId],
    queryFn: async () => (await api.get(`/admin/wholesalers/${wholesalerId}`)).data.data,
    refetchOnWindowFocus: false,
  });

  const agreeQ = useQuery({
    queryKey: ['admin-ws-agreement-templates'],
    queryFn: async () => (await api.get('/admin/wholesalers/agreements')).data.data,
    enabled: agreeModal,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const data = detailQ.data;
  const profile = data?.profile;

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-wholesaler-detail', wholesalerId] });
    queryClient.invalidateQueries({ queryKey: ['admin-wholesalers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-wholesaler-analytics'] });
  };

  const handleBack = () => {
    if (onBack) return onBack();
    navigate(`/admin?tab=${encodeURIComponent(backTab)}`);
  };

  const submitApprove = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/${profile._id}/approve`, {
        decision: approveDecision,
        reason: approveReason.trim() || undefined,
        internalNotes: approveNotes.trim() || undefined,
      });
      onNotify(isHindi ? `थोक आवेदन ${approveDecision} किया गया` : `Wholesaler onboarding ${approveDecision}`);
      setApproveModal(false);
      setApproveReason('');
      setApproveNotes('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async () => {
    if (!profile || !statusModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/${profile._id}/status`, {
        accountStatus: statusModal,
        reason: statusReason.trim() || undefined,
      });
      onNotify(isHindi ? `खाता स्थिति ${statusModal} में अपडेट हुई` : `Wholesaler status updated to ${statusModal}`);
      setStatusModal(null);
      setStatusReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitDocReview = async () => {
    if (!profile || !docModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/${profile._id}/documents/${docModal.docId}`, {
        status: docStatus,
        reason: docReason.trim() || undefined,
      });
      onNotify(isHindi ? 'दस्तावेज़ समीक्षा अपडेट हुई' : `Document marked ${docStatus}`);
      setDocModal(null);
      setDocReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitWarehouse = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      const pins = whForm.serviceablePincodes.split(/[\s,]+/).map((p) => p.trim()).filter((p) => /^\d{6}$/.test(p));
      await api.post(`/admin/wholesalers/${profile._id}/warehouses`, {
        ...whForm,
        serviceablePincodes: pins,
        assignedZoneCode: whForm.assignedZoneCode || undefined,
      });
      onNotify(isHindi ? 'गोदाम जोड़ा गया' : 'Warehouse added & serviceability synchronized');
      setWhModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitPins = async () => {
    if (!profile) return;
    const pins = pinsInput.split(/[\s,]+/).map((p) => p.trim()).filter((p) => /^\d{6}$/.test(p));
    if (!pins.length) {
      onNotify('Enter at least one valid 6-digit PIN code');
      return;
    }
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/${profile._id}/service-areas`, {
        serviceablePincodes: pins,
        primaryZoneCode: zoneInput.trim() || undefined,
      });
      onNotify(isHindi ? 'सेवा योग्य पिनकोड अपडेट हुए' : 'Serviceable PIN codes updated');
      setPinsModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitStockAdjust = async () => {
    if (!stockModal) return;
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) return onNotify('Enter non-zero integer delta');
    setBusy(true);
    try {
      await api.post(`/admin/wholesalers/inventory/${stockModal.inventoryId}/adjust`, { deltaQty: delta, reason: stockReason.trim() });
      onNotify(isHindi ? 'इन्वेंटरी लेज़र अपडेट हुआ' : 'Inventory adjusted cleanly');
      setStockModal(null);
      setStockReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitPayoutAction = async () => {
    if (!payoutModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/wholesalers/payouts/${payoutModal.settlementId}/action`, {
        action: payoutModal.action,
        reason: payoutReason.trim() || undefined,
        utrNumber: payoutUtr.trim() || undefined,
      });
      onNotify(isHindi ? 'पेआउट कार्रवाई पूर्ण हुई' : `Payout ${payoutModal.action} processed`);
      setPayoutModal(null);
      setPayoutReason('');
      setPayoutUtr('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitAssignAgreement = async () => {
    if (!profile || !selectedTemplateId) return;
    setBusy(true);
    try {
      await api.post('/admin/wholesalers/agreements/assign', { templateId: selectedTemplateId, wholesalerId: profile._id });
      onNotify(isHindi ? 'अनुबंध थोक विक्रेता को सौंपा गया' : 'Agreement assigned');
      setAgreeModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return <Card className="p-8 text-center text-sm font-semibold text-slate-500">{t('admin:wholesalerMgmt.loading')}</Card>;
  }

  if (detailQ.isError || !profile) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm font-bold text-rose-700">{getApiError(detailQ.error) || t('admin:wholesalerMgmt.errorTitle')}</p>
        <div className="flex justify-center gap-2">
          <Button variant="outline" onClick={handleBack}><ArrowLeft className="w-4 h-4 mr-1" />{t('admin:wholesalerMgmt.actions.backToList')}</Button>
          <Button onClick={refreshAll}><RefreshCcw className="w-4 h-4 mr-1" />{t('admin:wholesalerMgmt.retry')}</Button>
        </div>
      </Card>
    );
  }

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'overview', label: t('admin:wholesalerMgmt.tabs.overview') },
    { id: 'owner', label: t('admin:wholesalerMgmt.tabs.owner') },
    { id: 'documents', label: t('admin:wholesalerMgmt.tabs.documents'), count: profile.documents?.length || 0 },
    { id: 'verification', label: t('admin:wholesalerMgmt.tabs.verification') },
    { id: 'warehouses', label: t('admin:wholesalerMgmt.tabs.warehouses'), count: data.warehouses?.length || 0 },
    { id: 'locations', label: t('admin:wholesalerMgmt.tabs.locations'), count: profile.serviceablePincodes?.length || 0 },
    { id: 'products', label: t('admin:wholesalerMgmt.tabs.products'), count: data.products?.length || 0 },
    { id: 'inventory', label: t('admin:wholesalerMgmt.tabs.inventory'), count: data.inventory?.length || 0 },
    { id: 'pricing', label: t('admin:wholesalerMgmt.tabs.pricing'), count: (data.pricing?.slabs?.length || 0) + (data.pricing?.contracts?.length || 0) },
    { id: 'relationships', label: t('admin:wholesalerMgmt.tabs.relationships'), count: data.relationships?.length || 0 },
    { id: 'orders', label: t('admin:wholesalerMgmt.tabs.orders'), count: data.orders?.length || 0 },
    { id: 'invoices', label: t('admin:wholesalerMgmt.tabs.invoices'), count: data.invoices?.length || 0 },
    { id: 'commission', label: t('admin:wholesalerMgmt.tabs.commission'), count: data.commissionLogs?.length || 0 },
    { id: 'payouts', label: t('admin:wholesalerMgmt.tabs.payouts'), count: data.settlements?.length || 0 },
    { id: 'credit', label: t('admin:wholesalerMgmt.tabs.credit'), count: data.credit?.accounts?.length || 0 },
    { id: 'agreements', label: t('admin:wholesalerMgmt.tabs.agreements'), count: data.agreements?.length || 0 },
    { id: 'reports', label: t('admin:wholesalerMgmt.tabs.reports') },
    { id: 'audit', label: t('admin:wholesalerMgmt.tabs.audit'), count: data.auditLogs?.length || 0 },
  ];

  return (
    <div className="space-y-4">
      <Card className="p-5 bg-gradient-to-r from-indigo-50/80 via-white to-blue-50/60 border-indigo-100">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-indigo-600 to-blue-700 text-white flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
              {profile.companyLogoUrl ? <img src={profile.companyLogoUrl} alt={profile.companyName} className="w-full h-full object-cover" /> : <Warehouse className="w-7 h-7" />}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={handleBack} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline mr-1">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('admin:wholesalerMgmt.actions.backToList')}
                </button>
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">{profile.wholesalerCode}</span>
                <Badge tone={statusTone(profile.approvalStatus)}>{t(`admin:wholesalerMgmt.statuses.${profile.approvalStatus}`, { defaultValue: profile.approvalStatus })}</Badge>
                <Badge tone={statusTone(profile.accountStatus || 'active')}>{t(`admin:wholesalerMgmt.statuses.${profile.accountStatus || 'active'}`, { defaultValue: profile.accountStatus || 'active' })}</Badge>
              </div>
              <h2 className="text-xl font-black text-slate-900 mt-1">{profile.companyName}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {profile.businessType || profile.category} • Owner: {profile.ownerDetails?.fullName || profile.owner?.fullName || '—'} ({profile.mobile}) • {profile.city} ({profile.pincode})
              </p>
              {profile.masked && <p className="text-[11px] font-semibold text-amber-700 mt-1">{t('admin:wholesalerMgmt.maskedHint')}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={refreshAll}><RefreshCcw className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.refresh')}</Button>
            {can.approve && <Button size="sm" onClick={() => setApproveModal(true)}><UserCheck className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.reviewOnboarding')}</Button>}
            {can.serviceAreas && (
              <Button size="sm" variant="outline" onClick={() => { setPinsInput((profile.serviceablePincodes || [profile.pincode]).join(', ')); setZoneInput(profile.primaryZoneCode || ''); setPinsModal(true); }}>
                <MapPin className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.updateServiceAreas')}
              </Button>
            )}
            {can.status && profile.accountStatus !== 'blocked' && <Button size="sm" variant="danger" onClick={() => setStatusModal('blocked')}><Ban className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.block')}</Button>}
            {can.status && profile.accountStatus !== 'suspended' && <Button size="sm" variant="outline" onClick={() => setStatusModal('suspended')}><ShieldAlert className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.suspend')}</Button>}
            {can.status && (profile.accountStatus !== 'active' || profile.approvalStatus === 'suspended') && profile.approvalStatus !== 'rejected' && (
              <Button size="sm" onClick={() => setStatusModal('active')}><CheckCircle2 className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.activate')}</Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-4">
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.warehouses')}</p><p className="text-lg font-black">{data.summary?.totalWarehouses || 0}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.products')}</p><p className="text-lg font-black">{data.summary?.totalProducts || 0}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.orders')}</p><p className="text-lg font-black">{data.summary?.totalOrders || 0}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.sales')}</p><p className="text-lg font-black text-blue-700">{formatINR(data.summary?.totalSalesPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.pendingPayout')}</p><p className="text-lg font-black text-emerald-700">{formatINR(data.summary?.pendingPayoutPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:wholesalerMgmt.columns.creditDue')}</p><p className="text-lg font-black text-amber-700">{formatINR(data.summary?.creditOutstandingPaise || 0)}</p></div>
        </div>
      </Card>

      {/* 18 Section Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-2xl border border-slate-200">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setSectionTab(tb.id)}
            className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition ${
              sectionTab === tb.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tb.label}
            {tb.count !== undefined ? ` (${tb.count})` : ''}
          </button>
        ))}
      </div>

      {sectionTab === 'overview' && (
        <Card className="p-4 grid md:grid-cols-2 gap-3 text-xs">
          <div><span className="text-slate-500">Company:</span> <strong>{profile.companyName}</strong></div>
          <div><span className="text-slate-500">Registration Type:</span> <strong>{profile.registrationType || '—'}</strong></div>
          <div><span className="text-slate-500">GSTIN:</span> <strong className="font-mono">{profile.gstin || 'Optional / Not Provided'}</strong></div>
          <div><span className="text-slate-500">PAN:</span> <strong className="font-mono">{profile.panNumber || '—'}</strong></div>
          <div><span className="text-slate-500">FSSAI:</span> <strong>{profile.fssaiNumber || '—'}</strong></div>
          <div><span className="text-slate-500">Dispatch / Min Order:</span> <strong>{profile.dispatchTimeHours || 24}h / {formatINR(profile.minOrderPaise)}</strong></div>
          <div className="md:col-span-2"><span className="text-slate-500">Address:</span> <strong>{profile.address}, {profile.city}, {profile.state} ({profile.pincode})</strong></div>
          <div className="md:col-span-2 text-[11px] text-slate-500 pt-2 border-t border-slate-100">{t('admin:wholesalerMgmt.banners.orderPreserved')}</div>
        </Card>
      )}

      {sectionTab === 'owner' && (
        <Card className="p-4 grid md:grid-cols-2 gap-3 text-xs">
          <div><span className="text-slate-500">Owner Full Name:</span> <strong>{profile.ownerDetails?.fullName || profile.owner?.fullName || '—'}</strong></div>
          <div><span className="text-slate-500">Mobile:</span> <strong className="font-mono">{profile.owner?.mobile || profile.mobile}</strong></div>
          <div><span className="text-slate-500">Email:</span> <strong>{profile.email || profile.owner?.email || '—'}</strong></div>
          <div><span className="text-slate-500">Bank (Masked):</span> <strong className="font-mono">{profile.bankDetails?.bankName || '—'} ({profile.bankDetails?.accountNumberMasked || '****'})</strong></div>
        </Card>
      )}

      {sectionTab === 'documents' && (
        <Card className="p-4 space-y-3 text-xs">
          {!(profile.documents?.length) ? <p className="text-slate-500">{t('admin:wholesalerMgmt.emptyTitle')}</p> : (
            <div className="grid md:grid-cols-2 gap-3">
              {profile.documents.map((d: { _id?: string; docId?: string; docType: string; name: string; status?: string; signedUrl?: string; uploadedAt: string }, idx: number) => (
                <div key={d.docId || d._id || idx} className="p-3 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex justify-between"><span className="uppercase font-extrabold"><FileCheck2 className="w-3.5 h-3.5 inline mr-1 text-blue-600" />{d.docType}</span><Badge tone={statusTone(d.status || 'submitted')}>{d.status || 'submitted'}</Badge></div>
                  <p className="font-semibold">{d.name} • {formatDateIST(d.uploadedAt)}</p>
                  <div className="flex gap-2">
                    {d.signedUrl && <a href={d.signedUrl} target="_blank" rel="noreferrer" className="px-2.5 py-1 rounded-lg border border-slate-200 text-blue-700 font-bold">{t('admin:wholesalerMgmt.actions.previewDoc')}</a>}
                    {can.docs && <Button size="sm" variant="outline" onClick={() => setDocModal({ docId: d.docId || d._id || d.docType, name: d.name })}>Review</Button>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {sectionTab === 'verification' && (
        <Card className="p-4 space-y-2 text-xs">
          <p><strong>Approval Status:</strong> <Badge tone={statusTone(profile.approvalStatus)}>{profile.approvalStatus}</Badge></p>
          <p><strong>Verification Status:</strong> <Badge tone={statusTone(profile.verificationStatus || 'pending')}>{profile.verificationStatus || 'pending'}</Badge></p>
          <p><strong>Notes:</strong> {profile.verificationNotes || profile.internalNotes || '—'}</p>
          {(profile.approvalHistory || []).map((h: { action: string; newStatus: string; reason?: string; timestamp: string }, i: number) => (
            <div key={i} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
              <span><strong>{h.action}</strong> → {h.newStatus} {h.reason ? `(${h.reason})` : ''}</span>
              <span className="text-slate-500">{formatDateIST(h.timestamp)}</span>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'warehouses' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h3 className="font-extrabold text-sm">Warehouses ({data.warehouses?.length || 0})</h3>
            {can.serviceAreas && <Button size="sm" onClick={() => setWhModal(true)}><Plus className="w-3.5 h-3.5 mr-1" />{t('admin:wholesalerMgmt.actions.addWarehouse')}</Button>}
          </div>
          {(data.warehouses || []).map((w: { _id: string; code: string; name: string; address: string; city: string; pincode: string; serviceablePincodes?: string[]; isActive: boolean }) => (
            <div key={w._id} className="p-3 rounded-xl border border-slate-200 flex justify-between gap-2">
              <div>
                <p className="font-bold">{w.name} <span className="font-mono text-slate-500">({w.code})</span></p>
                <p className="text-slate-600">{w.address}, {w.city} — {w.pincode} • Coverage: {(w.serviceablePincodes || []).join(', ')}</p>
              </div>
              <Badge tone={w.isActive ? 'green' : 'slate'}>{w.isActive ? 'Active' : 'Inactive'}</Badge>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'locations' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex justify-between">
            <p><strong>Primary Delivery Zone:</strong> {profile.primaryZoneCode || 'Unassigned'} • <strong>Radius:</strong> {profile.deliveryRadiusKm || 25} km</p>
            {can.serviceAreas && <Button size="sm" onClick={() => { setPinsInput((profile.serviceablePincodes || [profile.pincode]).join(', ')); setZoneInput(profile.primaryZoneCode || ''); setPinsModal(true); }}>{t('admin:wholesalerMgmt.actions.updateServiceAreas')}</Button>}
          </div>
          <div className="flex flex-wrap gap-2">
            {(profile.serviceablePincodes || []).map((pin: string) => <span key={pin} className="px-3 py-1 rounded-full bg-indigo-50 text-indigo-800 border border-indigo-200 font-mono font-bold">{pin}</span>)}
          </div>
        </Card>
      )}

      {sectionTab === 'products' && (
        <Card className="p-4 space-y-3 text-xs">
          <p className="text-[11px] font-semibold text-blue-800 bg-blue-50 px-3 py-2 rounded-xl border border-blue-100">{t('admin:wholesalerMgmt.banners.masterCatalogueSync')}</p>
          {(data.products || []).map((p: { _id: string; name: string; sku: string; wholesalePricePaise?: number; sellingPricePaise: number; moq: number; isActive: boolean; moderationStatus: string }) => (
            <div key={p._id} className="p-3 rounded-xl border border-slate-200 flex justify-between items-center">
              <div><button onClick={() => navigate(`/admin/records/product/${p._id}?from=${encodeURIComponent(backTab)}`)} className="font-bold text-blue-700 hover:underline">{p.name}</button> <span className="font-mono text-slate-400">{p.sku}</span> • MOQ: {p.moq} • Wholesale: {formatINR(p.wholesalePricePaise || p.sellingPricePaise)}</div>
              <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/product/${p._id}?from=${encodeURIComponent(backTab)}`)}><Eye className="w-3.5 h-3.5 mr-1" /> Inspect</Button>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'inventory' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.inventory || []).map((i: { _id: string; productId?: { name?: string; sku?: string }; availableStock: number; reservedStock: number; damagedStock: number }) => (
            <div key={i._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between items-center">
              <span><strong>{i.productId?.name || 'Product'}</strong> ({i.productId?.sku}) — Available: <strong>{i.availableStock}</strong> | Reserved: {i.reservedStock}</span>
              {can.inventory && <Button size="sm" variant="outline" onClick={() => setStockModal({ inventoryId: i._id, productName: i.productId?.name || 'Product' })}>Adjust Stock</Button>}
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'pricing' && (
        <Card className="p-4 space-y-3 text-xs">
          <p className="font-extrabold">Quantity Slabs ({data.pricing?.slabs?.length || 0}) • Schedules ({data.pricing?.schedules?.length || 0}) • Contracts ({data.pricing?.contracts?.length || 0})</p>
          {(data.pricing?.slabs || []).map((s: { _id: string; minQty: number; maxQty?: number; pricePaise: number }) => (
            <div key={s._id} className="p-2 rounded-lg bg-slate-50 border border-slate-200">Qty {s.minQty}{s.maxQty ? `–${s.maxQty}` : '+'} → <strong>{formatINR(s.pricePaise)}</strong></div>
          ))}
        </Card>
      )}

      {sectionTab === 'relationships' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.relationships || []).map((r: { _id: string; businessName: string; ownerName: string; status: string }) => (
            <div key={r._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between">
              <span><Users className="w-3.5 h-3.5 inline mr-1 text-blue-600" /><strong>{r.businessName}</strong> ({r.ownerName})</span>
              <Badge tone={statusTone(r.status)}>{r.status}</Badge>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'orders' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.orders || []).map((o: { _id: string; orderNumber: string; buyerId?: { fullName?: string }; totalPaise: number; status: string }) => (
            <div key={o._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between items-center">
              <span><ShoppingBag className="w-3.5 h-3.5 inline mr-1 text-blue-600" /><strong className="font-mono">{o.orderNumber}</strong> • {o.buyerId?.fullName || 'Buyer'} • <strong>{formatINR(o.totalPaise)}</strong></span>
              <div className="flex gap-2 items-center"><Badge tone={statusTone(o.status)}>{o.status}</Badge><Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${o._id}?from=${encodeURIComponent(backTab)}`)}>Order Detail</Button></div>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'invoices' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.invoices || []).map((inv: { _id: string; invoiceNumber: string; documentType: string; totalPaise: number; status: string }) => (
            <div key={inv._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between">
              <span><FileText className="w-3.5 h-3.5 inline mr-1 text-indigo-600" /><strong className="font-mono">{inv.invoiceNumber}</strong> ({inv.documentType}) — <strong>{formatINR(inv.totalPaise)}</strong></span>
              <Badge tone={statusTone(inv.status)}>{inv.status}</Badge>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'commission' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.commissionLogs || []).map((c: { _id: string; orderNumber: string; ruleCode: string; ruleVersion: number; platformFeePaise: number; netSettlementPaise: number }) => (
            <div key={c._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between">
              <span><Percent className="w-3.5 h-3.5 inline mr-1 text-indigo-600" /><strong>{c.orderNumber}</strong> ({c.ruleCode} v{c.ruleVersion})</span>
              <span>Fee: <strong className="text-indigo-700">{formatINR(c.platformFeePaise)}</strong> • Net: <strong>{formatINR(c.netSettlementPaise)}</strong></span>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'payouts' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.settlements || []).map((s: { _id: string; settlementRef: string; netPayablePaise: number; utrNumber?: string; status: string }) => (
            <div key={s._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between items-center">
              <span><Wallet className="w-3.5 h-3.5 inline mr-1 text-emerald-600" /><strong className="font-mono">{s.settlementRef}</strong> • <strong>{formatINR(s.netPayablePaise)}</strong> {s.utrNumber ? `• UTR ${s.utrNumber}` : ''}</span>
              <div className="flex gap-2 items-center">
                <Badge tone={statusTone(s.status)}>{s.status}</Badge>
                {can.payouts && (s.status === 'pending' || s.status === 'processing') && <Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'mark_settled' })}>Settle</Button>}
              </div>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'credit' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 font-semibold text-amber-900">{t('admin:wholesalerMgmt.banners.creditIsolation')}</div>
          {(data.credit?.accounts || []).map((a: { _id: string; buyerId?: { fullName?: string }; creditLimitPaise: number; outstandingPaise: number; status: string }) => (
            <div key={a._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between">
              <span><CreditCard className="w-3.5 h-3.5 inline mr-1 text-amber-600" /><strong>{a.buyerId?.fullName || 'Buyer'}</strong> — Limit {formatINR(a.creditLimitPaise)}</span>
              <span>Due: <strong className="text-rose-700">{formatINR(a.outstandingPaise)}</strong></span>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'agreements' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h3 className="font-extrabold text-sm flex items-center gap-1.5"><FileSignature className="w-4 h-4 text-blue-600" />{t('admin:wholesalerMgmt.tabs.agreements')}</h3>
            {can.agreements && <Button size="sm" onClick={() => setAgreeModal(true)}>{t('admin:wholesalerMgmt.actions.assignAgreement')}</Button>}
          </div>
          {(data.agreements || []).map((a: { _id: string; agreementType: string; templateVersion: number; status: string; signedAt?: string; templateId?: { title?: string } }) => (
            <div key={a._id} className="p-2.5 rounded-xl border border-slate-200 flex justify-between">
              <span><strong>{a.templateId?.title || a.agreementType}</strong> v{a.templateVersion} • {a.signedAt ? `Signed: ${formatDateIST(a.signedAt)}` : 'Pending'}</span>
              <Badge tone={statusTone(a.status)}>{a.status}</Badge>
            </div>
          ))}
        </Card>
      )}

      {sectionTab === 'reports' && (
        <Card className="p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50"><p className="text-slate-500">Inventory Units</p><p className="text-lg font-black">{data.summary?.totalInventoryUnits || 0}</p></div>
          <div className="p-3 rounded-xl bg-slate-50"><p className="text-slate-500">Wholesale Sales</p><p className="text-lg font-black text-blue-700">{formatINR(data.summary?.totalSalesPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-slate-50"><p className="text-slate-500">Commission</p><p className="text-lg font-black text-indigo-700">{formatINR(data.summary?.commissionPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-slate-50"><p className="text-slate-500">Credit Outstanding</p><p className="text-lg font-black text-amber-700">{formatINR(data.summary?.creditOutstandingPaise || 0)}</p></div>
        </Card>
      )}

      {sectionTab === 'audit' && (
        <Card className="p-4 space-y-2 text-xs">
          {(data.auditLogs || []).map((l: { _id: string; action: string; actorRole?: string; createdAt: string }) => (
            <div key={l._id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
              <span className="font-mono font-bold">{l.action} ({l.actorRole || 'system'})</span>
              <span className="text-slate-500">{formatDateIST(l.createdAt)}</span>
            </div>
          ))}
        </Card>
      )}

      {/* MODALS */}
      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.approveTitle')}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={approveDecision} onChange={(e) => setApproveDecision(e.target.value as 'approved' | 'rejected' | 'under_review' | 'additional_docs_required')}>
              <option value="approved">{t('admin:wholesalerMgmt.actions.approve')}</option>
              <option value="under_review">{t('admin:wholesalerMgmt.statuses.under_review')}</option>
              <option value="additional_docs_required">{t('admin:wholesalerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:wholesalerMgmt.actions.reject')}</option>
            </select>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={approveReason} onChange={(e) => setApproveReason(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.notesLabel')} value={approveNotes} onChange={(e) => setApproveNotes(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setApproveModal(false)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitApprove}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.statusTitle')}: {statusModal}</h3>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={3} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStatus}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {docModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{docModal.name}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold" value={docStatus} onChange={(e) => setDocStatus(e.target.value as 'verified' | 'rejected' | 'additional_info_required')}>
              <option value="verified">{t('admin:wholesalerMgmt.actions.verifyDoc')}</option>
              <option value="additional_info_required">{t('admin:wholesalerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:wholesalerMgmt.actions.rejectDoc')}</option>
            </select>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={docReason} onChange={(e) => setDocReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDocModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitDocReview}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {whModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-2.5">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.warehouseTitle')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2 text-xs" placeholder="Warehouse Code (e.g. WH-BPL-2)" value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} />
            <input className="w-full rounded-xl border border-slate-200 p-2 text-xs" placeholder="Warehouse Name" value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} />
            <input className="w-full rounded-xl border border-slate-200 p-2 text-xs" placeholder="Address" value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} />
            <div className="grid grid-cols-2 gap-2">
              <input className="rounded-xl border border-slate-200 p-2 text-xs" placeholder="PIN Code" value={whForm.pincode} onChange={(e) => setWhForm({ ...whForm, pincode: e.target.value })} />
              <input className="rounded-xl border border-slate-200 p-2 text-xs" placeholder="Serviceable PINs" value={whForm.serviceablePincodes} onChange={(e) => setWhForm({ ...whForm, serviceablePincodes: e.target.value })} />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setWhModal(false)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !whForm.code || !whForm.name} onClick={submitWarehouse}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {pinsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.modals.serviceAreasTitle')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={pinsInput} onChange={(e) => setPinsInput(e.target.value)} placeholder="462001, 462011" />
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={zoneInput} onChange={(e) => setZoneInput(e.target.value)} placeholder="Zone Code (optional)" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPinsModal(false)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitPins}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {stockModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{stockModal.productName}</h3>
            <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} value={stockReason} onChange={(e) => setStockReason(e.target.value)} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStockModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStockAdjust}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{payoutModal.ref} — {payoutModal.action}</h3>
            {payoutModal.action === 'mark_settled' ? (
              <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" placeholder={t('admin:wholesalerMgmt.modals.utrLabel')} value={payoutUtr} onChange={(e) => setPayoutUtr(e.target.value)} />
            ) : (
              <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:wholesalerMgmt.modals.reasonLabel')} value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} />
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPayoutModal(null)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitPayoutAction}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {agreeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold">{t('admin:wholesalerMgmt.actions.assignAgreement')}</h3>
            <select className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={selectedTemplateId} onChange={(e) => setSelectedTemplateId(e.target.value)}>
              <option value="">Select agreement template...</option>
              {(agreeQ.data?.templates || []).map((tpl: { _id: string; code: string; title: string; version: number }) => (
                <option key={tpl._id} value={tpl._id}>{tpl.title} ({tpl.code} v{tpl.version})</option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setAgreeModal(false)}>{t('admin:wholesalerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !selectedTemplateId} onClick={submitAssignAgreement}>{t('admin:wholesalerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
