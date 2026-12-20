import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Ban,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Download,
  Eye,
  Landmark,
  MapPin,
  MessageSquareWarning,
  RefreshCcw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  ShoppingBag,
  Store,
  UserCheck,
  Users,
  Wallet,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { Bar3DChart, DonutPie3DChart } from '../../components/charts3d/Chart3D';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { useAppStore } from '../../store/useAppStore';

export const CUSTOMER_SIDEBAR_TABS = new Set([
  'cust-all',
  'cust-active',
  'cust-inactive',
  'cust-blocked',
  'cust-pending-verification',
  'cust-addresses',
  'cust-orders',
  'cust-payments',
  'cust-wallet',
  'cust-credit',
  'cust-complaints',
]);

const CHART_COLORS = ['#2563eb', '#16a34a', '#f59e0b', '#dc2626', '#7c3aed', '#0891b2'];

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

export function AdminCustomerManagement({
  tab,
  onNotify,
}: {
  tab: string;
  onNotify: (msg: string) => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t, isHindi } = useLanguage();
  const user = useAppStore((s) => s.user);

  const normalizedTab = tab === 'customers' ? 'cust-all' : tab;
  const isDirectoryTab = ['cust-all', 'cust-active', 'cust-inactive', 'cust-blocked', 'cust-pending-verification'].includes(
    normalizedTab
  );

  // Shared filter state
  const [search, setSearch] = useState('');
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [period, setPeriod] = useState('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hasCredit, setHasCredit] = useState('');
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [page, setPage] = useState(1);

  const [subFilterStatus, setSubFilterStatus] = useState('all');
  const [subFilterMode, setSubFilterMode] = useState('all');
  const [creditViewTab, setCreditViewTab] = useState<'retailer' | 'lender'>('retailer');

  // Analytics toggle + 3D/2D
  const [showAnalytics, setShowAnalytics] = useState(false);
  const [view3D, setView3D] = useState(true);

  // Modals
  const [busy, setBusy] = useState(false);
  const [statusModal, setStatusModal] = useState<{ customerId: string; name: string; status: 'blocked' | 'suspended' | 'active' | 'inactive' } | null>(null);
  const [statusReason, setStatusReason] = useState('');

  const [verifyModal, setVerifyModal] = useState<{ customerId: string; name: string } | null>(null);
  const [verifyAction, setVerifyAction] = useState<'approve' | 'reject' | 'request_info' | 'under_review'>('approve');
  const [verifyReason, setVerifyReason] = useState('');

  const [walletModal, setWalletModal] = useState<{ customerId: string; name: string } | null>(null);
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
  });

  const can = useMemo(() => {
    const isSuper = user?.activeRole === 'super_admin';
    const perms = new Set(user?.adminPermissions || []);
    const has = (p: string) => isSuper || perms.has(p) || (p !== 'customers.manage_wallet' && perms.has('customers.manage'));
    return {
      verify: has('customers.verify'),
      block: has('customers.block'),
      unblock: has('customers.unblock'),
      suspend: has('customers.suspend'),
      addresses: has('customers.manage_addresses'),
      manageWallet: isSuper || perms.has('customers.manage_wallet'),
      manageComplaints: has('customers.manage_complaints'),
      exportCsv: has('customers.export'),
    };
  }, [user]);

  const directoryStatusFilter = useMemo(() => {
    if (normalizedTab === 'cust-active') return 'active';
    if (normalizedTab === 'cust-inactive') return 'inactive';
    if (normalizedTab === 'cust-blocked') return 'blocked';
    if (normalizedTab === 'cust-pending-verification') return 'pending_verification';
    return 'all';
  }, [normalizedTab]);

  // Analytics query (enabled when toggled open or on directory tabs overview)
  const analyticsQ = useQuery({
    queryKey: ['admin-customer-analytics', period, from, to, city, pincode],
    queryFn: async () =>
      (
        await api.get('/admin/customers/analytics', {
          params: { period, from: from || undefined, to: to || undefined, city: city || undefined, pincode: pincode || undefined },
        })
      ).data.data,
    enabled: showAnalytics,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  // Directory query
  const customersQ = useQuery({
    queryKey: ['admin-customers-list', directoryStatusFilter, search, city, pincode, period, from, to, hasCredit, sortBy, sortDir, page],
    queryFn: async () =>
      (
        await api.get('/admin/customers', {
          params: {
            status: directoryStatusFilter,
            search: search || undefined,
            city: city || undefined,
            pincode: pincode || undefined,
            period,
            from: from || undefined,
            to: to || undefined,
            hasCredit: hasCredit || undefined,
            sortBy,
            sortDir,
            page,
            limit: 15,
          },
        })
      ).data.data,
    enabled: isDirectoryTab,
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const addressesQ = useQuery({
    queryKey: ['admin-customer-addresses', search, city, pincode, subFilterStatus, page],
    queryFn: async () =>
      (
        await api.get('/admin/customer-addresses', {
          params: {
            search: search || undefined,
            city: city || undefined,
            pincode: pincode || undefined,
            verificationStatus: subFilterStatus !== 'all' ? subFilterStatus : undefined,
            page,
            limit: 20,
          },
        })
      ).data.data,
    enabled: normalizedTab === 'cust-addresses',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const ordersQ = useQuery({
    queryKey: ['admin-customer-orders', search, city, pincode, subFilterStatus, subFilterMode, period, from, to, page],
    queryFn: async () =>
      (
        await api.get('/admin/customer-orders', {
          params: {
            search: search || undefined,
            city: city || undefined,
            pincode: pincode || undefined,
            status: subFilterStatus !== 'all' ? subFilterStatus : undefined,
            paymentMode: subFilterMode !== 'all' ? subFilterMode : undefined,
            period,
            from: from || undefined,
            to: to || undefined,
            page,
            limit: 20,
          },
        })
      ).data.data,
    enabled: normalizedTab === 'cust-orders',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const paymentsQ = useQuery({
    queryKey: ['admin-customer-payments', search, subFilterStatus, subFilterMode, period, from, to, page],
    queryFn: async () =>
      (
        await api.get('/admin/customer-payments', {
          params: {
            search: search || undefined,
            status: subFilterStatus !== 'all' ? subFilterStatus : undefined,
            mode: subFilterMode !== 'all' ? subFilterMode : undefined,
            period,
            from: from || undefined,
            to: to || undefined,
            page,
            limit: 20,
          },
        })
      ).data.data,
    enabled: normalizedTab === 'cust-payments',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const walletsQ = useQuery({
    queryKey: ['admin-customer-wallets', search, subFilterMode, page],
    queryFn: async () =>
      (
        await api.get('/admin/customer-wallets', {
          params: {
            search: search || undefined,
            type: subFilterMode !== 'all' ? subFilterMode : undefined,
            page,
            limit: 15,
          },
        })
      ).data.data,
    enabled: normalizedTab === 'cust-wallet',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const creditsQ = useQuery({
    queryKey: ['admin-customer-credits', search],
    queryFn: async () => (await api.get('/admin/customer-credits', { params: { search: search || undefined } })).data.data,
    enabled: normalizedTab === 'cust-credit',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const complaintsQ = useQuery({
    queryKey: ['admin-customer-complaints', search, subFilterStatus, subFilterMode, page],
    queryFn: async () =>
      (
        await api.get('/admin/customer-complaints', {
          params: {
            search: search || undefined,
            status: subFilterStatus !== 'all' ? subFilterStatus : undefined,
            priority: subFilterMode !== 'all' ? subFilterMode : undefined,
            page,
            limit: 20,
          },
        })
      ).data.data,
    enabled: normalizedTab === 'cust-complaints',
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
  });

  const staffQ = useQuery({
    queryKey: ['admin-complaint-staff-options'],
    queryFn: async () => (await api.get('/admin/customer-complaints/staff-options')).data.data,
    enabled: normalizedTab === 'cust-complaints',
    staleTime: 120_000,
    refetchOnWindowFocus: false,
  });

  const refreshCurrent = () => {
    queryClient.invalidateQueries({ queryKey: ['admin-customers-list'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-analytics'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-addresses'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-orders'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-payments'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-wallets'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-credits'] });
    queryClient.invalidateQueries({ queryKey: ['admin-customer-complaints'] });
  };

  const openProfile = (id: string) => {
    navigate(`/admin/customers/${id}?from=${encodeURIComponent(normalizedTab)}`);
  };

  const handleExportCsv = async () => {
    try {
      const resp = await api.get('/admin/customers/export', {
        params: { status: directoryStatusFilter, search: search || undefined, city: city || undefined, pincode: pincode || undefined },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(new Blob([resp.data], { type: 'text/csv;charset=utf-8;' }));
      const a = document.createElement('a');
      a.href = url;
      a.download = `rashanhub-${normalizedTab}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      onNotify(isHindi ? 'CSV फ़ाइल डाउनलोड हो गई' : 'Customers CSV exported');
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const submitStatusChange = async () => {
    if (!statusModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/customers/${statusModal.customerId}/status`, {
        status: statusModal.status,
        reason: statusReason.trim() || undefined,
      });
      onNotify(isHindi ? 'ग्राहक स्थिति अपडेट हुई' : `Customer marked ${statusModal.status}`);
      setStatusModal(null);
      setStatusReason('');
      refreshCurrent();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitVerify = async () => {
    if (!verifyModal) return;
    setBusy(true);
    try {
      await api.put(`/admin/customers/${verifyModal.customerId}/verify`, {
        action: verifyAction,
        reason: verifyReason.trim() || undefined,
      });
      onNotify(isHindi ? 'सत्यापन अपडेट किया गया' : `Verification ${verifyAction} applied`);
      setVerifyModal(null);
      setVerifyReason('');
      refreshCurrent();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const submitWalletAdjust = async () => {
    if (!walletModal) return;
    const amountPaise = toPaiseInput(Number(walletAmountRs || 0));
    if (amountPaise < 100) {
      onNotify(isHindi ? 'कम से कम ₹1 दर्ज करें' : 'Enter at least ₹1.00');
      return;
    }
    setBusy(true);
    try {
      await api.post(`/admin/customer-wallets/${walletModal.customerId}/adjust`, {
        type: walletType,
        amountPaise,
        reason: walletReason.trim(),
      });
      onNotify(isHindi ? 'वॉलेट लेन-देन सहेजा गया' : 'Wallet transaction saved');
      setWalletModal(null);
      setWalletAmountRs('');
      setWalletReason('');
      refreshCurrent();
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
      onNotify(isHindi ? 'वॉलेट लेन-देन रिवर्स हुआ' : 'Transaction reversed');
      setReverseModal(null);
      setReverseReason('');
      refreshCurrent();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const handleAddressAction = async (addressId: string, verificationStatus: 'verified' | 'flagged_invalid', reason?: string) => {
    setBusy(true);
    try {
      await api.patch(`/admin/customer-addresses/${addressId}`, {
        verificationStatus,
        ...(reason ? { flagReason: reason } : {}),
      });
      onNotify(isHindi ? 'पता अपडेट किया गया' : `Address marked ${verificationStatus}`);
      setFlagAddrModal(null);
      setFlagAddrReason('');
      refreshCurrent();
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
      });
      onNotify(isHindi ? 'शिकायत अपडेट हो गई' : 'Complaint ticket updated');
      setComplaintModal(null);
      refreshCurrent();
    } catch (e) {
      onNotify(getApiError(e));
    } finally {
      setBusy(false);
    }
  };

  const kpis = analyticsQ.data?.kpis;
  const charts = analyticsQ.data?.charts;

  return (
    <div className="space-y-4">
      {/* Header Toolbar */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
            <Users className="w-5 h-5 text-blue-600" />
            {t(`admin:modules.${normalizedTab}`, { defaultValue: t('admin:customerMgmt.title') })}
          </h2>
          <p className="text-xs text-slate-500">{t('admin:customerMgmt.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowAnalytics((v) => !v)}>
            <BarChart3 className="w-3.5 h-3.5 mr-1.5" />
            {showAnalytics ? t('admin:customerMgmt.hideAnalytics') : t('admin:customerMgmt.analyticsToggle')}
          </Button>
          {can.exportCsv && isDirectoryTab && (
            <Button size="sm" variant="outline" onClick={handleExportCsv}>
              <Download className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:customerMgmt.exportCsv')}
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={refreshCurrent}>
            <RefreshCcw className="w-3.5 h-3.5 mr-1.5" />
            {t('admin:customerMgmt.actions.refresh')}
          </Button>
        </div>
      </Card>

      {/* Collapsible 20-KPI & 8-Chart Customer Analytics Panel */}
      {showAnalytics && (
        <div className="space-y-4">
          <Card className="p-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              {['7d', '30d', '90d', 'all'].map((p) => (
                <button
                  key={p}
                  onClick={() => setPeriod(p)}
                  className={`px-2.5 py-1 rounded-lg font-bold border ${
                    period === p ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {p.toUpperCase()}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1.5 text-xs">
              <button
                onClick={() => setView3D(true)}
                className={`px-3 py-1 rounded-lg font-bold border ${
                  view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {t('admin:customerMgmt.view3D')}
              </button>
              <button
                onClick={() => setView3D(false)}
                className={`px-3 py-1 rounded-lg font-bold border ${
                  !view3D ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {t('admin:customerMgmt.view2D')}
              </button>
            </div>
          </Card>

          {kpis && (
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-2.5">
              {[
                { label: t('admin:customerMgmt.kpis.totalCustomers'), val: kpis.totalCustomers },
                { label: t('admin:customerMgmt.kpis.activeCustomers'), val: kpis.activeCustomers },
                { label: t('admin:customerMgmt.kpis.inactiveCustomers'), val: kpis.inactiveCustomers },
                { label: t('admin:customerMgmt.kpis.blockedCustomers'), val: kpis.blockedCustomers },
                { label: t('admin:customerMgmt.kpis.pendingVerification'), val: kpis.pendingVerificationCustomers },
                { label: t('admin:customerMgmt.kpis.newToday'), val: kpis.newCustomersToday },
                { label: t('admin:customerMgmt.kpis.newThisMonth'), val: kpis.newCustomersThisMonth },
                { label: t('admin:customerMgmt.kpis.totalOrders'), val: kpis.totalCustomerOrders },
                { label: t('admin:customerMgmt.kpis.completedOrders'), val: kpis.completedOrdersCount },
                { label: t('admin:customerMgmt.kpis.cancelledOrders'), val: kpis.cancelledOrdersCount },
                { label: t('admin:customerMgmt.kpis.totalRevenue'), val: formatINR(kpis.totalCustomerRevenuePaise || 0) },
                { label: t('admin:customerMgmt.kpis.avgOrderValue'), val: formatINR(kpis.averageOrderValuePaise || 0) },
                { label: t('admin:customerMgmt.kpis.repeatRate'), val: `${kpis.repeatOrderRatePct || 0}%` },
                { label: t('admin:customerMgmt.kpis.totalPayments'), val: formatINR(kpis.totalPaymentsPaise || 0) },
                { label: t('admin:customerMgmt.kpis.failedPayments'), val: kpis.failedPaymentsCount },
                { label: t('admin:customerMgmt.kpis.totalRefunds'), val: formatINR(kpis.totalRefundsPaise || 0) },
                { label: t('admin:customerMgmt.kpis.walletBalance'), val: formatINR(kpis.totalWalletBalancePaise || 0) },
                { label: t('admin:customerMgmt.kpis.retailerCredit'), val: formatINR(kpis.retailerCreditOutstandingPaise || 0) },
                { label: t('admin:customerMgmt.kpis.lenderCredit'), val: formatINR(kpis.lenderCreditOutstandingPaise || 0) },
                { label: t('admin:customerMgmt.kpis.openComplaints'), val: `${kpis.openComplaintsCount} (${kpis.flaggedAddressesCount} addr)` },
              ].map((item, idx) => (
                <Card key={idx} className="p-3">
                  <p className="text-[11px] font-semibold text-slate-500">{item.label}</p>
                  <p className="text-lg font-black text-slate-900 mt-0.5">{item.val}</p>
                </Card>
              ))}
            </div>
          )}

          {charts && (
            <div className="grid lg:grid-cols-2 gap-4">
              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.registrationsTrend')}</h4>
                {view3D ? (
                  <Bar3DChart data={charts.registrationsTrend || []} xKey="name" series={[{ key: 'value', label: 'Customers', color: '#2563eb' }]} height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.registrationsTrend || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" fontSize={10} />
                        <YAxis fontSize={10} />
                        <Tooltip />
                        <Bar dataKey="value" fill="#2563eb" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.revenueTrend')}</h4>
                {view3D ? (
                  <Bar3DChart data={charts.revenueTrend || []} xKey="name" series={[{ key: 'value', label: 'Revenue (₹)', color: '#16a34a' }]} height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.revenueTrend || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" fontSize={10} />
                        <YAxis fontSize={10} />
                        <Tooltip />
                        <Bar dataKey="value" fill="#16a34a" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.activeVsInactive')}</h4>
                {view3D ? (
                  <DonutPie3DChart data={charts.activeVsInactive || []} nameKey="name" valueKey="value" height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={charts.activeVsInactive || []} dataKey="value" nameKey="name" outerRadius={85}>
                          {(charts.activeVsInactive || []).map((_: unknown, i: number) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.cityDistribution')}</h4>
                {view3D ? (
                  <Bar3DChart data={charts.cityDistribution || []} xKey="name" series={[{ key: 'value', label: 'Customers', color: '#7c3aed' }]} height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.cityDistribution || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" fontSize={10} />
                        <YAxis fontSize={10} />
                        <Tooltip />
                        <Bar dataKey="value" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.paymentMix')}</h4>
                {view3D ? (
                  <DonutPie3DChart data={charts.paymentMethodPreference || []} nameKey="name" valueKey="value" height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={charts.paymentMethodPreference || []} dataKey="value" nameKey="name" outerRadius={85}>
                          {(charts.paymentMethodPreference || []).map((_: unknown, i: number) => (
                            <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>

              <Card className="p-4">
                <h4 className="font-extrabold text-sm text-slate-900 mb-3">{t('admin:customerMgmt.charts.creditUtilization')}</h4>
                {view3D ? (
                  <Bar3DChart data={charts.creditUtilization || []} xKey="name" series={[{ key: 'value', label: 'INR (₹)', color: '#f59e0b' }]} height={240} />
                ) : (
                  <div className="h-[240px]">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={charts.creditUtilization || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="name" fontSize={10} />
                        <YAxis fontSize={10} />
                        <Tooltip />
                        <Bar dataKey="value" fill="#f59e0b" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                )}
              </Card>
            </div>
          )}
        </div>
      )}

      {/* Search & Filters Bar */}
      <Card className="p-3.5 flex flex-wrap items-center gap-2.5 text-xs">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            placeholder={t('admin:customerMgmt.searchPlaceholder')}
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
          />
        </div>
        {(isDirectoryTab || normalizedTab === 'cust-addresses' || normalizedTab === 'cust-orders') && (
          <>
            <input
              className="w-32 px-2.5 py-2 rounded-xl border border-slate-200"
              placeholder={t('admin:customerMgmt.allCities')}
              value={city}
              onChange={(e) => {
                setCity(e.target.value);
                setPage(1);
              }}
            />
            <input
              className="w-32 px-2.5 py-2 rounded-xl border border-slate-200"
              placeholder={t('admin:customerMgmt.pincodeFilter')}
              value={pincode}
              maxLength={6}
              onChange={(e) => {
                setPincode(e.target.value);
                setPage(1);
              }}
            />
          </>
        )}
        {isDirectoryTab && (
          <>
            <select
              className="px-2.5 py-2 rounded-xl border border-slate-200 font-semibold"
              value={hasCredit}
              onChange={(e) => setHasCredit(e.target.value)}
            >
              <option value="">{t('admin:customerMgmt.creditFilterAll')}</option>
              <option value="yes">{t('admin:customerMgmt.creditFilterYes')}</option>
              <option value="no">{t('admin:customerMgmt.creditFilterNo')}</option>
            </select>
            <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input type="date" className="px-2.5 py-2 rounded-xl border border-slate-200" value={to} onChange={(e) => setTo(e.target.value)} />
            <button
              onClick={() => setSortDir((d) => (d === 'desc' ? 'asc' : 'desc'))}
              className="px-2.5 py-2 rounded-xl border border-slate-200 font-bold"
            >
              {sortBy === 'createdAt' ? (sortDir === 'desc' ? 'Newest First' : 'Oldest First') : sortDir.toUpperCase()}
            </button>
          </>
        )}
        {!isDirectoryTab && normalizedTab !== 'cust-credit' && (
          <select
            className="px-2.5 py-2 rounded-xl border border-slate-200 font-semibold"
            value={subFilterStatus}
            onChange={(e) => {
              setSubFilterStatus(e.target.value);
              setPage(1);
            }}
          >
            <option value="all">{t('admin:customerMgmt.allStatuses')}</option>
            {normalizedTab === 'cust-addresses' && (
              <>
                <option value="unverified">Unverified</option>
                <option value="verified">Verified</option>
                <option value="flagged_invalid">Flagged Invalid</option>
              </>
            )}
            {normalizedTab === 'cust-orders' &&
              ['pending', 'confirmed', 'packed', 'out_for_delivery', 'delivered', 'cancelled'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            {normalizedTab === 'cust-payments' &&
              ['initiated', 'pending', 'verified', 'failed', 'refunded'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
            {normalizedTab === 'cust-complaints' &&
              ['open', 'pending', 'assigned', 'in_progress', 'escalated', 'resolved', 'closed'].map((s) => (
                <option key={s} value={s}>{s}</option>
              ))}
          </select>
        )}
      </Card>

      {/* DIRECTORY VIEWS: All / Active / Inactive / Blocked / Pending Verification */}
      {isDirectoryTab && (
        <Card className="p-4">
          {customersQ.isLoading ? (
            <p className="py-10 text-center text-xs font-semibold text-slate-500">{t('admin:customerMgmt.loading')}</p>
          ) : !(customersQ.data?.items?.length) ? (
            <div className="py-10 text-center space-y-1">
              <p className="text-sm font-bold text-slate-700">{t('admin:customerMgmt.emptyTitle')}</p>
              <p className="text-xs text-slate-500">{t('admin:customerMgmt.emptyDesc')}</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.customerId')}</th>
                    <th className="py-2 pr-3 cursor-pointer" onClick={() => setSortBy('fullName')}>{t('admin:customerMgmt.columns.name')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.mobile')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.location')}</th>
                    <th className="py-2 pr-3 cursor-pointer" onClick={() => setSortBy('createdAt')}>{t('admin:customerMgmt.columns.registered')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.verification')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.status')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.orders')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.purchases')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.outstanding')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.wallet')}</th>
                    <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {customersQ.data.items.map((c: {
                    _id: string;
                    customerCode: string;
                    fullName: string;
                    mobile: string;
                    email?: string;
                    city: string;
                    pincode: string;
                    createdAt: string;
                    verificationStatus: string;
                    status: string;
                    totalOrders: number;
                    totalPurchasesPaise: number;
                    outstandingBalancePaise: number;
                    walletBalancePaise: number;
                    lastActiveAt: string;
                  }) => (
                    <tr key={c._id} className="border-b border-slate-100 hover:bg-blue-50/30">
                      <td className="py-2.5 pr-3 font-mono font-bold text-slate-700">{c.customerCode}</td>
                      <td className="py-2.5 pr-3">
                        <button onClick={() => openProfile(c._id)} className="font-extrabold text-blue-700 hover:underline text-left">
                          {c.fullName}
                        </button>
                        {c.email && <p className="text-[11px] text-slate-400">{c.email}</p>}
                      </td>
                      <td className="py-2.5 pr-3 font-mono">{c.mobile}</td>
                      <td className="py-2.5 pr-3">{c.city} ({c.pincode})</td>
                      <td className="py-2.5 pr-3 text-slate-500">{formatDateIST(c.createdAt)}</td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={statusTone(c.verificationStatus)}>
                          {t(`admin:customerMgmt.statuses.${c.verificationStatus}`, { defaultValue: c.verificationStatus })}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3">
                        <Badge tone={statusTone(c.status)}>
                          {t(`admin:customerMgmt.statuses.${c.status}`, { defaultValue: c.status })}
                        </Badge>
                      </td>
                      <td className="py-2.5 pr-3 font-bold">{c.totalOrders}</td>
                      <td className="py-2.5 pr-3 font-bold">{formatINR(c.totalPurchasesPaise)}</td>
                      <td className="py-2.5 pr-3 font-bold text-amber-700">{formatINR(c.outstandingBalancePaise)}</td>
                      <td className="py-2.5 pr-3 font-bold text-emerald-700">{formatINR(c.walletBalancePaise)}</td>
                      <td className="py-2.5 text-right whitespace-nowrap space-x-1">
                        <Button size="sm" variant="outline" onClick={() => openProfile(c._id)}>
                          <Eye className="w-3.5 h-3.5 mr-1" />
                          {t('admin:customerMgmt.actions.viewProfile')}
                        </Button>
                        {can.verify && (normalizedTab === 'cust-pending-verification' || c.verificationStatus !== 'approved') && (
                          <Button size="sm" onClick={() => setVerifyModal({ customerId: c._id, name: c.fullName })}>
                            <UserCheck className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {can.block && c.status !== 'blocked' && (
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={() => setStatusModal({ customerId: c._id, name: c.fullName, status: 'blocked' })}
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </Button>
                        )}
                        {can.unblock && (c.status === 'blocked' || c.status === 'suspended' || c.status === 'inactive') && (
                          <Button
                            size="sm"
                            onClick={() => setStatusModal({ customerId: c._id, name: c.fullName, status: 'active' })}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {customersQ.data?.total > 15 && (
            <div className="flex items-center justify-between pt-3 text-xs text-slate-600">
              <span>Total: {customersQ.data.total}</span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                <span className="px-2 py-1 font-bold">Page {page}</span>
                <Button size="sm" variant="outline" disabled={page * 15 >= customersQ.data.total} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* CUSTOMER ADDRESSES */}
      {normalizedTab === 'cust-addresses' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.address')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.location')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.serviceable')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.verification')}</th>
                  <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {(addressesQ.data?.items || []).map((a: {
                  _id: string;
                  userId: string;
                  customerName: string;
                  customerCode: string;
                  label: string;
                  addressType: string;
                  line1: string;
                  city: string;
                  state: string;
                  pincode: string;
                  isDefault: boolean;
                  locationServiceable: boolean | null;
                  verificationStatus?: string;
                }) => (
                  <tr key={a._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3">
                      <button onClick={() => openProfile(a.userId)} className="font-bold text-blue-700 hover:underline">
                        {a.customerName}
                      </button>
                      <p className="text-[10px] font-mono text-slate-400">{a.customerCode}</p>
                    </td>
                    <td className="py-2.5 pr-3">
                      <span className="font-semibold">{a.line1}</span>
                      <span className="ml-1.5 text-[11px] text-slate-500">({a.addressType})</span>
                    </td>
                    <td className="py-2.5 pr-3">{a.city}, {a.state} — {a.pincode}</td>
                    <td className="py-2.5 pr-3">
                      {a.locationServiceable === true ? <Badge tone="green">Serviceable</Badge> : a.locationServiceable === false ? <Badge tone="red">Unserviceable</Badge> : <Badge tone="slate">Unmapped</Badge>}
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={statusTone(a.verificationStatus || 'unverified')}>{a.verificationStatus || 'unverified'}</Badge>
                    </td>
                    <td className="py-2.5 text-right space-x-1">
                      {can.addresses && a.verificationStatus !== 'verified' && (
                        <Button size="sm" variant="outline" onClick={() => handleAddressAction(a._id, 'verified')}>
                          <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                          {t('admin:customerMgmt.actions.verifyAddress')}
                        </Button>
                      )}
                      {can.addresses && a.verificationStatus !== 'flagged_invalid' && (
                        <Button size="sm" variant="danger" onClick={() => setFlagAddrModal({ id: a._id, line1: a.line1 })}>
                          <AlertTriangle className="w-3.5 h-3.5" />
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

      {/* CUSTOMER ORDERS */}
      {normalizedTab === 'cust-orders' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.orderNumber')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.store')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentMode')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.deliveryStatus')}</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {(ordersQ.data?.items || []).map((o: {
                  _id: string;
                  orderNumber: string;
                  buyerId: string;
                  customerName: string;
                  sellerName: string;
                  totalPaise: number;
                  paymentMode: string;
                  paymentStatus: string;
                  status: string;
                  deliveryPartnerName?: string;
                  createdAt: string;
                }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono font-bold text-blue-700">{o.orderNumber}</td>
                    <td className="py-2.5 pr-3">
                      <button onClick={() => openProfile(o.buyerId)} className="font-bold text-slate-800 hover:text-blue-700">
                        {o.customerName}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">{o.sellerName}</td>
                    <td className="py-2.5 pr-3 font-bold">{formatINR(o.totalPaise)}</td>
                    <td className="py-2.5 pr-3 uppercase">{o.paymentMode} ({o.paymentStatus})</td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={statusTone(o.status)}>{o.status}</Badge>
                      {o.deliveryPartnerName && <p className="text-[10px] text-slate-500">{o.deliveryPartnerName}</p>}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-500">{formatDateIST(o.createdAt)}</td>
                    <td className="py-2.5 text-right">
                      <Button size="sm" variant="outline" onClick={() => navigate(`/admin/records/order/${o._id}?from=cust-orders`)}>
                        <ShoppingBag className="w-3.5 h-3.5 mr-1" /> View
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* CUSTOMER PAYMENTS */}
      {normalizedTab === 'cust-payments' && (
        <div className="space-y-4">
          {paymentsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-3"><p className="text-[11px] text-slate-500">{t('admin:customerMgmt.kpis.totalPayments')}</p><p className="text-lg font-black text-emerald-700">{formatINR(paymentsQ.data.summary.totalCollectedPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">{t('admin:customerMgmt.kpis.failedPayments')}</p><p className="text-lg font-black text-rose-700">{paymentsQ.data.summary.failedCount || 0} ({formatINR(paymentsQ.data.summary.failedPaise || 0)})</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Pending Payments</p><p className="text-lg font-black text-amber-700">{paymentsQ.data.summary.pendingCount || 0}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">{t('admin:customerMgmt.kpis.totalRefunds')}</p><p className="text-lg font-black text-blue-700">{formatINR(paymentsQ.data.summary.refundedPaise || 0)}</p></Card>
            </div>
          )}
          <Card className="p-4">
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentRef')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.orderNumber')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentMode')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.paymentStatus')}</th>
                    <th className="py-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {(paymentsQ.data?.items || []).map((p: {
                    _id: string;
                    paymentRef: string;
                    orderNumber: string;
                    payerId: string;
                    customerName: string;
                    mode: string;
                    amountPaise: number;
                    status: string;
                    createdAt: string;
                  }) => (
                    <tr key={p._id} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3 font-mono font-bold"><CreditCard className="w-3 h-3 inline mr-1 text-blue-600" />{p.paymentRef}</td>
                      <td className="py-2.5 pr-3 font-mono">{p.orderNumber}</td>
                      <td className="py-2.5 pr-3"><button onClick={() => openProfile(p.payerId)} className="font-bold text-blue-700 hover:underline">{p.customerName}</button></td>
                      <td className="py-2.5 pr-3 uppercase">{p.mode}</td>
                      <td className="py-2.5 pr-3 font-bold">{formatINR(p.amountPaise)}</td>
                      <td className="py-2.5 pr-3"><Badge tone={statusTone(p.status)}>{p.status}</Badge></td>
                      <td className="py-2.5 text-slate-500">{formatDateIST(p.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* CUSTOMER WALLET */}
      {normalizedTab === 'cust-wallet' && (
        <div className="space-y-4">
          <Card className="p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3 flex items-center gap-2">
              <Wallet className="w-4 h-4 text-emerald-600" />
              Customer Wallet Balances
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.wallet')}</th>
                    <th className="py-2 pr-3">Total Credited</th>
                    <th className="py-2 pr-3">Total Debited</th>
                    <th className="py-2 pr-3">Cashback / Referral</th>
                    <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(walletsQ.data?.wallets || []).map((w: {
                    customerId: string;
                    customerCode: string;
                    fullName: string;
                    balancePaise: number;
                    totalCreditedPaise: number;
                    totalDebitedPaise: number;
                    cashbackPaise: number;
                  }) => (
                    <tr key={w.customerId} className="border-b border-slate-100">
                      <td className="py-2.5 pr-3"><button onClick={() => openProfile(w.customerId)} className="font-bold text-blue-700 hover:underline">{w.fullName}</button> <span className="text-[10px] font-mono text-slate-400">{w.customerCode}</span></td>
                      <td className="py-2.5 pr-3 font-black text-emerald-700">{formatINR(w.balancePaise)}</td>
                      <td className="py-2.5 pr-3">{formatINR(w.totalCreditedPaise)}</td>
                      <td className="py-2.5 pr-3">{formatINR(w.totalDebitedPaise)}</td>
                      <td className="py-2.5 pr-3">{formatINR(w.cashbackPaise)}</td>
                      <td className="py-2.5 text-right">
                        {can.manageWallet && (
                          <Button size="sm" onClick={() => setWalletModal({ customerId: w.customerId, name: w.fullName })}>
                            {t('admin:customerMgmt.actions.adjustWallet')}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Recent Immutable Wallet Transactions</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500 text-left">
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.txRef')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.txType')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.amount')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.balanceAfter')}</th>
                    <th className="py-2 pr-3">{t('admin:customerMgmt.columns.reason')}</th>
                    <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                  </tr>
                </thead>
                <tbody>
                  {(walletsQ.data?.transactions || []).map((tx: {
                    _id: string;
                    reference: string;
                    customerName: string;
                    type: string;
                    amountPaise: number;
                    balanceAfterPaise: number;
                    reason?: string;
                    description: string;
                    status?: string;
                    isReversal?: boolean;
                  }) => (
                    <tr key={tx._id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono font-bold">{tx.reference}</td>
                      <td className="py-2 pr-3 font-semibold">{tx.customerName}</td>
                      <td className="py-2 pr-3 uppercase">{tx.type}</td>
                      <td className="py-2 pr-3 font-bold">{formatINR(tx.amountPaise)}</td>
                      <td className="py-2 pr-3">{formatINR(tx.balanceAfterPaise || 0)}</td>
                      <td className="py-2 pr-3">{tx.reason || tx.description}</td>
                      <td className="py-2 text-right">
                        {can.manageWallet && !tx.isReversal && tx.status !== 'reversed' ? (
                          <Button size="sm" variant="outline" onClick={() => setReverseModal({ txId: tx._id, reference: tx.reference, amountPaise: tx.amountPaise })}>
                            <RotateCcw className="w-3 h-3 mr-1" />{t('admin:customerMgmt.actions.reverseTxn')}
                          </Button>
                        ) : (
                          <Badge tone={statusTone(tx.status || 'completed')}>{tx.status || 'completed'}</Badge>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* CUSTOMER CREDIT (STRICTLY SEPARATED RETAILER KHATA VS LENDER) */}
      {normalizedTab === 'cust-credit' && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
            {t('admin:customerMgmt.banners.creditIsolation')}
          </div>
          {creditsQ.data?.summary && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <Card className="p-3"><p className="text-[11px] text-slate-500">Retailer Khata Accounts</p><p className="text-lg font-black">{creditsQ.data.summary.retailerCreditAccounts}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">{t('admin:customerMgmt.kpis.retailerCredit')}</p><p className="text-lg font-black text-amber-700">{formatINR(creditsQ.data.summary.retailerTotalOutstandingPaise || 0)}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">Regulated Lender Accounts</p><p className="text-lg font-black">{creditsQ.data.summary.lenderApplicationsCount}</p></Card>
              <Card className="p-3"><p className="text-[11px] text-slate-500">{t('admin:customerMgmt.kpis.lenderCredit')}</p><p className="text-lg font-black text-indigo-700">{formatINR(creditsQ.data.summary.lenderTotalOutstandingPaise || 0)}</p></Card>
            </div>
          )}

          <div className="flex gap-2">
            <Button size="sm" variant={creditViewTab === 'retailer' ? 'primary' : 'outline'} onClick={() => setCreditViewTab('retailer')}>
              <Store className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:customerMgmt.sections.retailerCredit')}
            </Button>
            <Button size="sm" variant={creditViewTab === 'lender' ? 'primary' : 'outline'} onClick={() => setCreditViewTab('lender')}>
              <Landmark className="w-3.5 h-3.5 mr-1.5" />
              {t('admin:customerMgmt.sections.lenderCredit')}
            </Button>
          </div>

          {creditViewTab === 'retailer' ? (
            <Card className="p-4">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.shopName')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.creditLimit')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.outstanding')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.available')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.dueDate')}</th>
                      <th className="py-2">{t('admin:customerMgmt.columns.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(creditsQ.data?.retailerCredits || []).map((r: {
                      _id: string;
                      customerId: string;
                      customerName: string;
                      shopName: string;
                      creditLimitPaise: number;
                      outstandingPaise: number;
                      availableCreditPaise: number;
                      nextDueDate?: string;
                      isOverdue?: boolean;
                      status: string;
                    }) => (
                      <tr key={r._id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3"><button onClick={() => openProfile(r.customerId)} className="font-bold text-blue-700 hover:underline">{r.customerName}</button></td>
                        <td className="py-2.5 pr-3 font-semibold">{r.shopName}</td>
                        <td className="py-2.5 pr-3">{formatINR(r.creditLimitPaise)}</td>
                        <td className="py-2.5 pr-3 font-bold text-rose-700">{formatINR(r.outstandingPaise)}</td>
                        <td className="py-2.5 pr-3 text-emerald-700">{formatINR(r.availableCreditPaise)}</td>
                        <td className="py-2.5 pr-3">{r.nextDueDate ? formatDateIST(r.nextDueDate) : '—'} {r.isOverdue && <Badge tone="red">OVERDUE</Badge>}</td>
                        <td className="py-2.5"><Badge tone={statusTone(r.status)}>{r.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          ) : (
            <Card className="p-4 border-indigo-200">
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500 text-left">
                      <th className="py-2 pr-3">Application #</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                      <th className="py-2 pr-3">Lender</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.creditLimit')}</th>
                      <th className="py-2 pr-3">{t('admin:customerMgmt.columns.outstanding')}</th>
                      <th className="py-2">{t('admin:customerMgmt.columns.status')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(creditsQ.data?.lenderCredits || []).map((l: {
                      _id: string;
                      applicationNumber: string;
                      customerId: string;
                      customerName: string;
                      lenderCode: string;
                      approvedLimitPaise: number;
                      outstandingPaise: number;
                      status: string;
                    }) => (
                      <tr key={l._id} className="border-b border-slate-100">
                        <td className="py-2.5 pr-3 font-mono font-bold">{l.applicationNumber}</td>
                        <td className="py-2.5 pr-3"><button onClick={() => openProfile(l.customerId)} className="font-bold text-blue-700 hover:underline">{l.customerName}</button></td>
                        <td className="py-2.5 pr-3 uppercase font-semibold">{l.lenderCode}</td>
                        <td className="py-2.5 pr-3">{formatINR(l.approvedLimitPaise)}</td>
                        <td className="py-2.5 pr-3 font-bold text-indigo-700">{formatINR(l.outstandingPaise)}</td>
                        <td className="py-2.5"><Badge tone={statusTone(l.status)}>{l.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* CUSTOMER COMPLAINTS */}
      {normalizedTab === 'cust-complaints' && (
        <Card className="p-4">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500 text-left">
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.ticketNumber')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.name')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.subject')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.category')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.priority')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.assignedTo')}</th>
                  <th className="py-2 pr-3">{t('admin:customerMgmt.columns.status')}</th>
                  <th className="py-2 text-right">{t('admin:customerMgmt.columns.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {(complaintsQ.data?.items || []).map((c: {
                  _id: string;
                  ticketNumber: string;
                  userId: string;
                  customerName: string;
                  subject: string;
                  category: string;
                  priority?: string;
                  assignedTo?: { _id?: string; fullName?: string };
                  status: string;
                }) => (
                  <tr key={c._id} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-mono font-bold text-blue-700">{c.ticketNumber}</td>
                    <td className="py-2.5 pr-3"><button onClick={() => openProfile(c.userId)} className="font-bold text-slate-800 hover:text-blue-700">{c.customerName}</button></td>
                    <td className="py-2.5 pr-3 font-semibold">{c.subject}</td>
                    <td className="py-2.5 pr-3">{c.category}</td>
                    <td className="py-2.5 pr-3"><Badge tone={c.priority === 'urgent' || c.priority === 'high' ? 'red' : 'slate'}>{c.priority || 'medium'}</Badge></td>
                    <td className="py-2.5 pr-3">{c.assignedTo?.fullName || 'Unassigned'}</td>
                    <td className="py-2.5 pr-3"><Badge tone={statusTone(c.status)}>{c.status}</Badge></td>
                    <td className="py-2.5 text-right">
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
                            });
                          }}
                        >
                          <MessageSquareWarning className="w-3.5 h-3.5 mr-1" />
                          {t('admin:customerMgmt.actions.manageComplaint')}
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

      {/* MODALS */}
      {statusModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.blockTitle')} — {statusModal.name}</h3>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={3}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={statusReason}
              onChange={(e) => setStatusReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setStatusModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitStatusChange}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {verifyModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.verifyTitle')} — {verifyModal.name}</h3>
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
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={verifyReason}
              onChange={(e) => setVerifyReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setVerifyModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitVerify}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {walletModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.walletTitle')} — {walletModal.name}</h3>
            <select
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs font-semibold"
              value={walletType}
              onChange={(e) => setWalletType(e.target.value as 'credit' | 'debit' | 'refund' | 'cashback')}
            >
              <option value="credit">Credit (+)</option>
              <option value="refund">Refund Credit (+)</option>
              <option value="cashback">Cashback (+)</option>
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
              <Button variant="outline" size="sm" onClick={() => setWalletModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" disabled={busy} onClick={submitWalletAdjust}>{t('admin:customerMgmt.modals.submit')}</Button>
            </div>
          </Card>
        </div>
      )}

      {reverseModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.reverseTitle')}: {reverseModal.reference}</h3>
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

      {flagAddrModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.flagAddressTitle')}</h3>
            <textarea
              className="w-full rounded-xl border border-slate-200 p-2.5 text-xs"
              rows={2}
              placeholder={t('admin:customerMgmt.modals.reasonLabel')}
              value={flagAddrReason}
              onChange={(e) => setFlagAddrReason(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => setFlagAddrModal(null)}>{t('admin:customerMgmt.modals.cancel')}</Button>
              <Button size="sm" variant="danger" disabled={busy} onClick={() => handleAddressAction(flagAddrModal.id, 'flagged_invalid', flagAddrReason)}>
                {t('admin:customerMgmt.actions.flagInvalid')}
              </Button>
            </div>
          </Card>
        </div>
      )}

      {complaintModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-lg p-5 space-y-3">
            <h3 className="font-extrabold text-slate-900">{t('admin:customerMgmt.modals.complaintTitle')} — {String(complaintModal.ticketNumber)}</h3>
            <div className="grid grid-cols-3 gap-2">
              <select
                className="rounded-xl border border-slate-200 p-2 text-xs font-semibold"
                value={complaintForm.status}
                onChange={(e) => setComplaintForm({ ...complaintForm, status: e.target.value })}
              >
                {['open', 'pending', 'under_review', 'assigned', 'in_progress', 'escalated', 'resolved', 'rejected', 'closed'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                className="rounded-xl border border-slate-200 p-2 text-xs font-semibold"
                value={complaintForm.priority}
                onChange={(e) => setComplaintForm({ ...complaintForm, priority: e.target.value })}
              >
                {['low', 'medium', 'high', 'urgent'].map((p) => (
                  <option key={p} value={p}>{p}</option>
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
