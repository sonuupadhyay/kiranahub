import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  CheckCircle2,
  CreditCard,
  Edit3,
  Eye,
  Landmark,
  MapPin,
  MessageSquareWarning,
  RefreshCcw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserCheck,
  Wallet,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

type DetailTab = 'overview' | 'addresses' | 'orders' | 'payments' | 'wallet' | 'credit' | 'complaints' | 'audit';

function statusTone(status?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  switch (status) {
    case 'active':
    case 'approved':
    case 'verified':
    case 'delivered':
    case 'completed':
    case 'resolved':
      return 'green';
    case 'blocked':
    case 'suspended':
    case 'rejected':
    case 'flagged_invalid':
    case 'failed':
    case 'escalated':
    case 'cancelled':
      return 'red';
    case 'pending':
    case 'pending_verification':
    case 'under_review':
    case 'additional_docs_required':
    case 'open':
    case 'initiated':
      return 'amber';
    case 'assigned':
    case 'in_progress':
    case 'reversed':
    case 'refunded':
      return 'blue';
    default:
      return 'slate';
  }
}

export function AdminCustomerDetailPage({
  customerId,
  backTab = 'cust-all',
  onBack,
  onNotify,
}: {
  customerId: string;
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

  // Modals state
  const [statusModal, setStatusModal] = useState<{ status: 'blocked' | 'suspended' | 'inactive' | 'active'; title: string } | null>(null);
  const [statusReason, setStatusReason] = useState('');
  const [suspendUntil, setSuspendUntil] = useState('');

  const [verifyModal, setVerifyModal] = useState(false);
  const [verifyAction, setVerifyAction] = useState<'approve' | 'reject' | 'request_info' | 'under_review'>('approve');
  const [verifyReason, setVerifyReason] = useState('');
  const [verifyNotes, setVerifyNotes] = useState('');

  const [editModal, setEditModal] = useState(false);
  const [editForm, setEditForm] = useState({ fullName: '', email: '', city: '', pincode: '', preferredLanguage: 'en', verificationNotes: '' });

  const [walletModal, setWalletModal] = useState(false);
  const [walletType, setWalletType] = useState<'credit' | 'debit' | 'refund' | 'cashback'>('credit');
  const [walletAmountRs, setWalletAmountRs] = useState('');
  const [walletReason, setWalletReason] = useState('');

  const [reverseModal, setReverseModal] = useState<{ txId: string; reference: string; amountPaise: number } | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [flagAddrModal, setFlagAddrModal] = useState<{ id: string; line1: string } | null>(null);
  const [flagAddrReason, setFlagAddrReason] = useState('');

  const [complaintModal, setComplaintModal] = useState<Record<string, unknown> | null>(null);
  const [complaintForm, setComplaintForm] = useState({
    status: 'in_progress',
    priority: 'medium',
    assignedTo: '',
    replyMessage: '',
    internalNotes: '',
    resolutionNotes: '',
    escalatedReason: '',
  });

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'customers.manage_wallet' && perms.has('customers.manage'));
    return {
      edit: isSuper || perms.has('customers.manage'),
      verify: has('customers.verify'),
      approve: has('customers.approve'),
      block: has('customers.block'),
      unblock: has('customers.unblock'),
      suspend: has('customers.suspend'),
      addresses: has('customers.manage_addresses'),
      manageWallet: isSuper || perms.has('customers.manage_wallet'),
      manageComplaints: has('customers.manage_complaints'),
    };
  }, [user]);

  const detailQ = useQuery({
    queryKey: ['admin-customer-detail', customerId],
    queryFn: async () => (await api.get(`/admin/customers/${customerId}`)).data.data,
    refetchOnWindowFocus: false,
  });

  const staffQ = useQuery({
    queryKey: ['admin-complaint-staff-options'],
    queryFn: async () => (await api.get('/admin/customer-complaints/staff-options')).data.data,
    staleTime: 120_000,
    refetchOnWindowFocus: false,
  });

  const data = detailQ.data;
  const profile = data?.profile;

  const refreshAll = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-customer-detail', customerId] });
    queryClient.invalidateQueries({ queryKey: ['admin-customers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-analytics'] });
  };

  const handleBack = () => {
    if (onBack) return onBack();
    navigate(`/admin?tab=${encodeURIComponent(backTab)}`);
  };

  const submitStatusChange = async () => {
    if (!statusModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/customers/${profile._id}/status`, {
        status: statusModal.status,
        reason: statusReason.trim() || undefined,
        suspendedUntil: suspendUntil || undefined,
      });
      onNotify(isHindi ? `स्थिति ${statusModal.status} में अपडेट हुई` : `Customer status updated to ${statusModal.status}`);
      setStatusModal(null);
      setStatusReason('');
      setSuspendUntil('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitVerify = async () => {
    if (!profile) return;
    setBusy(true);
    try {
      await api.put(`/admin/customers/${profile._id}/verify`, {
        action: verifyAction,
        reason: verifyReason.trim() || undefined,
        notes: verifyNotes.trim() || undefined,
      });
      onNotify(isHindi ? 'सत्यापन स्थिति अपडेट हुई' : `Verification ${verifyAction} applied`);
      setVerifyModal(false);
      setVerifyReason('');
      setVerifyNotes('');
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
      await api.patch(`/admin/customers/${profile._id}`, {
        fullName: editForm.fullName,
        email: editForm.email,
        preferredLanguage: editForm.preferredLanguage,
        verificationNotes: editForm.verificationNotes,
        deliveryLocation: {
          city: editForm.city,
          pincode: editForm.pincode || undefined,
        },
      });
      onNotify(isHindi ? 'ग्राहक विवरण सहेजा गया' : 'Customer profile updated');
      setEditModal(false);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitWalletAdjust = async () => {
    if (!profile) return;
    const amountPaise = toPaiseInput(Number(walletAmountRs || 0));
    if (amountPaise < 100) {
      onNotify(isHindi ? 'कम से कम ₹1 दर्ज करें' : 'Enter at least ₹1.00');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/admin/customer-wallets/${profile._id}/adjust`, {
        type: walletType,
        amountPaise,
        reason: walletReason.trim(),
      });
      onNotify(isHindi ? 'वॉलेट लेन-देन दर्ज हुआ' : 'Wallet adjustment recorded');
      setWalletModal(false);
      setWalletAmountRs('');
      setWalletReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitReverseTxn = async () => {
    if (!reverseModal) return;
    setBusy(true);
    try {
      await api.post(`/admin/customer-wallets/transactions/${reverseModal.txId}/reverse`, {
        reason: reverseReason.trim(),
      });
      onNotify(isHindi ? 'वॉलेट लेन-देन रिवर्स हुआ' : 'Wallet transaction reversed');
      setReverseModal(null);
      setReverseReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const verifyOrFlagAddress = async (addrId: string, verificationStatus: 'verified' | 'flagged_invalid', reason?: string) => {
    setBusy(true);
    try {
      await api.patch(`/admin/customer-addresses/${addrId}`, {
        verificationStatus,
        ...(reason ? { flagReason: reason } : {}),
      });
      onNotify(isHindi ? 'पता स्थिति अपडेट हुई' : `Address marked ${verificationStatus}`);
      setFlagAddrModal(null);
      setFlagAddrReason('');
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitComplaintUpdate = async () => {
    if (!complaintModal?._id) return;
    setBusy(true);
    try {
      await api.put(`/admin/customer-complaints/${complaintModal._id}`, {
        status: complaintForm.status,
        priority: complaintForm.priority,
        assignedTo: complaintForm.assignedTo || null,
        replyMessage: complaintForm.replyMessage.trim() || undefined,
        internalNotes: complaintForm.internalNotes.trim() || undefined,
        resolutionNotes: complaintForm.resolutionNotes.trim() || undefined,
        escalatedReason: complaintForm.escalatedReason.trim() || undefined,
      });
      onNotify(isHindi ? 'शिकायत अपडेट की गई' : 'Complaint updated successfully');
      setComplaintModal(null);
      refreshAll();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  if (detailQ.isLoading) {
    return (
      <Card className="p-8 text-center text-sm font-semibold text-slate-500">
        {t('admin:customerMgmt.loading')}
      </Card>
    );
  }

  if (detailQ.isError || !profile) {
    return (
      <Card className="p-8 text-center space-y-3">
        <p className="text-sm font-bold text-rose-700">{getApiError(detailQ.error) || 'Customer record not found'}</p>
        <Button variant="outline" onClick={handleBack}>
          <ArrowLeft className="w-4 h-4 mr-1.5" />
          {t('admin:customerMgmt.actions.backToList')}
        </Button>
      </Card>
    );
  }

  const tabs: Array<{ id: DetailTab; label: string; count?: number }> = [
    { id: 'overview', label: t('admin:customerMgmt.sections.overview') },
    { id: 'addresses', label: t('admin:customerMgmt.sections.addresses'), count: data.addresses?.length || 0 },
    { id: 'orders', label: t('admin:customerMgmt.sections.orders'), count: data.ordersSummary?.totalOrders || 0 },
    { id: 'payments', label: `${t('admin:customerMgmt.sections.payments')} / Refunds`, count: (data.payments?.length || 0) + (data.refunds?.length || 0) },
    { id: 'wallet', label: t('admin:customerMgmt.sections.wallet'), count: data.wallet?.transactions?.length || 0 },
    { id: 'credit', label: 'Credit (Khata + Lender)' },
    { id: 'complaints', label: t('admin:customerMgmt.sections.complaints'), count: data.complaints?.length || 0 },
    { id: 'audit', label: t('admin:customerMgmt.sections.audit'), count: (data.auditLogs?.length || 0) + (profile.statusHistory?.length || 0) },
  ];

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <Card className="p-5 bg-gradient-to-r from-blue-50/90 via-white to-slate-50 border-blue-100">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-700 text-white font-black text-xl flex items-center justify-center shadow-sm shrink-0 overflow-hidden">
              {profile.profilePhotoUrl ? (
                <img src={profile.profilePhotoUrl} alt={profile.fullName} className="w-full h-full object-cover" />
              ) : (
                (profile.fullName || 'C').slice(0, 1).toUpperCase()
              )}
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={handleBack}
                  className="inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline mr-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {t('admin:customerMgmt.actions.backToList')}
                </button>
                <span className="text-xs font-mono px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-bold">
                  {profile.customerCode}
                </span>
                <Badge tone={statusTone(profile.status)}>{t(`admin:customerMgmt.statuses.${profile.status}`, { defaultValue: profile.status })}</Badge>
                <Badge tone={statusTone(profile.verificationStatus || 'approved')}>
                  {t(`admin:customerMgmt.statuses.${profile.verificationStatus || 'approved'}`, {
                    defaultValue: profile.verificationStatus || 'approved',
                  })}
                </Badge>
              </div>
              <h2 className="text-xl font-black text-slate-900 mt-1">{profile.fullName}</h2>
              <p className="text-xs text-slate-600 mt-0.5">
                {profile.mobile}
                {profile.email ? ` • ${profile.email}` : ''} •{' '}
                {profile.deliveryLocation?.city || data.addresses?.[0]?.city || '—'}{' '}
                {profile.deliveryLocation?.pincode ? `(${profile.deliveryLocation.pincode})` : ''}
              </p>
              {profile.masked && (
                <p className="text-[11px] font-semibold text-amber-700 mt-1">{t('admin:customerMgmt.maskedHint')}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={refreshAll}>
              <RefreshCcw className="w-3.5 h-3.5 mr-1" />
              {t('admin:customerMgmt.actions.refresh')}
            </Button>
            {can.edit && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setEditForm({
                    fullName: profile.fullName || '',
                    email: profile.masked ? '' : profile.email || '',
                    city: profile.deliveryLocation?.city || '',
                    pincode: profile.deliveryLocation?.pincode || '',
                    preferredLanguage: profile.preferredLanguage || 'en',
                    verificationNotes: profile.verificationNotes || '',
                  });
                  setEditModal(true);
                }}
              >
                <Edit3 className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.edit')}
              </Button>
            )}
            {can.verify && (
              <Button size="sm" variant="outline" onClick={() => setVerifyModal(true)}>
                <UserCheck className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.verify')}
              </Button>
            )}
            {can.manageWallet && (
              <Button size="sm" variant="outline" onClick={() => setWalletModal(true)}>
                <Wallet className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.adjustWallet')}
              </Button>
            )}
            {profile.status !== 'blocked' && can.block && (
              <Button
                size="sm"
                variant="danger"
                onClick={() => setStatusModal({ status: 'blocked', title: t('admin:customerMgmt.actions.block') })}
              >
                <Ban className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.block')}
              </Button>
            )}
            {profile.status !== 'suspended' && can.suspend && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setStatusModal({ status: 'suspended', title: t('admin:customerMgmt.actions.suspend') })}
              >
                <ShieldAlert className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.suspend')}
              </Button>
            )}
            {profile.status !== 'active' && can.unblock && (
              <Button
                size="sm"
                variant="primary"
                onClick={() => setStatusModal({ status: 'active', title: t('admin:customerMgmt.actions.unblock') })}
              >
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" />
                {profile.status === 'blocked' || profile.status === 'suspended'
                  ? t('admin:customerMgmt.actions.unblock')
                  : t('admin:customerMgmt.actions.activate')}
              </Button>
            )}
          </div>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mt-4">
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.columns.orders')}</p>
            <p className="text-lg font-black text-slate-900">{data.ordersSummary?.totalOrders || 0}</p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.columns.purchases')}</p>
            <p className="text-lg font-black text-blue-700">{formatINR(data.ordersSummary?.totalSpentPaise || 0)}</p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.columns.wallet')}</p>
            <p className="text-lg font-black text-emerald-700">{formatINR(data.wallet?.balancePaise || 0)}</p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.kpis.retailerCredit')}</p>
            <p className="text-lg font-black text-amber-700">
              {formatINR(data.credit?.retailerCredit?.totalOutstandingPaise || 0)}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.kpis.lenderCredit')}</p>
            <p className="text-lg font-black text-indigo-700">
              {formatINR(data.credit?.lenderCredit?.totalOutstandingPaise || 0)}
            </p>
          </div>
          <div className="p-3 rounded-xl bg-white border border-slate-200">
            <p className="text-[11px] font-semibold text-slate-500">{t('admin:customerMgmt.kpis.openComplaints')}</p>
            <p className="text-lg font-black text-rose-700">
              {(data.complaints || []).filter((c: { status: string }) => !['resolved', 'closed', 'rejected'].includes(c.status)).length}
            </p>
          </div>
        </div>
      </Card>

      {/* Section Tabs */}
      <div className="flex flex-wrap gap-1.5 bg-white p-2 rounded-2xl border border-slate-200">
        {tabs.map((tb) => (
          <button
            key={tb.id}
            onClick={() => setSectionTab(tb.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
              sectionTab === tb.id
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-slate-600 hover:bg-slate-100'
            }`}
          >
            {tb.label}
            {tb.count !== undefined ? ` (${tb.count})` : ''}
          </button>
        ))}
      </div>

      {/* SECTION A: Overview */}
      {sectionTab === 'overview' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <Card className="p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900">{t('admin:customerMgmt.sections.overview')}</h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div><span className="text-slate-500">ID:</span> <strong className="font-mono">{profile.customerCode}</strong></div>
              <div><span className="text-slate-500">Language:</span> <strong>{profile.preferredLanguage === 'hi' ? 'हिंदी (HI)' : 'English (EN)'}</strong></div>
              <div><span className="text-slate-500">Registered:</span> <strong>{formatDateIST(profile.createdAt)}</strong></div>
              <div><span className="text-slate-500">Last Login:</span> <strong>{profile.lastLoginAt ? formatDateIST(profile.lastLoginAt) : '—'}</strong></div>
              <div><span className="text-slate-500">Active Sessions:</span> <strong>{profile.activeSessionsCount ?? 0}</strong></div>
              <div><span className="text-slate-500">Referral Code:</span> <strong className="font-mono">{profile.referralCode || '—'}</strong></div>
              <div><span className="text-slate-500">Default City:</span> <strong>{profile.deliveryLocation?.city || '—'}</strong></div>
              <div><span className="text-slate-500">Default PIN:</span> <strong>{profile.deliveryLocation?.pincode || '—'}</strong></div>
            </div>
            {(profile.blockedReason || profile.rejectionReason || profile.verificationNotes) && (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
                {profile.blockedReason && <p><strong>Block / Suspension Reason:</strong> {profile.blockedReason}</p>}
                {profile.rejectionReason && <p><strong>Rejection Reason:</strong> {profile.rejectionReason}</p>}
                {profile.verificationNotes && <p><strong>Verification Notes:</strong> {profile.verificationNotes}</p>}
              </div>
            )}
          </Card>

          <Card className="p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900">{t('admin:customerMgmt.sections.orders')}</h3>
            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div><span className="text-slate-500">Completed:</span> <strong>{data.ordersSummary?.completedOrders || 0}</strong></div>
              <div><span className="text-slate-500">Cancelled:</span> <strong>{data.ordersSummary?.cancelledOrders || 0}</strong></div>
              <div><span className="text-slate-500">Avg. Order Value:</span> <strong>{formatINR(data.ordersSummary?.averageOrderValuePaise || 0)}</strong></div>
              <div><span className="text-slate-500">Preferred Payment:</span> <strong className="uppercase">{data.ordersSummary?.preferredPaymentMethod || 'N/A'}</strong></div>
              <div><span className="text-slate-500">Last Order Date:</span> <strong>{data.ordersSummary?.lastOrderDate ? formatDateIST(data.ordersSummary.lastOrderDate) : '—'}</strong></div>
              <div><span className="text-slate-500">Status History Entries:</span> <strong>{profile.statusHistory?.length || 0}</strong></div>
            </div>
            <p className="text-[11px] text-slate-500 pt-2 border-t border-slate-100">{t('admin:customerMgmt.banners.orderPreserved')}</p>
          </Card>
        </div>
      )}

      {/* SECTION B: Addresses */}
      {sectionTab === 'addresses' && (
        <Card className="p-4">
          <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
            <MapPin className="w-4 h-4 text-blue-600" />
            {t('admin:customerMgmt.sections.addresses')}
          </h3>
          {!(data.addresses?.length) ? (
            <p className="text-xs text-slate-500">{t('admin:customerMgmt.emptyTitle')}</p>
          ) : (
            <div className="grid md:grid-cols-2 gap-3">
              {data.addresses.map((a: {
                _id: string;
                label: string;
                addressType: string;
                recipientName: string;
                mobile: string;
                line1: string;
                line2?: string;
                areaName?: string;
                city: string;
                state: string;
                pincode: string;
                isDefault: boolean;
                verificationStatus?: string;
                flagReason?: string;
              }) => (
                <div key={a._id} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-extrabold text-slate-900">{a.label || a.addressType}</span>
                      {a.isDefault && <Badge tone="blue">{t('admin:customerMgmt.columns.default')}</Badge>}
                      <Badge tone={statusTone(a.verificationStatus || 'unverified')}>
                        {t(`admin:customerMgmt.statuses.${a.verificationStatus || 'unverified'}`, {
                          defaultValue: a.verificationStatus || 'unverified',
                        })}
                      </Badge>
                    </div>
                    {can.addresses && (
                      <div className="flex items-center gap-1">
                        {a.verificationStatus !== 'verified' && (
                          <Button size="sm" variant="outline" onClick={() => verifyOrFlagAddress(a._id, 'verified')}>
                            <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                            {t('admin:customerMgmt.actions.verifyAddress')}
                          </Button>
                        )}
                        {a.verificationStatus !== 'flagged_invalid' && (
                          <Button size="sm" variant="danger" onClick={() => setFlagAddrModal({ id: a._id, line1: a.line1 })}>
                            <AlertTriangle className="w-3.5 h-3.5 mr-1" />
                            {t('admin:customerMgmt.actions.flagInvalid')}
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="font-semibold text-slate-800">{a.recipientName} • {a.mobile}</p>
                  <p className="text-slate-600">
                    {a.line1}{a.line2 ? `, ${a.line2}` : ''}{a.areaName ? `, ${a.areaName}` : ''} — {a.city}, {a.state} ({a.pincode})
                  </p>
                  {a.flagReason && <p className="text-rose-700 font-semibold">Flag Reason: {a.flagReason}</p>}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* SECTION C: Orders */}
      {sectionTab === 'orders' && (
        <Card className="p-4">
          <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
            <ShoppingBag className="w-4 h-4 text-blue-600" />
            {t('admin:customerMgmt.sections.orders')}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.orderNumber')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.store')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentMode')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.status')}</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {(data.orders || []).map((o: {
                  _id: string;
                  orderNumber: string;
                  sellerName: string;
                  totalPaise: number;
                  paymentMode: string;
                  paymentStatus: string;
                  status: string;
                  createdAt: string;
                }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono font-bold text-blue-700">{o.orderNumber}</td>
                    <td className="py-2.5 pr-3 font-semibold">{o.sellerName}</td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="py-2.5 pr-3 uppercase">{o.paymentMode} ({o.paymentStatus})</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(o.status)}>{o.status}</Badge></td>
                    <td className="py-2.5 pr-3 text-slate-500">{formatDateIST(o.createdAt)}</td>
                    <td className="py-2.5 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => navigate(`/admin/records/order/${o._id}?from=${encodeURIComponent(backTab)}`)}
                      >
                        <Eye className="w-3.5 h-3.5 mr-1" />
                        Order
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SECTION D & E: Payments & Refunds */}
      {sectionTab === 'payments' && (
        <div className="space-y-4">
          <Card className="p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <CreditCard className="w-4 h-4 text-blue-600" />
              {t('admin:customerMgmt.sections.payments')}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentRef')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentMode')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentStatus')}</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.payments || []).map((p: { _id: string; paymentRef: string; mode: string; amountPaise: number; status: string; createdAt: string }) => (
                    <tr key={p._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono font-bold">{p.paymentRef}</td>
                      <td className="py-2 pr-3 uppercase">{p.mode}</td>
                      <td className="py-2 pr-3 font-bold">{formatINR(p.amountPaise)}</td>
                      <td className="py-2 pr-3"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                      <td className="py-2 text-slate-500">{formatDateIST(p.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">{t('admin:customerMgmt.sections.refunds')}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Refund Ref</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.reason')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.status')}</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.refunds || []).map((r: { _id: string; refundRef: string; amountPaise: number; reason: string; status: string; createdAt: string }) => (
                    <tr key={r._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono font-bold">{r.refundRef}</td>
                      <td className="py-2 pr-3 font-bold">{formatINR(r.amountPaise)}</td>
                      <td className="py-2 pr-3">{r.reason}</td>
                      <td className="py-2 pr-3"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                      <td className="py-2 text-slate-500">{formatDateIST(r.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* SECTION F: Wallet & Immutable Ledger */}
      {sectionTab === 'wallet' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600" />
                {t('admin:customerMgmt.sections.wallet')} — {formatINR(data.wallet?.balancePaise || 0)}
              </h3>
              <p className="text-[11px] text-slate-500">
                Credited: {formatINR(data.wallet?.totalCreditedPaise || 0)} • Debited: {formatINR(data.wallet?.totalDebitedPaise || 0)} • Cashback: {formatINR(data.wallet?.totalCashbackPaise || 0)}
              </p>
            </div>
            {can.manageWallet && (
              <Button size="sm" onClick={() => setWalletModal(true)}>
                {t('admin:customerMgmt.actions.adjustWallet')}
              </Button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.txRef')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.txType')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.balanceBefore')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.balanceAfter')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.reason')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.status')}</th>
                  <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {(data.wallet?.transactions || []).map((tx: {
                  _id: string;
                  reference: string;
                  type: string;
                  amountPaise: number;
                  balanceBeforePaise?: number;
                  balanceAfterPaise: number;
                  description: string;
                  reason?: string;
                  status?: string;
                  isReversal?: boolean;
                  createdAt: string;
                }) => (
                  <tr key={tx._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold">{tx.reference}</td>
                    <td className="py-2 pr-3 uppercase font-semibold">{tx.type}</td>
                    <td className="py-2 pr-3 font-bold">{formatINR(tx.amountPaise)}</td>
                    <td className="py-2 pr-3">{formatINR(tx.balanceBeforePaise || 0)}</td>
                    <td className="py-2 pr-3 font-semibold">{formatINR(tx.balanceAfterPaise || 0)}</td>
                    <td className="py-2 pr-3">{tx.reason || tx.description}</td>
                    <td className="py-2 pr-3"><Badge tone={statusTone(tx.status || 'completed')}>{tx.status || 'completed'}</Badge></td>
                    <td className="py-2 text-right">
                      {can.manageWallet && !tx.isReversal && tx.status !== 'reversed' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setReverseModal({ txId: tx._id, reference: tx.reference, amountPaise: tx.amountPaise })}
                        >
                          <RotateCcw className="w-3 h-3 mr-1" />
                          {t('admin:customerMgmt.actions.reverseTxn')}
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

      {/* SECTION G: Strictly Separated Credit (Retailer Khata vs Regulated Lender) */}
      {sectionTab === 'credit' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            {t('admin:customerMgmt.banners.creditIsolation')}
          </div>
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
              <Store className="w-4 h-4 text-amber-600" />
              {t('admin:customerMgmt.sections.retailerCredit')}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.shopName')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.creditLimit')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.outstanding')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.dueDate')}</th>
                    <th className="py-2">{t('admin:customerMgmt.columns.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.credit?.retailerCredit?.accounts || []).map((a: {
                    _id: string;
                    shopId?: { name?: string; city?: string };
                    creditLimitPaise: number;
                    outstandingPaise: number;
                    nextDueDate?: string;
                    status: string;
                  }) => (
                    <tr key={a._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-bold">{a.shopId?.name || 'Kirana Store'}</td>
                      <td className="py-2 pr-3">{formatINR(a.creditLimitPaise)}</td>
                      <td className="py-2 pr-3 font-bold text-rose-700">{formatINR(a.outstandingPaise)}</td>
                      <td className="py-2 pr-3">{a.nextDueDate ? formatDateIST(a.nextDueDate) : '—'}</td>
                      <td className="py-2"><Badge tone={statusTone(a.status)}>{a.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4 space-y-3 border-indigo-200 bg-indigo-50/20">
            <h3 className="text-sm font-extrabold text-indigo-950 flex items-center gap-2">
              <Landmark className="w-4 h-4 text-indigo-600" />
              {t('admin:customerMgmt.sections.lenderCredit')}
            </h3>
            <p className="text-xs text-indigo-800">{data.credit?.lenderCredit?.notice}</p>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">Application #</th>
                    <th className="py-2 pr-3">Lender</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.creditLimit')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.outstanding')}</th>
                    <th className="py-2">{t('admin:customerMgmt.columns.status')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(data.credit?.lenderCredit?.applications || []).map((l: {
                    _id: string;
                    applicationNumber: string;
                    lenderCode: string;
                    approvedLimitPaise: number;
                    outstandingPaise: number;
                    status: string;
                  }) => (
                    <tr key={l._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono font-bold">{l.applicationNumber}</td>
                      <td className="py-2 pr-3 uppercase font-semibold">{l.lenderCode}</td>
                      <td className="py-2 pr-3">{formatINR(l.approvedLimitPaise)}</td>
                      <td className="py-2 pr-3 font-bold text-indigo-700">{formatINR(l.outstandingPaise)}</td>
                      <td className="py-2"><Badge tone={statusTone(l.status)}>{l.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* SECTION H: Complaints */}
      {sectionTab === 'complaints' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
            <MessageSquareWarning className="w-4 h-4 text-rose-600" />
            {t('admin:customerMgmt.sections.complaints')}
          </h3>
          {(data.complaints || []).map((c: {
            _id: string;
            ticketNumber: string;
            subject: string;
            category: string;
            priority?: string;
            status: string;
            description: string;
            assignedTo?: { _id?: string; fullName?: string };
            createdAt: string;
          }) => (
            <div key={c._id} className="p-3.5 rounded-xl border border-slate-200 flex flex-wrap items-start justify-between gap-3 text-xs">
              <div className="space-y-1 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-bold text-blue-700">{c.ticketNumber}</span>
                  <Badge tone={statusTone(c.status)}>{c.status}</Badge>
                  <Badge tone={c.priority === 'urgent' || c.priority === 'high' ? 'red' : 'slate'}>{c.priority || 'medium'}</Badge>
                  <span className="text-slate-500">{c.category}</span>
                </div>
                <p className="font-extrabold text-slate-900">{c.subject}</p>
                <p className="text-slate-600 whitespace-pre-line">{c.description}</p>
                <p className="text-[11px] text-slate-400">
                  {formatDateIST(c.createdAt)} {c.assignedTo?.fullName ? `• Assigned: ${c.assignedTo.fullName}` : ''}
                </p>
              </div>
              {can.manageComplaints && (
                <Button
                  size="sm"
                  onClick={() => {
                    setComplaintModal(c);
                    setComplaintForm({
                      status: c.status || 'in_progress',
                      priority: c.priority || 'medium',
                      assignedTo: c.assignedTo?._id || '',
                      replyMessage: '',
                      internalNotes: '',
                      resolutionNotes: '',
                      escalatedReason: '',
                    });
                  }}
                >
                  {t('admin:customerMgmt.actions.manageComplaint')}
                </Button>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* AUDIT & VERIFICATION HISTORY */}
      {sectionTab === 'audit' && (
        <Card className="p-4 space-y-4">
          <h3 className="text-sm font-extrabold text-slate-900">{t('admin:customerMgmt.sections.audit')}</h3>
          <div className="space-y-2 text-xs">
            {(data.auditLogs || []).map((log: { _id: string; action: string; actorRole?: string; createdAt: string; details?: Record<string, unknown> }) => (
              <div key={log._id} className="p-2.5 rounded-lg bg-slate-50 border border-slate-200 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-slate-900">{log.action}</span>
                  {log.actorRole && <span className="ml-2 text-slate-500">({log.actorRole})</span>}
                </div>
                <span className="text-slate-500">{formatDateIST(log.createdAt)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* STATUS MODAL */}
      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.blockTitle')}: {statusModal.title}</h3>
            <label className="block text-xs font-bold text-slate-700">{t('admin:customerMgmt.modals.reasonLabel')}</label>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={3}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
            />
            {statusModal.status === 'suspended' && (
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Suspended Until (Optional)</label>
                <input
                  type="datetime-local"
                  className="w-full rounded-xl border border-slate-200 p-2 text-xs"
                  value={suspendUntil}
                  onChange={(e) => setSuspendUntil(e.target.value)}
                />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button variant="primary" size="sm" disabled={busy} onClick={submitStatusChange}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* VERIFY MODAL */}
      {verifyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.verifyTitle')}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={verifyAction}
              onChange={(e) => setVerifyAction(e.target.value as 'approve' | 'reject' | 'request_info' | 'under_review')}
            >
              <option value="approve">{t('admin:customerMgmt.actions.approve')}</option>
              <option value="under_review">{t('admin:customerMgmt.statuses.under_review')}</option>
              <option value="request_info">{t('admin:customerMgmt.actions.requestInfo')}</option>
              <option value="reject">{t('admin:customerMgmt.actions.reject')}</option>
            </select>
            <input
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={verifyReason}
              onChange={(e) => setVerifyReason(e.target.value)}
            />
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.notesLabel')}
              value={verifyNotes}
              onChange={(e) => setVerifyNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setVerifyModal(false)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitVerify}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* EDIT MODAL */}
      {editModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.editTitle')}</h3>
            <input
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:customerMgmt.columns.name')}
              value={editForm.fullName}
              onChange={(e) => setEditForm({ ...editForm, fullName: e.target.value })}
            />
            <input
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:customerMgmt.columns.email')}
              value={editForm.email}
              onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
            />
            <div className="grid grid-cols-2 gap-2">
              <input
                className="rounded-xl border border-slate-200 p-2.5 text-xs"
                placeholder={t('admin:customerMgmt.allCities')}
                value={editForm.city}
                onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
              />
              <input
                className="rounded-xl border border-slate-200 p-2.5 text-xs"
                placeholder="PIN Code"
                value={editForm.pincode}
                onChange={(e) => setEditForm({ ...editForm, pincode: e.target.value })}
              />
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setEditModal(false)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitEdit}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* WALLET MODAL */}
      {walletModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.walletTitle')}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={walletType}
              onChange={(e) => setWalletType(e.target.value as 'credit' | 'debit' | 'refund' | 'cashback')}
            >
              <option value="credit">Credit (+)</option>
              <option value="refund">Refund Credit (+)</option>
              <option value="cashback">Cashback Credit (+)</option>
              <option value="debit">Debit (-)</option>
            </select>
            <input
              type="number"
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:customerMgmt.modals.amountLabel')}
              value={walletAmountRs}
              onChange={(e) => setWalletAmountRs(e.target.value)}
            />
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={walletReason}
              onChange={(e) => setWalletReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setWalletModal(false)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitWalletAdjust}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* REVERSE WALLET MODAL */}
      {reverseModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.reverseTitle')}: {reverseModal.reference}</h3>
            <p className="text-xs text-slate-600">{formatINR(reverseModal.amountPaise)}</p>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setReverseModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={submitReverseTxn}>{t('admin:customerMgmt.actions.reverseTxn')}</Button>
            </div>
          </Card>
        </div>
      )}

      {/* FLAG ADDRESS MODAL */}
      {flagAddrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.flagAddressTitle')}</h3>
            <p className="text-xs text-slate-600">{flagAddrModal.line1}</p>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={flagAddrReason}
              onChange={(e) => setFlagAddrReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setFlagAddrModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => verifyOrFlagAddress(flagAddrModal.id, 'flagged_invalid', flagAddrReason)}>
                <XCircle className="w-3.5 h-3.5 mr-1" />
                {t('admin:customerMgmt.actions.flagInvalid')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {/* COMPLAINT MANAGE MODAL */}
      {complaintModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">
              {t('admin:customerMgmt.modals.complaintTitle')} — {String(complaintModal.ticketNumber)}
            </h3>
            <div className="grid grid-cols-3 gap-2">
              <select
                className="rounded-xl border border-slate-200 p-2 text-xs font-semibold"
                value={complaintForm.status}
                onChange={(e) => setComplaintForm({ ...complaintForm, status: e.target.value })}
              >
                {['open', 'pending', 'under_review', 'assigned', 'in_progress', 'escalated', 'resolved', 'rejected', 'closed'].map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
              <select
                className="rounded-xl border border-slate-200 p-2 text-xs font-semibold"
                value={complaintForm.priority}
                onChange={(e) => setComplaintForm({ ...complaintForm, priority: e.target.value })}
              >
                {['low', 'medium', 'high', 'urgent'].map((pr) => (
                  <option key={pr} value={pr}>{pr}</option>
                ))}
              </select>
              <select
                className="rounded-xl border border-slate-200 p-2 text-xs font-semibold"
                value={complaintForm.assignedTo}
                onChange={(e) => setComplaintForm({ ...complaintForm, assignedTo: e.target.value })}
              >
                <option value="">{t('admin:customerMgmt.modals.assignStaffLabel')}</option>
                {(staffQ.data || []).map((s: { _id: string; fullName: string; roleCode: string }) => (
                  <option key={s._id} value={s._id}>{s.fullName} ({s.roleCode})</option>
                ))}
              </select>
            </div>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.replyLabel')}
              value={complaintForm.replyMessage}
              onChange={(e) => setComplaintForm({ ...complaintForm, replyMessage: e.target.value })}
            />
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.internalNoteLabel')}
              value={complaintForm.internalNotes}
              onChange={(e) => setComplaintForm({ ...complaintForm, internalNotes: e.target.value })}
            />
            <input
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              placeholder={t('admin:customerMgmt.modals.resolutionNoteLabel')}
              value={complaintForm.resolutionNotes}
              onChange={(e) => setComplaintForm({ ...complaintForm, resolutionNotes: e.target.value })}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setComplaintModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitComplaintUpdate}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
