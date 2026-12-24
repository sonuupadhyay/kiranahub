import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Ban,
  CheckCircle2,
  CreditCard,
  Download,
  FileSpreadsheet,
  FileText,
  History,
  Landmark,
  Package,
  RefreshCcw,
  Search,
  Settings,
  ShieldCheck,
  Tag,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export type RetailerSubmenuMode =
  | 'retailers_dashboard'
  | 'retailers_all'
  | 'retailers_requests'
  | 'retailers_pending'
  | 'retailers_approved'
  | 'retailers_active'
  | 'retailers_inactive'
  | 'retailers_blocked'
  | 'retailers_profiles'
  | 'retailers_price_lists'
  | 'retailers_credit'
  | 'retailers_purchases'
  | 'retailers_payments'
  | 'retailers_orders'
  | 'retailers_activity'
  | 'retailers_settings';

const SUBMENU_TABS: Array<{ id: RetailerSubmenuMode; en: string; hi: string }> = [
  { id: 'retailers_dashboard', en: 'Retailer Dashboard', hi: 'खुदरा डैशबोर्ड' },
  { id: 'retailers_all', en: 'All Retailers', hi: 'सभी खुदरा विक्रेता' },
  { id: 'retailers_requests', en: 'New Requests', hi: 'नए अनुरोध' },
  { id: 'retailers_pending', en: 'Pending Approval', hi: 'लंबित अनुमोदन' },
  { id: 'retailers_approved', en: 'Approved', hi: 'स्वीकृत' },
  { id: 'retailers_active', en: 'Active', hi: 'सक्रिय' },
  { id: 'retailers_inactive', en: 'Inactive', hi: 'निष्क्रिय' },
  { id: 'retailers_blocked', en: 'Blocked', hi: 'ब्लॉक' },
  { id: 'retailers_profiles', en: 'Retailer Profiles', hi: 'खुदरा विक्रेता प्रोफ़ाइल' },
  { id: 'retailers_price_lists', en: 'Price Lists', hi: 'मूल्य सूची' },
  { id: 'retailers_credit', en: 'Credit Management', hi: 'क्रेडिट प्रबंधन' },
  { id: 'retailers_purchases', en: 'Purchase History', hi: 'खरीद इतिहास' },
  { id: 'retailers_payments', en: 'Payment History', hi: 'भुगतान इतिहास' },
  { id: 'retailers_orders', en: 'Order History', hi: 'ऑर्डर इतिहास' },
  { id: 'retailers_activity', en: 'Retailer Activity', hi: 'गतिविधि' },
  { id: 'retailers_settings', en: 'Retailer Settings', hi: 'सेटिंग्स' },
];

