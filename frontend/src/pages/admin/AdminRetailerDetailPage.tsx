import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  CreditCard,
  Edit3,
  Eye,
  FileCheck2,
  FileSignature,
  Landmark,
  MapPin,
  MessageSquareWarning,
  Package,
  Percent,
  RefreshCcw,
  ShieldAlert,
  ShoppingBag,
  Store,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

type DetailTab =
  | 'overview'
  | 'documents'
  | 'locations'
  | 'products'
  | 'inventory'
  | 'orders'
  | 'commission'
  | 'payouts'
  | 'credit'
  | 'agreements'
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
    case 'reversed':
    case 'in_progress':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminRetailerDetailPage({
  retailerId,
  backTab = 'ret-all',
  onBack,
  onNotify,
}: {
  retailerId: string;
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

  const [editModal, setEditModal] = useState(false);
  const [editForm, setEditForm] = useState({ name: '', businessName: '', description: '', creditEnabled: true, internalNotes: '' });

  const [pinsModal, setPinsModal] = useState(false);
  const [pinsInput, setPinsInput] = useState('');
  const [zoneInput, setZoneInput] = useState('');

  const [docModal, setDocModal] = useState<{ docId: string; name: string } | null>(null);
  const [docStatus, setDocStatus] = useState<'verified' | 'rejected' | 'additional_info_required'>('verified');
  const [docReason, setDocReason] = useState('');

  const [stockModal, setStockModal] = useState<{ inventoryId: string; productName: string } | null>(null);
  const [stockDelta, setStockDelta] = useState('0');
  const [stockReason, setStockReason] = useState('');

  const [payoutModal, setPayoutModal] = useState<{ settlementId: string; ref: string; action: 'hold' | 'release_hold' | 'retry' | 'mark_settled' } | null>(null);
  const [payoutReason, setPayoutReason] = useState('');
  const [payoutUtr, setPayoutUtr] = useState('');

  const [agreeModal, setAgreeModal] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState('');

  const [bankVerifyModal, setBankVerifyModal] = useState(false);
  const [bankDecision, setBankDecision] = useState<'verified' | 'rejected' | 'update_requested'>('verified');
  const [bankNotes, setBankNotes] = useState('');

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'retailers.view_sensitive' && perms.has('shops.manage'));
    return {
      edit: isSuper || perms.has('shops.manage'),
      approve: has('retailers.approve'),
      status: has('retailers.manage_status'),
      docs: has('retailers.verify_documents'),
      products: has('retailers.manage_products'),
      serviceAreas: has('retailers.manage_service_areas'),
      payouts: isSuper || perms.has('settlements.manage'),
      agreements: has('retailers.manage_agreements'),
    };
  }, [user]);

  const detailQ = useQuery({
    queryKey: ['admin-retailer-detail', retailerId],
    queryFn: async () => (await api.get(`/admin/retailers/${retailerId}`)).data.data,
    refetchOnWindowFocus: false,
  });

  const agreeQ = useQuery({
    queryKey: ['admin-retailer-agreements-templates'],
    queryFn: async () => (await api.get('/admin/retailers/agreements')).data.data,
    enabled: agreeModal,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
  });

  const data = detailQ.data;
  const profile = data?.profile;

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-retailer-detail', retailerId] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-retailer-analytics'] });
  };

  const handleBack = () => {
    if (onBack) return onBack();
    navigate(`/admin?tab=${encodeURIComponent(backTab)}`);
  };

  const submitApprove = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${profile._id}/approve`, {
        decision: approveDecision,
        reason: approveReason.trim() || undefined,
        internalNotes: approveNotes.trim() || undefined,
      });
      onNotify(isHindi ? `रिटेलर आवेदन ${approveDecision} किया गया` : `Retailer onboarding ${approveDecision}`);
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
      await api.put(`/admin/retailers/${profile._id}/status`, {
        accountStatus: statusModal,
        reason: statusReason.trim() || undefined,
      });
      onNotify(isHindi ? `दुकान स्थिति ${statusModal} में अपडेट हुई` : `Retailer status updated to ${statusModal}`);
      setStatusModal(null);
      setStatusReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitBankVerification = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${profile._id}/bank-verification`, {
        decision: bankDecision,
        notes: bankNotes.trim() || undefined,
      });
      onNotify(isHindi ? `बैंक सत्यापन स्थिति ${bankDecision} अपडेट की गई` : `Bank verification marked ${bankDecision}`);
      setBankVerifyModal(false);
      setBankNotes('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitEdit = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.patch(`/admin/retailers/${profile._id}`, editForm);
      onNotify(isHindi ? 'रिटेलर विवरण सहेजा गया' : 'Retailer details updated');
      setEditModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitPins = async () => {
    if (!profile) return;
    const pins = pinsInput
      .split(/[\s,]+/)
      .map((p) => p.trim())
      .filter((p) => /^\d{6}$/.test(p));
    if (!pins.length) {
      onNotify(isHindi ? 'कम से कम एक 6-अंकीय पिनकोड दर्ज करें' : 'Enter at least one valid 6-digit PIN code');
      return;
    }
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${profile._id}/service-areas`, {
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

  const submitDocReview = async () => {
    if (!profile || !docModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/retailers/${profile._id}/documents/${docModal.docId}`, {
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

  const submitStockAdjust = async () => {
    if (!stockModal) return;
    const delta = Number(stockDelta);
    if (!Number.isInteger(delta) || delta === 0) {
      onNotify(isHindi ? 'गैर-शून्य पूर्णांक दर्ज करें' : 'Enter a non-zero integer delta');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/admin/retailers/inventory/${stockModal.inventoryId}/adjust`, {
        deltaQty: delta,
        reason: stockReason.trim(),
      });
      onNotify(isHindi ? 'इन्वेंटरी लेज़र अपडेट हुआ' : 'Inventory adjusted with ledger record');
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
      await api.put(`/admin/retailers/payouts/${payoutModal.settlementId}/action`, {
        action: payoutModal.action,
        reason: payoutReason.trim() || undefined,
        utrNumber: payoutUtr.trim() || undefined,
      });
      onNotify(isHindi ? 'पेआउट कार्रवाई पूर्ण हुई' : `Payout ${payoutModal.action} completed`);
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
      await api.post('/admin/retailers/agreements/assign', {
        templateId: selectedTemplateId,
        shopId: profile._id,
      });
      onNotify(isHindi ? 'अनुबंध रिटेलर को सौंपा गया' : 'Agreement assigned to retailer');
      setAgreeModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return <Card className="p-8 text-center text-sm font-semibold text-slate-500">{t('admin:retailerMgmt.loading')}</Card>;
  }

  if (detailQ.isError || !profile) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm font-bold text-rose-700">{getApiError(detailQ.error) || 'Retailer record not found'}</p>
        <Button variant="outline" onClick={handleBack}>
          <ArrowLeft className="w-4 h-4 mr-1.5" />
          {t('admin:retailerMgmt.actions.backToList')}
        </Button>
      </Card>
    );
  }

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'overview', label: t('admin:retailerMgmt.sections.overview') },
    { id: 'documents', label: t('admin:retailerMgmt.sections.documents'), count: profile.documents?.length || 0 },
    { id: 'locations', label: t('admin:retailerMgmt.sections.locations'), count: profile.serviceablePincodes?.length || 0 },
    { id: 'products', label: t('admin:retailerMgmt.sections.products'), count: data.products?.length || 0 },
    { id: 'inventory', label: t('admin:retailerMgmt.sections.inventory'), count: data.inventory?.length || 0 },
    { id: 'orders', label: t('admin:retailerMgmt.sections.orders'), count: data.orders?.length || 0 },
    { id: 'commission', label: t('admin:retailerMgmt.sections.commission'), count: data.commissionLogs?.length || 0 },
    { id: 'payouts', label: t('admin:retailerMgmt.sections.payouts'), count: data.settlements?.length || 0 },
    { id: 'credit', label: t('admin:retailerMgmt.sections.credit'), count: data.credit?.retailerKhata?.length || 0 },
    { id: 'agreements', label: t('admin:retailerMgmt.sections.agreements'), count: data.agreements?.length || 0 },
    { id: 'audit', label: t('admin:retailerMgmt.sections.complaints'), count: (data.complaints?.length || 0) + (data.auditLogs?.length || 0) },
  ];

  return (
    <div className="space-y-4">
      <Card className="p-5 bg-gradient-to-r from-blue-50/90 via-white to-emerald-50/40 border-blue-100">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-emerald-600 text-white flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
              {profile.shopPhotoUrl ? (
                <img src={profile.shopPhotoUrl} alt={profile.name} className="w-full h-full object-cover" />
              ) : (
                <Store className="w-7 h-7" />
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <button onClick={handleBack} className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline mr-1">
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('admin:retailerMgmt.actions.backToList')}
                </button>
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">{profile.retailerCode}</span>
                <Badge tone={statusTone(profile.approvalStatus)}>
                  {t(`admin:retailerMgmt.statuses.${profile.approvalStatus}`, { defaultValue: profile.approvalStatus })}
                </Badge>
                <Badge tone={statusTone(profile.accountStatus || 'active')}>
                  {t(`admin:retailerMgmt.statuses.${profile.accountStatus || 'active'}`, { defaultValue: profile.accountStatus || 'active' })}
                </Badge>
              </div>
              <h2 className="text-xl font-black text-slate-900 mt-1">{profile.name}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {profile.businessName} • Owner: {profile.owner?.fullName || '—'} ({profile.mobile}) • {profile.city} ({profile.pincode})
              </p>
              {profile.masked && <p className="text-[11px] font-semibold text-amber-700 mt-1">{t('admin:retailerMgmt.maskedHint')}</p>}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCcw className="w-3.5 h-3.5 mr-1" />
              {t('admin:retailerMgmt.actions.refresh')}
            </Button>
            {can.edit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditForm({
                    name: profile.name || '',
                    businessName: profile.businessName || '',
                    description: profile.description || '',
                    creditEnabled: Boolean(profile.creditEnabled),
                    internalNotes: profile.internalNotes || '',
                  });
                  setEditModal(true);
                }}
              >
                <Edit3 className="w-3.5 h-3.5 mr-1" />
                {t('admin:retailerMgmt.actions.edit')}
              </Button>
            )}
            {can.approve && (
              <Button size="sm" onClick={() => setApproveModal(true)}>
                <UserCheck className="w-3.5 h-3.5 mr-1" />
                {t('admin:retailerMgmt.actions.reviewOnboarding')}
              </Button>
            )}
            {can.serviceAreas && (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setPinsInput((profile.serviceablePincodes || [profile.pincode]).join(', '));
                    setZoneInput(profile.primaryZoneCode || '');
                    setPinsModal(true);
                  }}
                >
                  <MapPin className="w-3.5 h-3.5 mr-1" />
                  {t('admin:retailerMgmt.actions.updateServiceAreas')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api.patch(`/admin/retailers/${profile._id}/discovery`, {
                        discoveryVisible: profile.discoveryVisible === false,
                      });
                      onNotify(
                        profile.discoveryVisible === false
                          ? 'Store enabled in customer discovery'
                          : 'Store hidden from customer discovery'
                      );
                      refreshAll();
                    } catch (e) {
                      onNotify(getApiError(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {profile.discoveryVisible === false
                    ? isHindi ? 'डिस्कवरी दिखाएँ' : 'Show in Discovery'
                    : isHindi ? 'डिस्कवरी छिपाएँ' : 'Hide Discovery'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api.patch(`/admin/retailers/${profile._id}/discovery`, {
                        acceptingOrders: profile.acceptingOrders === false,
                      });
                      onNotify(
                        profile.acceptingOrders === false
                          ? 'Store enabled for accepting orders'
                          : 'Store paused from accepting new orders'
                      );
                      refreshAll();
                    } catch (e) {
                      onNotify(getApiError(e));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {profile.acceptingOrders === false
                    ? isHindi ? 'ऑर्डर चालू करें' : 'Allow Orders'
                    : isHindi ? 'ऑर्डर रोकें' : 'Pause Orders'}
                </Button>
              </>
            )}
            {can.status && profile.accountStatus !== 'blocked' && (
              <Button size="sm" variant="danger" onClick={() => setStatusModal('blocked')}>
                <Ban className="w-3.5 h-3.5 mr-1" />
                {t('admin:retailerMgmt.actions.block')}
              </Button>
            )}
            {can.status && profile.accountStatus !== 'suspended' && (
              <Button size="sm" variant="outline" onClick={() => setStatusModal('suspended')}>
                <ShieldAlert className="w-3.5 h-3.5 mr-1" />
                {t('admin:retailerMgmt.actions.suspend')}
              </Button>
            )}
            {can.status && (profile.accountStatus !== 'active' || profile.approvalStatus === 'suspended') && profile.approvalStatus !== 'rejected' && (
              <Button size="sm" variant="primary" onClick={() => setStatusModal('active')}>
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                {profile.accountStatus === 'blocked' || profile.accountStatus === 'suspended'
                  ? t('admin:retailerMgmt.actions.unblock')
                  : t('admin:retailerMgmt.actions.activate')}
              </Button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-4">
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.products')}</p><p className="text-lg font-black">{data.summary?.totalProducts || 0}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.orders')}</p><p className="text-lg font-black">{data.summary?.totalOrders || 0}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.sales')}</p><p className="text-lg font-black text-blue-700">{formatINR(data.summary?.totalSalesPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.commission')}</p><p className="text-lg font-black text-indigo-700">{formatINR(data.summary?.commissionPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.pendingPayout')}</p><p className="text-lg font-black text-emerald-700">{formatINR(data.summary?.pendingPayoutPaise || 0)}</p></div>
          <div className="p-3 rounded-xl bg-white border border-slate-200"><p className="text-[11px] text-slate-500">{t('admin:retailerMgmt.columns.creditDue')}</p><p className="text-lg font-black text-amber-700">{formatINR(data.summary?.khataOutstandingPaise || 0)}</p></div>
        </div>
      </Card>

      {/* Navigation Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-2xl border border-slate-200">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setSectionTab(tb.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              sectionTab === tb.id ? 'bg-blue-600 text-white shadow-sm' : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tb.label}
            {tb.count !== undefined ? ` (${tb.count})` : ''}
          </button>
        ))}
      </div>

      {/* SECTION 1 & 2: Business, Owner & Shop Overview */}
      {sectionTab === 'overview' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2.5 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">{t('admin:retailerMgmt.sections.overview')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-slate-500">Shop Name:</span> <strong>{profile.name}</strong></div>
              <div><span className="text-slate-500">Business Name:</span> <strong>{profile.businessName}</strong></div>
              <div><span className="text-slate-500">Shop Type:</span> <strong>{profile.shopType || 'Kirana Store'}</strong></div>
              <div><span className="text-slate-500">Business Type:</span> <strong>{profile.businessType || 'Proprietorship'}</strong></div>
              <div><span className="text-slate-500">GSTIN:</span> <strong className="font-mono">{profile.gstin || 'Optional / Not Provided'}</strong></div>
              <div><span className="text-slate-500">PAN:</span> <strong className="font-mono">{profile.panNumber || '—'}</strong></div>
              <div><span className="text-slate-500">Hours:</span> <strong>{profile.operatingHours?.open || '07:00'} - {profile.operatingHours?.close || '22:00'}</strong></div>
              <div><span className="text-slate-500">Delivery Charge / Min:</span> <strong>{formatINR(profile.deliveryFeePaise)} / {formatINR(profile.minOrderPaise)}</strong></div>
              <div className="col-span-2"><span className="text-slate-500">Address:</span> <strong>{profile.address}, {profile.areaName ? `${profile.areaName}, ` : ''}{profile.city}, {profile.state} ({profile.pincode})</strong></div>
            </div>
            {(profile.blockedReason || profile.rejectionReason) && (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800">
                {profile.blockedReason && <p><strong>Block / Suspend Reason:</strong> {profile.blockedReason}</p>}
                {profile.rejectionReason && <p><strong>Rejection Reason:</strong> {profile.rejectionReason}</p>}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-2.5 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">{t('admin:retailerMgmt.sections.owner')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div><span className="text-slate-500">Owner Full Name:</span> <strong>{profile.owner?.fullName || '—'}</strong></div>
              <div><span className="text-slate-500">Mobile:</span> <strong className="font-mono">{profile.owner?.mobile || profile.mobile}</strong></div>
              <div><span className="text-slate-500">Email:</span> <strong>{profile.ownerEmail || profile.owner?.email || '—'}</strong></div>
              <div><span className="text-slate-500">Owner User Status:</span> <strong>{profile.owner?.status || 'active'}</strong></div>
              <div className="col-span-2"><span className="text-slate-500">Residential Address:</span> <strong>{profile.ownerResidentialAddress || '—'}</strong></div>
              <div><span className="text-slate-500">Assigned Reviewer:</span> <strong>{profile.assignedReviewerName || 'Unassigned'}</strong></div>
              <div><span className="text-slate-500">Account Holder:</span> <strong>{profile.bankDetails?.accountHolderName || '—'}</strong></div>
              <div>
                <span className="text-slate-500">Bank:</span>{' '}
                <strong>{profile.bankDetails?.bankName || '—'} {profile.bankDetails?.bankCode ? `(${profile.bankDetails.bankCode})` : ''}</strong>
              </div>
              <div><span className="text-slate-500">Masked Bank A/C:</span> <strong className="font-mono">{profile.bankDetails?.accountNumberMasked || '****'}</strong></div>
              <div>
                <span className="text-slate-500">IFSC:</span> <strong className="font-mono">{profile.bankDetails?.ifscCode || '—'}</strong>{' '}
                <Badge tone={profile.bankDetails?.ifscLookupStatus === 'verified' ? 'green' : 'amber'}>
                  IFSC {profile.bankDetails?.ifscLookupStatus || 'not_checked'}
                </Badge>
              </div>
              <div><span className="text-slate-500">Branch:</span> <strong>{profile.bankDetails?.branchName || '—'}</strong></div>
              <div>
                <span className="text-slate-500">City / State:</span>{' '}
                <strong>{[profile.bankDetails?.bankCity, profile.bankDetails?.bankState].filter(Boolean).join(', ') || '—'}</strong>
              </div>
              {profile.bankDetails?.micrCode && (
                <div><span className="text-slate-500">MICR:</span> <strong className="font-mono">{profile.bankDetails.micrCode}</strong></div>
              )}
              {profile.bankDetails?.branchAddress && (
                <div className="col-span-2"><span className="text-slate-500">Branch Address:</span> <strong>{profile.bankDetails.branchAddress}</strong></div>
              )}
              <div className="col-span-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                <div className="flex items-center gap-2">
                  <span className="text-slate-500">Ownership Verification:</span>
                  <Badge
                    tone={
                      profile.bankDetails?.verificationStatus === 'verified'
                        ? 'green'
                        : profile.bankDetails?.verificationStatus === 'rejected'
                        ? 'red'
                        : 'amber'
                    }
                  >
                    {profile.bankDetails?.verificationStatus || 'pending_verification'}
                  </Badge>
                </div>
                {can.approve && profile.bankDetails?.accountNumberMasked && (
                  <Button size="sm" variant="outline" onClick={() => setBankVerifyModal(true)}>
                    Review Bank Ownership
                  </Button>
                )}
              </div>
              {Array.isArray(profile.bankDetailsHistory) && profile.bankDetailsHistory.length > 0 && (
                <div className="col-span-2 pt-2 space-y-1">
                  <div className="text-[11px] font-bold text-slate-600">Bank Change & Review History</div>
                  {profile.bankDetailsHistory.slice(-4).reverse().map((bh: { action?: string; bankName?: string; ifscCode?: string; verificationStatus?: string; timestamp?: string }, idx: number) => (
                    <div key={idx} className="p-2 rounded-lg bg-slate-50 border border-slate-100 flex justify-between text-[11px]">
                      <span>{bh.action} • {bh.bankName} ({bh.ifscCode}) → {bh.verificationStatus}</span>
                      <span className="text-slate-400">{bh.timestamp ? formatDateIST(bh.timestamp) : ''}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">{t('admin:retailerMgmt.banners.orderPreserved')}</p>
          </Card>
        </div>
      )}

      {/* SECTION 3: Documents & Verification */}
      {sectionTab === 'documents' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <FileCheck2 className="w-4 h-4 text-blue-600" />
            {t('admin:retailerMgmt.sections.documents')}
          </h3>
          {!(profile.documents?.length) ? (
            <p className="text-xs text-slate-500">{t('admin:retailerMgmt.emptyTitle')}</p>
          ) : (
            <div className="grid md:grid-cols-2 gap-3 text-xs">
              {profile.documents.map((d: {
                _id?: string;
                docId?: string;
                docType: string;
                name: string;
                status: string;
                version?: number;
                signedUrl?: string;
                rejectionReason?: string;
                uploadedAt: string;
              }, idx: number) => (
                <div key={d.docId || d._id || idx} className="p-3.5 rounded-xl border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="uppercase font-extrabold text-slate-800">{d.docType}</span>
                      <span className="ml-2 text-slate-500">v{d.version || 1}</span>
                    </div>
                    <Badge tone={statusTone(d.status)}>{d.status}</Badge>
                  </div>
                  <p className="font-semibold text-slate-700">{d.name} • {formatDateIST(d.uploadedAt)}</p>
                  {d.rejectionReason && <p className="text-rose-700 font-semibold">Reason: {d.rejectionReason}</p>}
                  <div className="flex flex-wrap gap-2">
                    {d.signedUrl && (
                      <a
                        href={d.signedUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-blue-700 font-bold hover:bg-blue-50"
                      >
                        {t('admin:retailerMgmt.actions.previewDoc')}
                      </a>
                    )}
                    {can.docs && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setDocModal({ docId: d.docId || d._id || d.docType, name: d.name });
                          setDocStatus('verified');
                          setDocReason('');
                        }}
                      >
                        <ClipboardCheck className="w-3.5 h-3.5 mr-1" />
                        Review
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* SECTION 4: Serviceable Locations */}
      {sectionTab === 'locations' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <MapPin className="w-4 h-4 text-blue-600" />
              {t('admin:retailerMgmt.sections.locations')}
            </h3>
            {can.serviceAreas && (
              <Button
                size="sm"
                onClick={() => {
                  setPinsInput((profile.serviceablePincodes || [profile.pincode]).join(', '));
                  setZoneInput(profile.primaryZoneCode || '');
                  setPinsModal(true);
                }}
              >
                {t('admin:retailerMgmt.actions.updateServiceAreas')}
              </Button>
            )}
          </div>
          <p><strong>Primary Zone Code:</strong> {profile.primaryZoneCode || 'Unassigned'}</p>
          <div className="flex flex-wrap gap-2">
            {(profile.serviceablePincodes || []).map((pin: string) => (
              <span key={pin} className="px-3 py-1 rounded-full bg-blue-50 text-blue-800 border border-blue-200 font-mono font-bold">
                {pin}
              </span>
            ))}
          </div>
        </Card>
      )}

      {/* SECTION 5: Products */}
      {sectionTab === 'products' && (
        <Card className="p-4 space-y-3">
          <p className="text-[11px] font-semibold text-blue-800 bg-blue-50 px-3 py-2 rounded-xl border border-blue-100">
            {t('admin:retailerMgmt.banners.masterCatalogueSync')}
          </p>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">SKU</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Retail / MRP</th>
                  <th className="py-2 pr-3">Stock</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(data.products || []).map((p: {
                  _id: string;
                  sku: string;
                  name: string;
                  brand: string;
                  sellingPricePaise: number;
                  mrpPaise: number;
                  moderationStatus: string;
                  isActive: boolean;
                  inventory?: { availableStock?: number };
                }) => (
                  <tr key={p._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold">{p.sku}</td>
                    <td className="py-2 pr-3 font-bold text-blue-700">
                      <button onClick={() => navigate(`/admin/records/product/${p._id}?from=${encodeURIComponent(backTab)}`)} className="hover:underline text-left">
                        {p.name}
                      </button>
                      <p className="text-[10px] text-slate-500">{p.brand}</p>
                    </td>
                    <td className="py-2 pr-3 font-bold">{formatINR(p.sellingPricePaise)} / <span className="line-through text-slate-400">{formatINR(p.mrpPaise)}</span></td>
                    <td className="py-2 pr-3 font-bold">{p.inventory?.availableStock ?? 0}</td>
                    <td className="py-2 pr-3"><Badge tone={statusTone(p.isActive ? p.moderationStatus : 'suspended')}>{p.isActive ? p.moderationStatus : 'suspended'}</Badge></td>
                    <td className="py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/product/${p._id}?from=${encodeURIComponent(backTab)}`)}>
                        <Eye className="w-3.5 h-3.5 mr-1" /> Inspect
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION 6: Inventory */}
      {sectionTab === 'inventory' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Available</th>
                  <th className="py-2 pr-3">Reserved</th>
                  <th className="py-2 pr-3">Damaged</th>
                  <th className="py-2 pr-3">Low Threshold</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(data.inventory || []).map((i: {
                  _id: string;
                  productId?: { _id?: string; name?: string; sku?: string };
                  availableStock: number;
                  reservedStock: number;
                  damagedStock: number;
                  lowStockThreshold: number;
                }) => (
                  <tr key={i._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-bold">{i.productId?.name || 'Product'} <span className="font-mono text-[10px] text-slate-400">{i.productId?.sku}</span></td>
                    <td className="py-2 pr-3 font-black">{i.availableStock}</td>
                    <td className="py-2 pr-3">{i.reservedStock}</td>
                    <td className="py-2 pr-3 text-rose-700">{i.damagedStock}</td>
                    <td className="py-2 pr-3">{i.lowStockThreshold}</td>
                    <td className="py-2 text-right">
                      {can.products && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => {
                            setStockModal({ inventoryId: i._id, productName: i.productId?.name || 'Product' });
                            setStockDelta('0');
                            setStockReason('');
                          }}
                        >
                          {t('admin:retailerMgmt.actions.adjustStock')}
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION 7: Customer Orders */}
      {sectionTab === 'orders' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Order #</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Commission</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">View</th>
                </tr>
              </thead>
              <tbody>
                {(data.orders || []).map((o: {
                  _id: string;
                  orderNumber: string;
                  buyerId?: { _id?: string; fullName?: string };
                  totalPaise: number;
                  platformFeePaise: number;
                  status: string;
                }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold text-blue-700">{o.orderNumber}</td>
                    <td className="py-2 pr-3 font-semibold">{o.buyerId?.fullName || 'Customer'}</td>
                    <td className="py-2 pr-3 font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="py-2 pr-3 text-indigo-700">{formatINR(o.platformFeePaise)}</td>
                    <td className="py-2 pr-3"><Badge tone={statusTone(o.status)}>{o.status}</Badge></td>
                    <td className="py-2 text-right">
                      <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${o._id}?from=${encodeURIComponent(backTab)}`)}>
                        <ShoppingBag className="w-3.5 h-3.5 mr-1" /> Order
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION 8: Commission */}
      {sectionTab === 'commission' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Order #</th>
                  <th className="py-2 pr-3">Rule</th>
                  <th className="py-2 pr-3">Gross Order</th>
                  <th className="py-2 pr-3">Platform Fee</th>
                  <th className="py-2">Net Seller Payable</th>
                </tr>
              </thead>
              <tbody>
                {(data.commissionLogs || []).map((c: { _id: string; orderNumber: string; ruleCode: string; ruleVersion: number; grossOrderPaise: number; platformFeePaise: number; netSettlementPaise: number }) => (
                  <tr key={c._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold"><Percent className="w-3 h-3 inline mr-1 text-indigo-600" />{c.orderNumber}</td>
                    <td className="py-2 pr-3 font-mono">{c.ruleCode} v{c.ruleVersion}</td>
                    <td className="py-2 pr-3">{formatINR(c.grossOrderPaise)}</td>
                    <td className="py-2 pr-3 font-bold text-indigo-700">{formatINR(c.platformFeePaise)}</td>
                    <td className="py-2 font-bold text-emerald-700">{formatINR(c.netSettlementPaise)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION 9: Payouts */}
      {sectionTab === 'payouts' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">Settlement Ref</th>
                  <th className="py-2 pr-3">Gross</th>
                  <th className="py-2 pr-3">Commission</th>
                  <th className="py-2 pr-3">Net Payable</th>
                  <th className="py-2 pr-3">UTR</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(data.settlements || []).map((s: { _id: string; settlementRef: string; grossPaise: number; platformFeePaise: number; netPayablePaise: number; utrNumber?: string; status: string }) => (
                  <tr key={s._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold"><Wallet className="w-3 h-3 inline mr-1 text-emerald-600" />{s.settlementRef}</td>
                    <td className="py-2 pr-3">{formatINR(s.grossPaise)}</td>
                    <td className="py-2 pr-3">{formatINR(s.platformFeePaise)}</td>
                    <td className="py-2 pr-3 font-black text-emerald-700">{formatINR(s.netPayablePaise)}</td>
                    <td className="py-2 pr-3 font-mono">{s.utrNumber || '—'}</td>
                    <td className="py-2 pr-3"><Badge tone={statusTone(s.status)}>{s.status}</Badge></td>
                    <td className="py-2 text-right space-x-1">
                      {can.payouts && (s.status === 'pending' || s.status === 'processing') && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'hold' })}>Hold</Button>
                          <Button size="sm" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'mark_settled' })}>Settle</Button>
                        </>
                      )}
                      {can.payouts && s.status === 'on_hold' && (
                        <Button size="sm" variant="outline" onClick={() => setPayoutModal({ settlementId: s._id, ref: s.settlementRef, action: 'release_hold' })}>Release</Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION 10: Credit (Separated) */}
      {sectionTab === 'credit' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            {t('admin:retailerMgmt.banners.creditIsolation')}
          </div>
          <Card className="p-4 space-y-2 text-xs">
            <h4 className="font-extrabold text-sm text-slate-900 flex items-center gap-2"><CreditCard className="w-4 h-4 text-amber-600" /> Digital Khata Accounts (Customer Dues)</h4>
            {(data.credit?.retailerKhata || []).map((k: { _id: string; customerId?: { fullName?: string }; creditLimitPaise: number; outstandingPaise: number; status: string }) => (
              <div key={k._id} className="p-2.5 rounded-lg border border-slate-200 flex justify-between">
                <span><strong>{k.customerId?.fullName || 'Customer'}</strong> — Limit {formatINR(k.creditLimitPaise)}</span>
                <span>Outstanding: <strong className="text-rose-700">{formatINR(k.outstandingPaise)}</strong></span>
              </div>
            ))}
          </Card>
          <Card className="p-4 space-y-2 text-xs border-indigo-200 bg-indigo-50/20">
            <h4 className="font-extrabold text-sm text-indigo-950 flex items-center gap-2"><Landmark className="w-4 h-4 text-indigo-600" /> Supplier & Regulated Lender Credit (Isolated Read-Only)</h4>
            <p>Supplier Credit Accounts: <strong>{data.credit?.supplierCredits?.length || 0}</strong></p>
            <p>Regulated Lender Applications: <strong>{data.credit?.lenderCredits?.length || 0}</strong></p>
          </Card>
        </div>
      )}

      {/* SECTION 11: Agreements */}
      {sectionTab === 'agreements' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <FileSignature className="w-4 h-4 text-blue-600" />
              {t('admin:retailerMgmt.sections.agreements')}
            </h3>
            {can.agreements && (
              <Button size="sm" onClick={() => setAgreeModal(true)}>
                {t('admin:retailerMgmt.actions.assignAgreement')}
              </Button>
            )}
          </div>
          {(data.agreements || []).map((a: { _id: string; agreementType: string; templateVersion: number; status: string; signedAt?: string; acceptedIp?: string; templateId?: { title?: string; code?: string } }) => (
            <div key={a._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap justify-between gap-2">
              <div>
                <p className="font-extrabold text-slate-900">{a.templateId?.title || a.agreementType} (v{a.templateVersion})</p>
                <p className="text-slate-500">{a.signedAt ? `Signed: ${formatDateIST(a.signedAt)} • IP: ${a.acceptedIp || 'Recorded'}` : 'Awaiting digital acceptance'}</p>
              </div>
              <Badge tone={statusTone(a.status)}>{a.status}</Badge>
            </div>
          ))}
        </Card>
      )}

      {/* SECTION 12: Complaints & Audit */}
      {sectionTab === 'audit' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-2 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><MessageSquareWarning className="w-4 h-4 text-rose-600" /> Related Order Complaints</h3>
            {(data.complaints || []).map((c: { _id: string; ticketNumber: string; subject: string; status: string }) => (
              <div key={c._id} className="p-2.5 rounded-lg border border-slate-200 flex justify-between">
                <span><strong className="font-mono">{c.ticketNumber}</strong> — {c.subject}</span>
                <Badge tone={statusTone(c.status)}>{c.status}</Badge>
              </div>
            ))}
          </Card>
          <Card className="p-4 space-y-2 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">Audit Trail & Status History</h3>
            {(data.auditLogs || []).map((l: { _id: string; action: string; actorRole?: string; createdAt: string }) => (
              <div key={l._id} className="p-2 rounded-lg bg-slate-50 border border-slate-200 flex justify-between">
                <span className="font-mono font-bold">{l.action} ({l.actorRole || 'system'})</span>
                <span className="text-slate-500">{formatDateIST(l.createdAt)}</span>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* MODALS */}
      {approveModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.approveTitle')}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={approveDecision}
              onChange={(e) => setApproveDecision(e.target.value as 'approved' | 'rejected' | 'under_review' | 'additional_docs_required')}
            >
              <option value="approved">{t('admin:retailerMgmt.actions.approve')}</option>
              <option value="under_review">{t('admin:retailerMgmt.statuses.under_review')}</option>
              <option value="additional_docs_required">{t('admin:retailerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:retailerMgmt.actions.reject')}</option>
            </select>
            <input
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:retailerMgmt.modals.reasonLabel')}
              value={approveReason}
              onChange={(e) => setApproveReason(e.target.value)}
            />
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:retailerMgmt.modals.notesLabel')}
              value={approveNotes}
              onChange={(e) => setApproveNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setApproveModal(false)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitApprove}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.statusTitle')}: {statusModal}</h3>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={3}
              placeholder={t('admin:retailerMgmt.modals.reasonLabel')}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStatus}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {editModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.actions.edit')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={editForm.name} onChange={(e) => setEditForm({ ...editForm, name: e.target.value })} placeholder="Shop Name" />
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={editForm.businessName} onChange={(e) => setEditForm({ ...editForm, businessName: e.target.value })} placeholder="Business Name" />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} value={editForm.internalNotes} onChange={(e) => setEditForm({ ...editForm, internalNotes: e.target.value })} placeholder="Internal Notes" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditModal(false)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitEdit}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {pinsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.serviceAreasTitle')}</h3>
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={pinsInput} onChange={(e) => setPinsInput(e.target.value)} placeholder="462001, 462011, 462016" />
            <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={zoneInput} onChange={(e) => setZoneInput(e.target.value)} placeholder="Zone Code (optional)" />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPinsModal(false)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitPins}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {docModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">Review Document: {docModal.name}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={docStatus}
              onChange={(e) => setDocStatus(e.target.value as 'verified' | 'rejected' | 'additional_info_required')}
            >
              <option value="verified">{t('admin:retailerMgmt.actions.verifyDoc')}</option>
              <option value="additional_info_required">{t('admin:retailerMgmt.actions.requestDocs')}</option>
              <option value="rejected">{t('admin:retailerMgmt.actions.rejectDoc')}</option>
            </select>
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} value={docReason} onChange={(e) => setDocReason(e.target.value)} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setDocModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitDocReview}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {stockModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.stockAdjustTitle')} — {stockModal.productName}</h3>
            <input type="number" className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={stockDelta} onChange={(e) => setStockDelta(e.target.value)} placeholder="+10 or -5" />
            <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} value={stockReason} onChange={(e) => setStockReason(e.target.value)} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStockModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStockAdjust}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {payoutModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{payoutModal.ref} — {payoutModal.action}</h3>
            {payoutModal.action === 'mark_settled' ? (
              <input className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" value={payoutUtr} onChange={(e) => setPayoutUtr(e.target.value)} placeholder={t('admin:retailerMgmt.modals.utrLabel')} />
            ) : (
              <textarea className="w-full rounded-xl border border-slate-200 p-2.5 text-xs" rows={2} value={payoutReason} onChange={(e) => setPayoutReason(e.target.value)} placeholder={t('admin:retailerMgmt.modals.reasonLabel')} />
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setPayoutModal(null)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitPayoutAction}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {agreeModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:retailerMgmt.modals.agreementTitle')}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={selectedTemplateId}
              onChange={(e) => setSelectedTemplateId(e.target.value)}
            >
              <option value="">Select agreement template...</option>
              {(agreeQ.data?.templates || []).map((tpl: { _id: string; code: string; title: string; version: number }) => (
                <option key={tpl._id} value={tpl._id}>{tpl.title} ({tpl.code} v{tpl.version})</option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setAgreeModal(false)}>{t('admin:retailerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy || !selectedTemplateId} onClick={submitAssignAgreement}>{t('admin:retailerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {bankVerifyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">Review Settlement Bank Account Ownership</h3>
            <p className="text-[11px] text-slate-600">
              IFSC lookup confirms bank branch ({profile?.bankDetails?.branchName || profile?.bankDetails?.ifscCode}); verify penny-drop/cheque proof before approving payouts.
            </p>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={bankDecision}
              onChange={(e) => setBankDecision(e.target.value as 'verified' | 'rejected' | 'update_requested')}
            >
              <option value="verified">Verify Bank Ownership</option>
              <option value="update_requested">Request Updated Bank Details</option>
              <option value="rejected">Reject Bank Details</option>
            </select>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              value={bankNotes}
              onChange={(e) => setBankNotes(e.target.value)}
              placeholder="Verification reference or rejection/update reason..."
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setBankVerifyModal(false)}>Cancel</Button>
              <Button size="sm" disabled={busy} onClick={submitBankVerification}>Submit Decision</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