export function WholesalerRetailersModule({
  mode = 'retailers_dashboard',
  initialStatus,
  initialSearch,
  initialSelectedId,
  onNavigateTab,
  notify,
}: {
  mode?: RetailerSubmenuMode;
  initialStatus?: string;
  initialSearch?: string;
  initialSelectedId?: string;
  onNavigateTab?: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [tab, setTab] = useState<RetailerSubmenuMode>(mode);
  useEffect(() => {
    setTab(mode);
  }, [mode]);

  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId || null);
  const [search, setSearch] = useState(initialSearch || '');
  const [statusFilter, setStatusFilter] = useState(initialStatus || 'all');
  const [cityFilter, setCityFilter] = useState('');
  const [pincodeFilter, setPincodeFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('purchase_desc');
  const [page, setPage] = useState(1);
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [recentOnly, setRecentOnly] = useState(false);
  const [payStatusFilter, setPayStatusFilter] = useState('all');
  const [ordStatusFilter, setOrdStatusFilter] = useState('all');
  const [actFilter, setActFilter] = useState('all');
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (initialStatus !== undefined) setStatusFilter(initialStatus);
    if (initialSearch !== undefined) setSearch(initialSearch);
    if (initialSelectedId) setSelectedId(initialSelectedId);
  }, [initialStatus, initialSearch, initialSelectedId]);

  const effectiveStatus =
    tab === 'retailers_pending'
      ? 'pending'
      : tab === 'retailers_approved'
        ? 'approved'
        : tab === 'retailers_active'
          ? 'active'
          : tab === 'retailers_inactive'
            ? 'inactive'
            : tab === 'retailers_blocked'
              ? 'blocked'
              : statusFilter;

  const listParams = new URLSearchParams({
    status: effectiveStatus,
    sortBy,
    page: String(page),
    limit: '25',
  });
  if (search.trim()) listParams.set('search', search.trim());
  if (cityFilter) listParams.set('city', cityFilter);
  if (pincodeFilter) listParams.set('pincode', pincodeFilter);
  if (fromDate) listParams.set('from', fromDate);
  if (toDate) listParams.set('to', toDate);
  if (overdueOnly) listParams.set('overdue', 'true');
  if (recentOnly) listParams.set('recent', 'true');

  const { data: crmData, isLoading, refetch } = useQuery({
    queryKey: ['ws-retailers', listParams.toString()],
    queryFn: async () => (await api.get(`/wholesaler/retailers?${listParams.toString()}`)).data.data,
  });

  const { data: reqQueue = [] } = useQuery({
    queryKey: ['ws-retailers-requests', search],
    queryFn: async () =>
      (await api.get('/wholesaler/retailers/requests', { params: { ...(search.trim() ? { search: search.trim() } : {}) } })).data.data,
    enabled: tab === 'retailers_requests' || tab === 'retailers_pending',
  });

  const { data: detail } = useQuery({
    queryKey: ['ws-retailers-detail', selectedId],
    queryFn: async () => (await api.get(`/wholesaler/retailers/${selectedId}`)).data.data,
    enabled: Boolean(selectedId),
  });

  const { data: products = [] } = useQuery({
    queryKey: ['ws-erp-products'],
    queryFn: async () => (await api.get('/wholesalers/erp/products')).data.data,
  });

  const { data: priceListsData } = useQuery({
    queryKey: ['ws-retailers-price-lists'],
    queryFn: async () => (await api.get('/wholesaler/retailers/price-lists')).data.data,
    enabled: tab === 'retailers_price_lists',
  });

  const { data: creditData } = useQuery({
    queryKey: ['ws-retailers-credit'],
    queryFn: async () => (await api.get('/wholesaler/retailers/credit')).data.data,
    enabled: tab === 'retailers_credit',
  });

  const { data: purchasesList = [] } = useQuery({
    queryKey: ['ws-retailers-purchases', search, ordStatusFilter],
    queryFn: async () =>
      (
        await api.get('/wholesaler/retailers/purchases', {
          params: {
            ...(search.trim() ? { search: search.trim() } : {}),
            ...(ordStatusFilter !== 'all' ? { status: ordStatusFilter } : {}),
          },
        })
      ).data.data,
    enabled: tab === 'retailers_purchases',
  });

  const { data: paymentsList = [] } = useQuery({
    queryKey: ['ws-retailers-payments', payStatusFilter],
    queryFn: async () =>
      (await api.get('/wholesaler/retailers/payments', { params: { status: payStatusFilter } })).data.data,
    enabled: tab === 'retailers_payments',
  });

  const { data: ordersList = [] } = useQuery({
    queryKey: ['ws-retailers-orders', ordStatusFilter],
    queryFn: async () =>
      (await api.get('/wholesaler/retailers/orders', { params: { status: ordStatusFilter } })).data.data,
    enabled: tab === 'retailers_orders',
  });

  const { data: activityList = [] } = useQuery({
    queryKey: ['ws-retailers-activity', actFilter],
    queryFn: async () =>
      (await api.get('/wholesaler/retailers/activity', { params: { eventType: actFilter } })).data.data,
    enabled: tab === 'retailers_activity',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['ws-retailers-settings'],
    queryFn: async () => (await api.get('/wholesaler/retailers/settings')).data.data,
    enabled: tab === 'retailers_settings',
  });

  const [creditForm, setCreditForm] = useState({
    retailerId: '',
    limitRupees: '50000',
    durationDays: '30',
    expiresAt: '',
    reason: '',
    enableCredit: true,
  });

  const [priceForm, setPriceForm] = useState({
    retailerId: '',
    productId: '',
    priceListName: '',
    unitPriceRupees: '',
    minOrderQty: '1',
    effectiveFrom: '',
    effectiveTo: '',
  });

  const [settingsForm, setSettingsForm] = useState({
    requireRetailerApproval: false,
    autoActivateOnApprove: true,
    requireCreditApproval: false,
    defaultCreditDays: '30',
    restrictOrderingWhenInactive: true,
    maskRetailerGstinForStaff: false,
  });

  useEffect(() => {
    if (settingsData) {
      setSettingsForm({
        requireRetailerApproval: Boolean(settingsData.requireRetailerApproval),
        autoActivateOnApprove: settingsData.autoActivateOnApprove !== false,
        requireCreditApproval: Boolean(settingsData.requireCreditApproval),
        defaultCreditDays: String(settingsData.defaultCreditDays ?? 30),
        restrictOrderingWhenInactive: settingsData.restrictOrderingWhenInactive !== false,
        maskRetailerGstinForStaff: Boolean(settingsData.maskRetailerGstinForStaff),
      });
    }
  }, [settingsData]);

  const kpis = crmData?.kpis || {};
  const retailers = crmData?.items || [];
  const cities = crmData?.cities || [];

  const switchSubTab = (next: RetailerSubmenuMode, opts?: { status?: string; overdue?: boolean; recent?: boolean }) => {
    setOverdueOnly(Boolean(opts?.overdue));
    setRecentOnly(Boolean(opts?.recent));
    if (opts?.status !== undefined) setStatusFilter(opts.status);
    setTab(next);
    if (onNavigateTab) onNavigateTab(next);
  };

  const invalidateAllCrm = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['ws-retailers'] }),
      qc.invalidateQueries({ queryKey: ['ws-retailers-requests'] }),
      qc.invalidateQueries({ queryKey: ['ws-retailers-detail'] }),
      qc.invalidateQueries({ queryKey: ['ws-retailers-price-lists'] }),
      qc.invalidateQueries({ queryKey: ['ws-retailers-credit'] }),
      qc.invalidateQueries({ queryKey: ['ws-retailers-activity'] }),
      qc.invalidateQueries({ queryKey: ['ws-erp-retailers'] }),
      qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] }),
    ]);
  };

  const downloadExport = async (path: string, filename: string) => {
    try {
      const res = await fetch(`${api.defaults.baseURL}${path}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleStatusChange = async (id: string, status: 'approved' | 'rejected' | 'active' | 'inactive' | 'blocked', defaultReason?: string) => {
    const reason = reasonDrafts[id]?.trim() || defaultReason || '';
    if ((status === 'blocked' || status === 'rejected') && reason.length < 3) {
      notify(isHindi ? 'कृपया कम से कम 3 अक्षरों का कारण दर्ज करें' : 'Please enter a valid reason (at least 3 characters)');
      return;
    }
    try {
      await api.patch(`/wholesaler/retailers/${id}/status`, { status, reason });
      await invalidateAllCrm();
      notify(isHindi ? `खुदरा स्थिति "${status}" अपडेट हुई` : `Retailer status updated to ${status}`);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Top 16-Submenu Navigation Strip */}
      <Card className="p-3">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              onClick={() => switchSubTab(tItem.id)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all ${
                tab === tItem.id ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {isHindi ? tItem.hi : tItem.en}
            </button>
          ))}
        </div>
      </Card>

      {/* 1. RETAILER DASHBOARD */}
      {tab === 'retailers_dashboard' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex flex-wrap gap-2">
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="all">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
                <option value="pending">Pending</option>
                <option value="approved">Approved</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="blocked">Blocked</option>
              </select>
              <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी शहर' : 'All Cities'}</option>
                {cities.map((c: string) => <option key={c} value={c}>{c}</option>)}
              </select>
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2 border rounded-xl" />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2 border rounded-xl" />
            </div>
            <Button size="sm" variant="secondary" onClick={() => refetch()}>
              <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'रीफ़्रेश' : 'Refresh'}
            </Button>
          </Card>

          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { title: isHindi ? 'कुल खुदरा विक्रेता' : 'Total Retailers', val: kpis.totalRetailers ?? 0, target: 'retailers_all' as const, opts: { status: 'all' } },
              { title: isHindi ? 'नए अनुरोध' : 'New Requests', val: kpis.newRetailerRequests ?? 0, target: 'retailers_requests' as const, tone: 'blue' as const },
              { title: isHindi ? 'लंबित अनुमोदन' : 'Pending Approval', val: kpis.pendingApproval ?? 0, target: 'retailers_pending' as const, tone: 'amber' as const },
              { title: isHindi ? 'स्वीकृत खुदरा' : 'Approved Retailers', val: kpis.approvedRetailers ?? 0, target: 'retailers_approved' as const },
              { title: isHindi ? 'सक्रिय खुदरा' : 'Active Retailers', val: kpis.activeRetailers ?? 0, target: 'retailers_active' as const, tone: 'green' as const },
              { title: isHindi ? 'निष्क्रिय खुदरा' : 'Inactive Retailers', val: kpis.inactiveRetailers ?? 0, target: 'retailers_inactive' as const },
              { title: isHindi ? 'ब्लॉक खुदरा' : 'Blocked Retailers', val: kpis.blockedRetailers ?? 0, target: 'retailers_blocked' as const, tone: 'red' as const },
              { title: isHindi ? 'कुल खरीद मूल्य' : 'Total Purchase Value', val: formatINR(kpis.totalPurchaseValuePaise ?? 0), target: 'retailers_purchases' as const },
              { title: isHindi ? 'कुल बकाया क्रेडिट' : 'Total Outstanding Credit', val: formatINR(kpis.totalOutstandingCreditPaise ?? 0), target: 'retailers_credit' as const, tone: 'amber' as const },
              { title: isHindi ? 'आवंटित क्रेडिट सीमा' : 'Total Credit Assigned', val: formatINR(kpis.totalCreditLimitAssignedPaise ?? 0), target: 'retailers_credit' as const },
              { title: isHindi ? 'उपयोग किया गया क्रेडिट' : 'Total Credit Utilized', val: formatINR(kpis.totalCreditUtilizedPaise ?? 0), target: 'retailers_credit' as const },
              { title: isHindi ? 'प्राप्त भुगतान' : 'Total Payments Received', val: formatINR(kpis.totalPaymentsReceivedPaise ?? 0), target: 'retailers_payments' as const, tone: 'green' as const },
              { title: isHindi ? 'बकाया ओवरड्यू' : 'Overdue Retailers', val: kpis.retailersWithOverduePayments ?? 0, target: 'retailers_all' as const, opts: { status: 'all', overdue: true }, tone: 'red' as const },
              { title: isHindi ? 'हालिया ऑर्डर खरीदार' : 'Recent Order Retailers', val: kpis.retailersWithRecentOrders ?? 0, target: 'retailers_all' as const, opts: { status: 'all', recent: true } },
            ].map((k) => (
              <button
                key={k.title}
                type="button"
                onClick={() => switchSubTab(k.target, k.opts)}
                className="text-left p-4 rounded-2xl border border-slate-200 bg-white hover:border-blue-400 hover:shadow-md transition"
              >
                <div className="text-[11px] font-bold text-slate-500">{k.title}</div>
                <div className="text-xl font-black text-slate-900 mt-1 tabular-nums">{k.val}</div>
                <Badge tone={k.tone || 'blue'} className="mt-2">
                  {isHindi ? 'देखें →' : 'Open Records →'}
                </Badge>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 2, 5, 6, 7, 8. RETAILER DIRECTORIES & STATUS VIEWS */}
      {(tab === 'retailers_all' ||
        tab === 'retailers_approved' ||
        tab === 'retailers_active' ||
        tab === 'retailers_inactive' ||
        tab === 'retailers_blocked' ||
        tab === 'retailers_profiles') && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Users className="w-5 h-5 text-blue-600" />
              {SUBMENU_TABS.find((t) => t.id === tab)?.[isHindi ? 'hi' : 'en']} ({retailers.length})
            </h2>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => downloadExport(`/wholesaler/retailers?${listParams.toString()}&export=csv`, 'wholesaler-retailers.csv')}>
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
              <Button size="sm" variant="secondary" onClick={() => downloadExport(`/wholesaler/retailers?${listParams.toString()}&export=xlsx`, 'wholesaler-retailers.xlsx')}>
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel
              </Button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder={isHindi ? 'नाम, दुकान, मोबाइल, पिनकोड या ID खोजें...' : 'Search business, owner, mobile, ID, or PIN...'}
                className="w-full h-9 pl-8 pr-3 border rounded-xl"
              />
            </div>
            <input value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} placeholder={isHindi ? 'शहर फ़िल्टर' : 'Filter City'} className="h-9 px-2.5 border rounded-xl" />
            <input value={pincodeFilter} onChange={(e) => setPincodeFilter(e.target.value)} maxLength={6} placeholder="PIN Filter" className="h-9 px-2.5 border rounded-xl font-mono" />
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="purchase_desc">{isHindi ? 'खरीद: अधिक से कम' : 'Purchase High → Low'}</option>
              <option value="outstanding_desc">{isHindi ? 'बकाया: अधिक से कम' : 'Outstanding High → Low'}</option>
              <option value="newest">{isHindi ? 'नवीनतम पंजीकरण' : 'Newest First'}</option>
            </select>
          </div>

          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 font-bold">
                <tr>
                  <th className="text-left p-3">Retailer ID / Business</th>
                  <th className="text-left p-3">Owner & Contact</th>
                  <th className="text-left p-3">Location & GST</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-right p-3">Purchases</th>
                  <th className="text-right p-3">Credit / Outst.</th>
                  <th className="text-left p-3">Reason / Controls</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {isLoading ? (
                  <tr><td colSpan={7} className="p-6 text-center text-slate-500">Loading retailers...</td></tr>
                ) : retailers.length === 0 ? (
                  <tr><td colSpan={7} className="p-6 text-center text-slate-500">No retailer records found.</td></tr>
                ) : (
                  retailers.map((r: {
                    _id: string;
                    retailerCode: string;
                    businessName: string;
                    ownerName: string;
                    mobile: string;
                    email?: string;
                    address?: string;
                    city?: string;
                    state?: string;
                    pincode?: string;
                    gstin?: string;
                    status: string;
                    onboardingStage?: string;
                    totalOrders: number;
                    totalPurchasePaise: number;
                    outstandingPaise: number;
                    creditLimitPaise: number;
                    lastOrderAt?: string;
                    blockingReason?: string;
                    inactivityReason?: string;
                    blockedAt?: string;
                    blockedByName?: string;
                  }) => (
                    <tr key={r._id} className="hover:bg-slate-50">
                      <td className="p-3">
                        <div className="font-mono text-[10px] font-bold text-blue-700">{r.retailerCode}</div>
                        <div className="font-black text-slate-900">{r.businessName}</div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold">{r.ownerName}</div>
                        <div className="text-[11px] text-slate-500">+91 {r.mobile} {r.email ? `· ${r.email}` : ''}</div>
                      </td>
                      <td className="p-3">
                        <div>{r.city || '—'}, {r.state || '—'} · <span className="font-mono">{r.pincode || '—'}</span></div>
                        <div className="text-[10px] font-mono text-slate-500">GST: {r.gstin || '—'}</div>
                      </td>
                      <td className="p-3">
                        <StatusPill status={r.status} />
                        {r.status === 'blocked' && r.blockingReason && (
                          <div className="text-[10px] text-rose-700 mt-0.5">{r.blockingReason} ({r.blockedByName || ''})</div>
                        )}
                        {r.status === 'inactive' && r.inactivityReason && (
                          <div className="text-[10px] text-slate-500 mt-0.5">{r.inactivityReason}</div>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <b>{formatINR(r.totalPurchasePaise)}</b>
                        <div className="text-[10px] text-slate-500">{r.totalOrders} orders · {r.lastOrderAt ? formatDateIST(r.lastOrderAt) : '—'}</div>
                      </td>
                      <td className="p-3 text-right">
                        <div className="text-blue-700 font-bold">{formatINR(r.creditLimitPaise)}</div>
                        <div className="text-amber-700 font-black">{formatINR(r.outstandingPaise)} due</div>
                      </td>
                      <td className="p-3 space-y-1.5">
                        <div className="flex flex-wrap gap-1">
                          <Button size="sm" onClick={() => setSelectedId(r._id)}>
                            <FileText className="w-3 h-3 mr-1" /> Profile
                          </Button>
                          {r.status === 'approved' && (
                            <Button size="sm" variant="secondary" onClick={() => handleStatusChange(r._id, 'active', 'Activated wholesale access')}>Activate</Button>
                          )}
                          {r.status === 'active' && (
                            <Button size="sm" variant="secondary" onClick={() => handleStatusChange(r._id, 'inactive', 'Temporarily deactivated')}>Deactivate</Button>
                          )}
                          {(r.status === 'inactive' || r.status === 'blocked') && (
                            <Button size="sm" variant="secondary" onClick={() => handleStatusChange(r._id, 'active', 'Re-activated by wholesaler')}>
                              {r.status === 'blocked' ? 'Unblock' : 'Reactivate'}
                            </Button>
                          )}
                          {r.status !== 'blocked' && (
                            <Button size="sm" variant="danger" onClick={() => handleStatusChange(r._id, 'blocked', 'Trade restricted by wholesaler')}>
                              <Ban className="w-3 h-3 mr-1" /> Block
                            </Button>
                          )}
                        </div>
                        <input
                          placeholder="Reason note (block/reject/inactive)..."
                          value={reasonDrafts[r._id] || ''}
                          onChange={(e) => setReasonDrafts({ ...reasonDrafts, [r._id]: e.target.value })}
                          className="w-full h-7 px-2 border rounded-lg text-[10px]"
                        />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {crmData?.pagination && (
            <div className="flex justify-between text-xs text-slate-500">
              <span>Page {crmData.pagination.page} / {crmData.pagination.pages} ({crmData.pagination.total} retailers)</span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                <Button size="sm" variant="secondary" disabled={page >= crmData.pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 3 & 4. NEW REQUESTS & PENDING APPROVAL */}
      {(tab === 'retailers_requests' || tab === 'retailers_pending') && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-blue-600" />
              {tab === 'retailers_requests' ? (isHindi ? 'नए खुदरा व्यापार अनुरोध' : 'Incoming Retailer Connection Requests') : (isHindi ? 'लंबित अनुमोदन कतार' : 'Pending Approval Queue')}
            </h2>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHindi ? 'नाम, दुकान या पिनकोड खोजें...' : 'Search request...'}
              className="h-9 px-3 border rounded-xl text-xs"
            />
          </div>

          {reqQueue.length === 0 ? (
            <div className="p-6 text-center text-xs text-slate-500">{isHindi ? 'कोई लंबित अनुरोध नहीं है।' : 'No pending retailer onboarding requests.'}</div>
          ) : (
            <div className="grid md:grid-cols-2 gap-4">
              {reqQueue.map((r: { _id: string; retailerCode: string; businessName: string; ownerName: string; mobile: string; address?: string; pincode?: string; notes?: string; onboardingStage?: string; verificationStatus: string; isServiceable: boolean; createdAt: string }) => (
                <Card key={r._id} className="p-4 space-y-3 text-xs border-blue-100">
                  <div className="flex items-start justify-between">
                    <div>
                      <span className="font-mono text-[10px] font-bold text-blue-700">{r.retailerCode}</span>
                      <h3 className="font-black text-sm text-slate-900">{r.businessName}</h3>
                      <p className="text-slate-600">{r.ownerName} · +91 {r.mobile}</p>
                    </div>
                    <Badge tone={r.isServiceable ? 'green' : 'amber'}>{r.isServiceable ? 'Serviceable PIN' : `PIN ${r.pincode || 'N/A'}`}</Badge>
                  </div>
                  <div className="text-slate-500">
                    Address: {r.address || '—'} · Verified: <b>{r.verificationStatus}</b> · Stage: <b>{r.onboardingStage || 'requested'}</b>
                  </div>
                  {r.notes && <p className="p-2 rounded-lg bg-slate-50 italic text-slate-600">"{r.notes}"</p>}
                  <input
                    value={reasonDrafts[r._id] || ''}
                    onChange={(e) => setReasonDrafts({ ...reasonDrafts, [r._id]: e.target.value })}
                    placeholder={isHindi ? 'अस्वीकृति या अतिरिक्त जानकारी का नोट...' : 'Approval note / Rejection reason / Info request...'}
                    className="w-full h-8 px-2.5 border rounded-lg"
                  />
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" onClick={async () => {
                      await api.post(`/wholesaler/retailers/requests/${r._id}/approve`, { activateImmediately: true, notes: reasonDrafts[r._id] || undefined });
                      await invalidateAllCrm();
                      notify(`Approved & activated ${r.businessName}`);
                    }}>
                      <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> Approve & Activate
                    </Button>
                    <Button size="sm" variant="secondary" onClick={async () => {
                      await api.post(`/wholesaler/retailers/requests/${r._id}/approve`, { activateImmediately: false, notes: reasonDrafts[r._id] || undefined });
                      await invalidateAllCrm();
                      notify(`Approved ${r.businessName}`);
                    }}>Approve Only</Button>
                    <Button size="sm" variant="secondary" onClick={async () => {
                      const msg = reasonDrafts[r._id]?.trim();
                      if (!msg || msg.length < 5) return notify('Enter info request message (min 5 chars)');
                      await api.post(`/wholesaler/retailers/requests/${r._id}/request-info`, { message: msg });
                      await invalidateAllCrm();
                      notify('Additional info requested');
                    }}>Request Info</Button>
                    <Button size="sm" variant="danger" onClick={async () => {
                      const msg = reasonDrafts[r._id]?.trim();
                      if (!msg || msg.length < 3) return notify('Enter rejection reason (min 3 chars)');
                      await api.post(`/wholesaler/retailers/requests/${r._id}/reject`, { reason: msg });
                      await invalidateAllCrm();
                      notify(`Rejected ${r.businessName}`);
                    }}>Reject</Button>
                  </div>
                </Card>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 10. RETAILER-SPECIFIC PRICE LISTS */}
      {tab === 'retailers_price_lists' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Tag className="w-5 h-5 text-blue-600" />
              {isHindi ? 'खुदरा-विशिष्ट मूल्य सूची असाइन करें' : 'Assign Retailer-Specific Wholesale Price List'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const rId = priceForm.retailerId || retailers[0]?._id;
                const pId = priceForm.productId || products[0]?._id;
                if (!rId || !pId) return notify('Select retailer and product');
                try {
                  await api.post(`/wholesaler/retailers/${rId}/price-list`, {
                    priceListName: priceForm.priceListName || undefined,
                    items: [
                      {
                        productId: pId,
                        unitPricePaise: toPaiseInput(Number(priceForm.unitPriceRupees)),
                        minOrderQty: Number(priceForm.minOrderQty || 1),
                        ...(priceForm.effectiveFrom ? { effectiveFrom: priceForm.effectiveFrom } : {}),
                        ...(priceForm.effectiveTo ? { effectiveTo: priceForm.effectiveTo } : {}),
                      },
                    ],
                  });
                  setPriceForm((prev) => ({ ...prev, unitPriceRupees: '' }));
                  await invalidateAllCrm();
                  notify(isHindi ? 'निजी मूल्य सूची असाइन की गई' : 'Retailer-specific price list assigned cleanly');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <select value={priceForm.retailerId || retailers[0]?._id || ''} onChange={(e) => setPriceForm({ ...priceForm, retailerId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {retailers.filter((r: { status: string }) => ['approved', 'active'].includes(r.status)).map((r: { _id: string; businessName: string; retailerCode: string }) => (
                  <option key={r._id} value={r._id}>{r.businessName} ({r.retailerCode})</option>
                ))}
              </select>
              <select value={priceForm.productId || products[0]?._id || ''} onChange={(e) => setPriceForm({ ...priceForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string; wholesalePricePaise?: number }) => (
                  <option key={p._id} value={p._id}>{p.name} ({formatINR(p.wholesalePricePaise)})</option>
                ))}
              </select>
              <input required type="number" step="0.01" min="1" value={priceForm.unitPriceRupees} onChange={(e) => setPriceForm({ ...priceForm, unitPriceRupees: e.target.value })} placeholder="Special Unit Rate (₹) *" className="h-10 px-3 border rounded-xl" />
              <input value={priceForm.priceListName} onChange={(e) => setPriceForm({ ...priceForm, priceListName: e.target.value })} placeholder="Price List Name (Optional)" className="h-10 px-3 border rounded-xl" />
              <input type="number" min={1} value={priceForm.minOrderQty} onChange={(e) => setPriceForm({ ...priceForm, minOrderQty: e.target.value })} placeholder="MOQ" className="h-10 px-3 border rounded-xl" />
              <input type="date" value={priceForm.effectiveFrom} onChange={(e) => setPriceForm({ ...priceForm, effectiveFrom: e.target.value })} className="h-10 px-3 border rounded-xl" />
              <input type="date" value={priceForm.effectiveTo} onChange={(e) => setPriceForm({ ...priceForm, effectiveTo: e.target.value })} className="h-10 px-3 border rounded-xl" />
              <Button type="submit">{isHindi ? 'मूल्य सूची सहेजें' : 'Assign Price List'}</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-black mb-3">{isHindi ? 'सक्रिय खुदरा-विशिष्ट मूल्य नियम' : 'Assigned Private Retailer Price Lists'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">Retailer</th>
                    <th className="text-left p-3">Product / SKU</th>
                    <th className="text-right p-3">Assigned Price</th>
                    <th className="text-left p-3">MOQ & Effective Window</th>
                    <th className="text-left p-3">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(priceListsData?.retailerPrices || []).map((rp: { _id: string; relationship?: { businessName?: string }; buyerId?: { fullName?: string }; productId?: { name?: string; sku?: string }; unitPricePaise: number; minOrderQty: number; effectiveFrom?: string; effectiveTo?: string; status: string }) => (
                    <tr key={rp._id}>
                      <td className="p-3 font-bold">{rp.relationship?.businessName || rp.buyerId?.fullName}</td>
                      <td className="p-3">{rp.productId?.name} <span className="font-mono text-[10px]">({rp.productId?.sku})</span></td>
                      <td className="p-3 text-right font-black text-blue-700">{formatINR(rp.unitPricePaise)}</td>
                      <td className="p-3">MOQ {rp.minOrderQty} · {rp.effectiveFrom ? formatDateIST(rp.effectiveFrom) : 'Now'} → {rp.effectiveTo ? formatDateIST(rp.effectiveTo) : 'Ongoing'}</td>
                      <td className="p-3"><StatusPill status={rp.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 11. CREDIT MANAGEMENT */}
      {tab === 'retailers_credit' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Landmark className="w-5 h-5 text-blue-600" />
              {isHindi ? 'खुदरा विक्रेता क्रेडिट सीमा आवंटन' : 'Assign & Manage Retailer Credit Limits'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const rId = creditForm.retailerId || retailers[0]?._id;
                if (!rId) return notify('Select a retailer');
                try {
                  await api.post(`/wholesaler/retailers/${rId}/credit-limit`, {
                    creditLimitPaise: toPaiseInput(Number(creditForm.limitRupees)),
                    durationDays: Number(creditForm.durationDays || 30),
                    ...(creditForm.expiresAt ? { expiresAt: creditForm.expiresAt } : {}),
                    reason: creditForm.reason || 'Credit limit configured via CRM',
                    enableCredit: creditForm.enableCredit,
                  });
                  await invalidateAllCrm();
                  notify(isHindi ? 'क्रेडिट सीमा अपडेट हुई' : 'Retailer credit limit saved cleanly');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs"
            >
              <select value={creditForm.retailerId || retailers[0]?._id || ''} onChange={(e) => setCreditForm({ ...creditForm, retailerId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {retailers.filter((r: { status: string }) => ['approved', 'active'].includes(r.status)).map((r: { _id: string; businessName: string; retailerCode: string }) => (
                  <option key={r._id} value={r._id}>{r.businessName} ({r.retailerCode})</option>
                ))}
              </select>
              <input required type="number" min="0" value={creditForm.limitRupees} onChange={(e) => setCreditForm({ ...creditForm, limitRupees: e.target.value })} placeholder="Credit Limit (₹)" className="h-10 px-3 border rounded-xl" />
              <input required type="number" min={1} max={180} value={creditForm.durationDays} onChange={(e) => setCreditForm({ ...creditForm, durationDays: e.target.value })} placeholder="Days" className="h-10 px-3 border rounded-xl" />
              <input value={creditForm.reason} onChange={(e) => setCreditForm({ ...creditForm, reason: e.target.value })} placeholder="Reason *" className="h-10 px-3 border rounded-xl" />
              <Button type="submit">{isHindi ? 'क्रेडिट सहेजें' : 'Assign Credit Limit'}</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-black mb-3">{isHindi ? 'सक्रिय व निलंबित क्रेडिट खाते' : 'Retailer Credit Accounts (Preserves Debt on Disable)'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">Retailer</th>
                    <th className="text-right p-3">Limit</th>
                    <th className="text-right p-3">Outstanding</th>
                    <th className="text-right p-3">Available</th>
                    <th className="text-right p-3">Util %</th>
                    <th className="text-left p-3">Status</th>
                    <th className="text-right p-3">Toggle Credit</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(creditData?.accounts || []).map((a: { _id: string; relationship?: { _id?: string; businessName?: string; retailerCode?: string }; buyerId?: { fullName?: string }; creditLimitPaise: number; outstandingPaise: number; availableCreditPaise: number; utilizationPct: number; status: string; isOverdue: boolean }) => (
                    <tr key={a._id}>
                      <td className="p-3 font-bold">{a.relationship?.businessName || a.buyerId?.fullName} <span className="font-mono text-[10px]">{a.relationship?.retailerCode}</span></td>
                      <td className="p-3 text-right font-bold">{formatINR(a.creditLimitPaise)}</td>
                      <td className="p-3 text-right font-black text-amber-700">{formatINR(a.outstandingPaise)}</td>
                      <td className="p-3 text-right text-emerald-700 font-bold">{formatINR(a.availableCreditPaise)}</td>
                      <td className="p-3 text-right font-mono">{a.utilizationPct}%</td>
                      <td className="p-3">
                        <StatusPill status={a.status} />
                        {a.isOverdue && <Badge tone="red" className="ml-1">OVERDUE</Badge>}
                      </td>
                      <td className="p-3 text-right">
                        {a.relationship?._id && (
                          <Button
                            size="sm"
                            variant={a.status === 'active' ? 'danger' : 'secondary'}
                            onClick={async () => {
                              await api.patch(`/wholesaler/retailers/${a.relationship!._id}/credit-status`, {
                                enabled: a.status !== 'active',
                                reason: a.status === 'active' ? 'Temporarily disabled via CRM' : 'Re-enabled via CRM',
                              });
                              await invalidateAllCrm();
                            }}
                          >
                            {a.status === 'active' ? 'Disable Credit' : 'Enable Credit'}
                          </Button>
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

      {/* 12. PURCHASE HISTORY */}
      {tab === 'retailers_purchases' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'खुदरा-वार खरीद इतिहास (इतिहास मूल्य सहित)' : 'Line-Item Purchase History'}</h2>
            <Button size="sm" variant="secondary" onClick={() => downloadExport('/wholesaler/retailers/purchases?export=csv', 'retailer-purchases.csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> CSV
            </Button>
          </div>
          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Purchase / Order ID</th>
                  <th className="text-left p-3">Retailer</th>
                  <th className="text-left p-3">Product</th>
                  <th className="text-right p-3">Qty</th>
                  <th className="text-right p-3">Unit Rate (Tier)</th>
                  <th className="text-right p-3">Disc / Tax / Total</th>
                  <th className="text-left p-3">Status / Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {purchasesList.map((p: { purchaseId: string; orderNumber: string; retailerName: string; productName: string; quantity: number; unitPricePaise: number; appliedPricingTier: string; discountPaise: number; taxPaise: number; totalPurchasePaise: number; orderStatus: string; purchaseDate: string }) => (
                  <tr key={p.purchaseId}>
                    <td className="p-3 font-mono font-bold">{p.orderNumber}</td>
                    <td className="p-3 font-semibold">{p.retailerName}</td>
                    <td className="p-3">{p.productName}</td>
                    <td className="p-3 text-right font-bold">{p.quantity}</td>
                    <td className="p-3 text-right">{formatINR(p.unitPricePaise)} <Badge tone="blue">{p.appliedPricingTier}</Badge></td>
                    <td className="p-3 text-right">-{formatINR(p.discountPaise)} / +{formatINR(p.taxPaise)} / <b>{formatINR(p.totalPurchasePaise)}</b></td>
                    <td className="p-3"><StatusPill status={p.orderStatus} /> · {formatDateIST(p.purchaseDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 13. PAYMENT HISTORY */}
      {tab === 'retailers_payments' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <CreditCard className="w-5 h-5 text-blue-600" />
              {isHindi ? 'सत्यापित भुगतान और रीपेमेंट इतिहास' : 'Verified Finance & Repayment History'}
            </h2>
            <select value={payStatusFilter} onChange={(e) => setPayStatusFilter(e.target.value)} className="h-9 px-3 border rounded-xl text-xs bg-white">
              <option value="all">All Payment Statuses</option>
              <option value="successful">Successful</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Payment ID / Ref</th>
                  <th className="text-left p-3">Retailer</th>
                  <th className="text-left p-3">Order / Kind</th>
                  <th className="text-right p-3">Amount</th>
                  <th className="text-left p-3">Method & Status</th>
                  <th className="text-left p-3">Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {paymentsList.map((p: { paymentId: string; retailerName: string; orderRef: string; amountPaise: number; method: string; transactionRef: string; status: string; refundStatus: string; paymentDate: string; kind: string }) => (
                  <tr key={`${p.paymentId}-${p.transactionRef}`}>
                    <td className="p-3 font-mono font-bold">{p.paymentId} <span className="block text-[10px] text-slate-500">{p.transactionRef}</span></td>
                    <td className="p-3 font-semibold">{p.retailerName}</td>
                    <td className="p-3">{p.orderRef} ({p.kind.replace(/_/g, ' ')})</td>
                    <td className="p-3 text-right font-black text-emerald-700">{formatINR(p.amountPaise)}</td>
                    <td className="p-3 uppercase"><Badge tone={p.status === 'successful' ? 'green' : p.status === 'failed' ? 'red' : 'amber'}>{p.status}</Badge> · {p.method}</td>
                    <td className="p-3">{formatDateIST(p.paymentDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 14. ORDER HISTORY */}
      {tab === 'retailers_orders' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Package className="w-5 h-5 text-blue-600" />
              {isHindi ? 'खुदरा-वार B2B ऑर्डर इतिहास' : 'Retailer-Wise B2B Order History'}
            </h2>
            <select value={ordStatusFilter} onChange={(e) => setOrdStatusFilter(e.target.value)} className="h-9 px-3 border rounded-xl text-xs bg-white">
              <option value="all">All Order Statuses</option>
              <option value="pending">Pending</option>
              <option value="accepted">Accepted</option>
              <option value="packed">Packed</option>
              <option value="dispatched">Dispatched</option>
              <option value="delivered">Delivered</option>
              <option value="cancelled">Cancelled</option>
              <option value="rejected">Rejected</option>
            </select>
          </div>
          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Order ID</th>
                  <th className="text-left p-3">Retailer</th>
                  <th className="text-left p-3">Items</th>
                  <th className="text-right p-3">Total (GST Incl.)</th>
                  <th className="text-left p-3">Payment & Credit</th>
                  <th className="text-left p-3">Order Status / Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {ordersList.map((o: { _id: string; orderNumber: string; retailerName: string; retailerId: string; productSummary: string; totalQty: number; totalPaise: number; paymentMode: string; paymentStatus: string; status: string; createdAt: string }) => (
                  <tr key={o._id}>
                    <td className="p-3 font-mono font-bold text-blue-700">{o.orderNumber}</td>
                    <td className="p-3">
                      <button type="button" onClick={() => o.retailerId && setSelectedId(o.retailerId)} className="font-bold hover:underline text-left">
                        {o.retailerName}
                      </button>
                    </td>
                    <td className="p-3 max-w-xs truncate">{o.productSummary} ({o.totalQty} units)</td>
                    <td className="p-3 text-right font-black">{formatINR(o.totalPaise)}</td>
                    <td className="p-3">{o.paymentMode} · <StatusPill status={o.paymentStatus} /></td>
                    <td className="p-3"><StatusPill status={o.status} /> · {formatDateIST(o.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 15. RETAILER ACTIVITY */}
      {tab === 'retailers_activity' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Activity className="w-5 h-5 text-blue-600" />
              {isHindi ? 'खुदरा गतिविधि समयरेखा (स्रोत संदर्भ सहित)' : 'Real-Time Retailer CRM Activity Timeline'}
            </h2>
            <select value={actFilter} onChange={(e) => setActFilter(e.target.value)} className="h-9 px-3 border rounded-xl text-xs bg-white">
              <option value="all">All Event Types</option>
              <option value="retailer_connection_requested">Connection Requested</option>
              <option value="retailer_request_approved">Approved</option>
              <option value="retailer_request_rejected">Rejected</option>
              <option value="retailer_activated">Activated</option>
              <option value="retailer_deactivated">Deactivated</option>
              <option value="retailer_blocked">Blocked</option>
              <option value="retailer_unblocked">Unblocked</option>
              <option value="retailer_price_list_assigned">Price List Assigned</option>
              <option value="retailer_credit_limit_updated">Credit Limit Updated</option>
              <option value="retailer_credit_enabled">Credit Enabled</option>
              <option value="retailer_credit_disabled">Credit Disabled</option>
              <option value="retailer_order_created">Order Placed</option>
              <option value="retailer_credit_repaid">Credit Repaid</option>
            </select>
          </div>
          <div className="space-y-2 text-xs">
            {activityList.map((a: { _id: string; retailerName: string; retailerCode: string; title: string; description?: string; sourceType: string; sourceRef: string; actorName?: string; createdAt: string }) => (
              <div key={a._id} className="p-3 rounded-xl border bg-slate-50/50 flex flex-wrap justify-between gap-2">
                <div>
                  <span className="font-mono text-[10px] font-bold text-blue-700 mr-2">{a.retailerCode}</span>
                  <b>{a.retailerName}</b> — <span className="font-semibold text-slate-900">{a.title}</span>
                  {a.description && <div className="text-slate-600 mt-0.5">{a.description}</div>}
                </div>
                <div className="text-right text-[11px] text-slate-500">
                  <div className="font-mono">{a.sourceType}: {a.sourceRef}</div>
                  <div>{a.actorName || 'System'} · {formatDateIST(a.createdAt)}</div>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 16. RETAILER SETTINGS */}
      {tab === 'retailers_settings' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            {isHindi ? 'खुदरा विक्रेता एक्सेस और CRM नीतियाँ' : 'Retailer Trade Access & CRM Policy Settings'}
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.put('/wholesaler/retailers/settings', {
                  ...settingsForm,
                  defaultCreditDays: Number(settingsForm.defaultCreditDays || 30),
                });
                await invalidateAllCrm();
                notify(isHindi ? 'खुदरा CRM सेटिंग्स सहेजी गईं' : 'Retailer CRM settings updated');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 gap-4 text-xs"
          >
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'डिफ़ॉल्ट उधार अवधि (दिन)' : 'Default Supplier Credit Period (Days)'}</label>
              <input type="number" min={1} max={180} value={settingsForm.defaultCreditDays} onChange={(e) => setSettingsForm({ ...settingsForm, defaultCreditDays: e.target.value })} className="w-full h-10 px-3 border rounded-xl" />
            </div>
            <div className="space-y-2.5 pt-2">
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.requireRetailerApproval} onChange={(e) => setSettingsForm({ ...settingsForm, requireRetailerApproval: e.target.checked })} /> {isHindi ? 'प्रतिबंधित उत्पादों व ऑर्डर के लिए थोक स्वीकृति अनिवार्य करें' : 'Require explicit retailer approval before ordering / restricted catalogue access'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.autoActivateOnApprove} onChange={(e) => setSettingsForm({ ...settingsForm, autoActivateOnApprove: e.target.checked })} /> {isHindi ? 'स्वीकृति पर स्वतः सक्रिय करें' : 'Auto-activate retailer upon request approval'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.restrictOrderingWhenInactive} onChange={(e) => setSettingsForm({ ...settingsForm, restrictOrderingWhenInactive: e.target.checked })} /> {isHindi ? 'निष्क्रिय खुदरा विक्रेता को ऑर्डर करने से रोकें' : 'Restrict new orders while retailer relationship is inactive'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.maskRetailerGstinForStaff} onChange={(e) => setSettingsForm({ ...settingsForm, maskRetailerGstinForStaff: e.target.checked })} /> {isHindi ? 'स्टाफ़ के लिए संवेदनशील GSTIN मास्क करें' : 'Mask full GSTIN when viewed by non-owner staff'}</label>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{isHindi ? 'सेटिंग्स सहेजें' : 'Save CRM Settings'}</Button>
            </div>
          </form>
        </Card>
      )}

      {/* FULL DEDICATED RETAILER CRM PROFILE MODAL */}
      {selectedId && detail && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <Card className="max-w-5xl w-full p-6 space-y-5 max-h-[92vh] overflow-y-auto text-xs">
            <div className="flex items-start justify-between border-b pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <Badge tone="blue">{detail.retailer.retailerCode}</Badge>
                  <StatusPill status={detail.retailer.status} />
                  {detail.retailer.gstVerified && <Badge tone="green"><ShieldCheck className="w-3 h-3 mr-1" /> GST Verified</Badge>}
                </div>
                <h2 className="text-lg font-black text-slate-900 mt-1">{detail.retailer.businessName}</h2>
                <p className="text-slate-500">
                  Owner: <b>{detail.retailer.ownerName}</b> · Mobile: <b>+91 {detail.retailer.mobile}</b> · Email: {detail.retailer.email || '—'} · Registered: {detail.retailer.registrationDate ? formatDateIST(detail.retailer.registrationDate) : '—'}
                </p>
                <p className="text-slate-600 mt-0.5">
                  Address: {detail.retailer.address || '—'}, {detail.retailer.city || '—'}, {detail.retailer.state || '—'} — <b>PIN {detail.retailer.pincode || '—'}</b> ({detail.retailer.isServiceable ? 'Serviceable' : 'Outside Pincode'}) · GSTIN: <b className="font-mono">{detail.retailer.gstin}</b>
                </p>
              </div>
              <button type="button" onClick={() => setSelectedId(null)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* KPI Summary Row */}
            <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
              <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500 block">Total Purchase</span><b className="text-base">{formatINR(detail.summary.totalPurchasePaise)}</b> ({detail.summary.totalOrders} orders)</div>
              <div className="p-3 rounded-xl bg-blue-50 border"><span className="text-slate-500 block">Credit Limit</span><b className="text-base text-blue-700">{formatINR(detail.summary.creditLimitPaise)}</b></div>
              <div className="p-3 rounded-xl bg-amber-50 border"><span className="text-slate-500 block">Outstanding</span><b className="text-base text-amber-700">{formatINR(detail.summary.outstandingPaise)}</b></div>
              <div className="p-3 rounded-xl bg-emerald-50 border"><span className="text-slate-500 block">Available Credit</span><b className="text-base text-emerald-700">{formatINR(detail.summary.availableCreditPaise)}</b></div>
              <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500 block">Utilization %</span><b className="text-base">{detail.summary.utilizationPct}%</b> ({detail.summary.creditStatus})</div>
            </div>

            {/* Purchase History + Order History + Payment History */}
            <div className="grid md:grid-cols-3 gap-4">
              <div className="space-y-2 border rounded-2xl p-3">
                <h4 className="font-black text-slate-900">Purchase History</h4>
                {(detail.purchases || []).slice(0, 6).map((p: { purchaseId: string; productName: string; quantity: number; totalPaise: number; orderNumber: string }) => (
                  <div key={p.purchaseId} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                    <span><b>{p.productName}</b> ×{p.quantity} <span className="block text-[10px] text-slate-400">{p.orderNumber}</span></span>
                    <b>{formatINR(p.totalPaise)}</b>
                  </div>
                ))}
              </div>
              <div className="space-y-2 border rounded-2xl p-3">
                <h4 className="font-black text-slate-900">Order History</h4>
                {(detail.orders || []).slice(0, 6).map((o: { _id: string; orderNumber: string; totalPaise: number; status: string }) => (
                  <div key={o._id} className="p-2 rounded-lg bg-slate-50 flex justify-between items-center">
                    <span className="font-mono font-bold">{o.orderNumber}</span>
                    <span><b className="mr-1">{formatINR(o.totalPaise)}</b><StatusPill status={o.status} /></span>
                  </div>
                ))}
              </div>
              <div className="space-y-2 border rounded-2xl p-3">
                <h4 className="font-black text-slate-900">Payment History</h4>
                {(detail.payments || []).slice(0, 6).map((pm: { _id: string; paymentRef: string; amountPaise: number; mode: string; status: string }) => (
                  <div key={pm._id} className="p-2 rounded-lg bg-slate-50 flex justify-between items-center">
                    <span><b>{pm.paymentRef}</b> ({pm.mode})</span>
                    <span><b className="mr-1">{formatINR(pm.amountPaise)}</b><StatusPill status={pm.status} /></span>
                  </div>
                ))}
              </div>
            </div>

            {/* Activity Timeline inside Profile */}
            <div className="border rounded-2xl p-3 space-y-2">
              <h4 className="font-black text-slate-900 flex items-center gap-1.5"><History className="w-4 h-4 text-blue-600" /> Activity & Approval Trail</h4>
              {(detail.activities || []).slice(0, 8).map((a: { _id: string; title: string; sourceType: string; sourceRef: string; createdAt: string; actorName?: string }) => (
                <div key={a._id} className="flex justify-between text-[11px] border-b pb-1 last:border-0">
                  <span><b>{a.title}</b> ({a.sourceType}: {a.sourceRef})</span>
                  <span className="text-slate-500">{a.actorName || 'System'} · {formatDateIST(a.createdAt)}</span>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
