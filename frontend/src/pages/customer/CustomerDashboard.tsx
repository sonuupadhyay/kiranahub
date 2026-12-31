import React, { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowRight,
  Award,
  Bell,
  BookOpenCheck,
  Calendar,
  Clock,
  Copy,
  CreditCard,
  Download,
  Heart,
  HelpCircle,
  Home,
  ListChecks,
  Lock,
  LogOut,
  MapPin,
  Package,
  Printer,
  Repeat,
  Search,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Truck,
  User as UserIcon,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, getApiError } from '../../services/api';
import { AssignedAgreementsPanel } from '../../components/AssignedAgreementsPanel';
import { CustomerLenderCreditPanel } from '../../components/CustomerLenderCreditPanel';
import { CustomerRetailerCreditPanel } from '../../components/CustomerRetailerCreditPanel';
import { PortalSupportDisputePanel } from '../../components/PortalSupportDisputePanel';
import { useAppStore } from '../../store/useAppStore';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, EmptyState, StatCard, StatusPill } from '../../components/ui/Primitives';
import { ImageUploadInput } from '../../components/ui/ImageUploadInput';
import { formatDateIST, formatINR, getCustomerDisplayName, isPhoneLikeName, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateRole, translateStatus } from '../../i18n/helpers';

function downloadCsv(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const esc = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = [headers.map(esc).join(','), ...rows.map((r) => r.map(esc).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const ORDER_FILTERS = [
  'all',
  'active',
  'pending',
  'confirmed',
  'accepted',
  'processing',
  'packed',
  'dispatched',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'return_refund',
] as const;

const ACTIVE_ORDER_QUERY_STATUS =
  'pending,confirmed,accepted,processing,packed,ready_for_pickup,dispatched,out_for_delivery';

type CreditSubTab = 'retailer' | 'lender' | 'applications' | 'transactions' | 'repayments' | 'upcoming' | 'overdue';
type RewardsSubTab = 'available' | 'applied' | 'cashback' | 'referrals' | 'loyalty' | 'history';

export function CustomerDashboard() {
  const { t, isHindi, language, changeLanguage } = useLanguage();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, areaName, setCartDrawerOpen, setAuth, setLocation, accessToken, refreshToken, logout } = useAppStore();

  const [activeTab, setActiveTab] = useState(params.get('tab') || 'overview');
  const [creditSubTab, setCreditSubTab] = useState<CreditSubTab>((params.get('subtab') as CreditSubTab) || 'retailer');
  const [rewardsSubTab, setRewardsSubTab] = useState<RewardsSubTab>('available');
  const [invoiceOrderId, setInvoiceOrderId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Overview date filter state
  const [dashRange, setDashRange] = useState<'today' | '7d' | '30d' | '90d' | 'all' | 'custom'>('all');
  const [dashFrom, setDashFrom] = useState('');
  const [dashTo, setDashTo] = useState('');

  // Order filters & pagination
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [orderSearch, setOrderSearch] = useState('');
  const [orderPayFilter, setOrderPayFilter] = useState('all');
  const [orderFrom, setOrderFrom] = useState('');
  const [orderTo, setOrderTo] = useState('');
  const [orderPage, setOrderPage] = useState(1);

  // Notification center filters & detail drawer
  const [notifCatFilter, setNotifCatFilter] = useState('all');
  const [notifReadFilter, setNotifReadFilter] = useState<'all' | 'unread' | 'read'>('all');
  const [notifArchived, setNotifArchived] = useState(false);
  const [notifSearch, setNotifSearch] = useState('');
  const [notifPage, setNotifPage] = useState(1);
  const [selectedNotif, setSelectedNotif] = useState<any | null>(null);

  // Planner & lists
  const [budgetRupees, setBudgetRupees] = useState('10000');
  const [newListName, setNewListName] = useState('');
  const [newListItem, setNewListItem] = useState('');

  // Address CRUD state
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    addressType: 'home' as 'home' | 'office' | 'other',
    recipientName: user?.fullName || '',
    mobile: user?.mobile || '',
    line1: '',
    line2: '',
    landmark: '',
    pincode: pincode || '462001',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    lat: 23.2599,
    lng: 77.4126,
    isDefault: false,
  });

  // Profile & contact verification state
  const needsRealName = Boolean(user && isPhoneLikeName(user.fullName, user.mobile));
  const customerDisplayName = getCustomerDisplayName(user, t('common:roles.customer'));
  const customerFirstName = customerDisplayName.split(' ')[0];
  const [quickName, setQuickName] = useState('');
  const [savingQuickName, setSavingQuickName] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: needsRealName ? '' : user?.fullName || '',
    email: user?.email || '',
    profilePhotoUrl: user?.profilePhotoUrl || '',
    dateOfBirth: user?.dateOfBirth || '',
    gender: user?.gender || '',
  });
  const [contactMobileInput, setContactMobileInput] = useState('');
  const [contactOtpSent, setContactOtpSent] = useState(false);
  const [contactOtpHint, setContactOtpHint] = useState('');
  const [contactOtpCode, setContactOtpCode] = useState('');
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });

  useEffect(() => {
    if (!accessToken || !user) return;
    let active = true;
    api
      .get('/auth/me')
      .then((res) => {
        const fresh = res.data?.data?.user;
        if (active && fresh && accessToken) {
          setAuth({ accessToken, refreshToken: refreshToken || undefined, user: { ...user, ...fresh } });
          setProfileForm((p) => ({
            fullName: isPhoneLikeName(fresh.fullName, fresh.mobile) ? p.fullName : fresh.fullName || p.fullName,
            email: fresh.email || p.email,
            profilePhotoUrl: fresh.profilePhotoUrl || p.profilePhotoUrl,
            dateOfBirth: fresh.dateOfBirth || p.dateOfBirth,
            gender: fresh.gender || p.gender,
          }));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [accessToken]);

  const showOk = (text: string) => {
    setErrMsg('');
    setMsg(text);
  };
  const showErr = (e: unknown) => {
    setMsg('');
    setErrMsg(typeof e === 'string' ? e : getApiError(e));
  };

  const { data: overviewData, refetch: refetchOverview } = useQuery({
    queryKey: ['customer-overview', dashRange, dashFrom, dashTo],
    queryFn: async () =>
      (await api.get('/customer/dashboard/overview', {
        params: {
          range: dashRange,
          ...(dashRange === 'custom' && dashFrom ? { from: dashFrom } : {}),
          ...(dashRange === 'custom' && dashTo ? { to: dashTo } : {}),
        },
      })).data.data,
    enabled: Boolean(user),
  });

  const {
    data: ordersData,
    isLoading: ordersLoading,
    isError: ordersError,
    refetch: refetchOrders,
  } = useQuery({
    queryKey: ['my-orders', orderStatusFilter, orderSearch, orderPayFilter, orderFrom, orderTo, orderPage],
    queryFn: async () => {
      const mappedStatus =
        orderStatusFilter === 'active'
          ? ACTIVE_ORDER_QUERY_STATUS
          : orderStatusFilter === 'cancelled'
            ? 'cancelled,rejected'
            : orderStatusFilter;
      return (await api.get('/orders/my', {
        params: {
          page: orderPage,
          limit: 12,
          ...(orderStatusFilter !== 'all' ? { status: mappedStatus } : {}),
          ...(orderSearch.trim() ? { search: orderSearch.trim() } : {}),
          ...(orderPayFilter !== 'all' ? { paymentStatus: orderPayFilter } : {}),
          ...(orderFrom ? { from: orderFrom } : {}),
          ...(orderTo ? { to: orderTo } : {}),
        },
      })).data.data;
    },
    enabled: Boolean(user),
  });

  const { data: khataData } = useQuery({
    queryKey: ['my-khata'],
    queryFn: async () => (await api.get('/khata/my')).data.data,
    enabled: Boolean(user),
  });

  useEffect(() => {
    if (!user) return;
    const handler = () => {
      void qc.invalidateQueries({ queryKey: ['customer-overview'] });
      void qc.invalidateQueries({ queryKey: ['my-khata'] });
      void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('khata-detail-') });
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      void qc.invalidateQueries({ queryKey: ['notifications-unread'] });
    };
    window.addEventListener('rh:retailer-credit-event', handler);
    return () => window.removeEventListener('rh:retailer-credit-event', handler);
  }, [qc, user]);

  const { data: lenderDashData } = useQuery({
    queryKey: ['lender-credit-dashboard'],
    queryFn: async () => (await api.get('/lender-credit/dashboard')).data.data,
    enabled: Boolean(user),
  });

  const { data: walletData } = useQuery({
    queryKey: ['my-wallet'],
    queryFn: async () => (await api.get('/wallet/my')).data.data,
    enabled: Boolean(user),
  });

  const { data: rewardsData } = useQuery({
    queryKey: ['my-rewards'],
    queryFn: async () => (await api.get('/rewards/my')).data.data,
    enabled: Boolean(user),
  });

  const { data: plannerData } = useQuery({
    queryKey: ['monthly-planner'],
    queryFn: async () => (await api.get('/customer/monthly-planner')).data.data,
    enabled: Boolean(user),
  });

  const { data: familyLists = [] } = useQuery({
    queryKey: ['family-lists'],
    queryFn: async () => (await api.get('/customer/family-lists')).data.data,
    enabled: Boolean(user),
  });

  const { data: subscriptions = [] } = useQuery({
    queryKey: ['subscriptions'],
    queryFn: async () => (await api.get('/customer/subscriptions')).data.data,
    enabled: Boolean(user),
  });

  const { data: wishlist = [] } = useQuery({
    queryKey: ['wishlist'],
    queryFn: async () => (await api.get('/users/wishlist')).data.data,
    enabled: Boolean(user),
  });

  const { data: addresses = [] } = useQuery({
    queryKey: ['addresses'],
    queryFn: async () => (await api.get('/addresses')).data.data,
    enabled: Boolean(user),
  });

  const { data: notificationsData } = useQuery({
    queryKey: ['notif-center', notifCatFilter, notifReadFilter, notifArchived, notifSearch, notifPage],
    queryFn: async () =>
      (await api.get('/notifications', {
        params: {
          page: notifPage,
          limit: 15,
          archived: notifArchived ? 'true' : 'false',
          ...(notifCatFilter !== 'all' ? { category: notifCatFilter } : {}),
          ...(notifReadFilter !== 'all' ? { readStatus: notifReadFilter } : {}),
          ...(notifSearch.trim() ? { search: notifSearch.trim() } : {}),
        },
      })).data.data,
    enabled: Boolean(user),
  });

  const { data: notifPrefs } = useQuery({
    queryKey: ['notification-prefs'],
    queryFn: async () => (await api.get('/notifications/preferences')).data.data,
    enabled: Boolean(user),
  });

  const { data: coupons = [] } = useQuery({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data,
  });

  const { data: sessions = [] } = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: async () => (await api.get('/auth/sessions')).data.data,
    enabled: Boolean(user),
  });

  const { data: loginHistoryData } = useQuery({
    queryKey: ['auth-login-history'],
    queryFn: async () => (await api.get('/auth/login-history')).data.data,
    enabled: Boolean(user) && (activeTab === 'security' || activeTab === 'settings' || activeTab === 'profile'),
  });

  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
    refetchInterval: 15_000,
  });

  const { data: allRetailerShops = [] } = useQuery({
    queryKey: ['all-retailer-shops'],
    queryFn: async () => (await api.get('/shops?limit=200')).data.data || [],
    refetchInterval: 15_000,
  });

  const invoiceQ = useQuery({
    queryKey: ['order-invoice', invoiceOrderId],
    queryFn: async () => (await api.get(`/orders/${invoiceOrderId}/invoice`)).data.data,
    enabled: Boolean(user) && Boolean(invoiceOrderId),
  });

  const orders = ordersData?.items || [];
  const orderPagination = ordersData?.pagination || { page: 1, pages: 1, total: orders.length };

  const stats = overviewData?.stats || {
    totalOrders: orders.length,
    activeOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
    totalSavingsPaise: 0,
    retailerOutstandingPaise: khataData?.totalOutstandingPaise || 0,
    lenderOutstandingPaise: 0,
    aggregateCreditOutstandingPaise: khataData?.totalOutstandingPaise || 0,
    upcomingRepaymentsPaise: 0,
    upcomingRepaymentsCount: 0,
    overdueObligationsCount: 0,
    walletBalancePaise: walletData?.balancePaise || 0,
  };

  const khataAccounts = khataData?.accounts || [];
  const khataRequests = khataData?.requests || [];
  const khataTxns = khataData?.transactions || [];
  const khataObs = khataData?.obligations || [];
  const khataUpcomingDue = khataData?.upcomingDue || [];
  const khataOverdueAccounts = khataData?.overdueAccounts || [];

  const lenderApps = lenderDashData?.applications || [];
  const lenderFacilities = lenderDashData?.facilities || [];
  const lenderReps = lenderDashData?.repayments || [];
  const lenderTxns = lenderDashData?.transactions || [];
  const lenderUpcomingObs = lenderReps.filter((r: any) => ['upcoming', 'due', 'partially_paid'].includes(r.paymentStatus) && r.remainingPaise > 0);
  const lenderOverdueObs = lenderReps.filter((r: any) => r.paymentStatus === 'overdue' && r.remainingPaise > 0);

  const notifications = notificationsData?.items || [];

  const tabs: NavTab[] = [
    { id: 'overview', label: t('customer:dashboard.tabs.overview'), icon: <Home className="w-4 h-4" /> },
    { id: 'profile', label: isHindi ? 'मेरी प्रोफ़ाइल' : 'My Profile', icon: <UserIcon className="w-4 h-4" /> },
    { id: 'addresses', label: t('customer:dashboard.tabs.addresses'), icon: <MapPin className="w-4 h-4" />, badge: addresses.length },
    { id: 'orders', label: t('customer:dashboard.tabs.orders'), icon: <Package className="w-4 h-4" />, badge: orderPagination.total || orders.length },
    { id: 'tracking', label: isHindi ? 'ऑर्डर ट्रैकिंग' : 'Order Tracking', icon: <Truck className="w-4 h-4" />, badge: stats.activeOrders },
    { id: 'credit', label: isHindi ? 'मेरा क्रेडिट' : 'My Credit', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'wallet', label: isHindi ? 'मेरा वॉलेट' : 'My Wallet', icon: <Wallet className="w-4 h-4" /> },
    { id: 'wishlist', label: t('customer:dashboard.tabs.wishlist'), icon: <Heart className="w-4 h-4" />, badge: wishlist.length },
    { id: 'coupons', label: isHindi ? 'ऑफ़र व रिवॉर्ड्स' : 'Offers & Rewards', icon: <Award className="w-4 h-4" /> },
    { id: 'support', label: t('customer:dashboard.tabs.support'), icon: <HelpCircle className="w-4 h-4" /> },
    { id: 'notifications', label: t('customer:dashboard.tabs.notifications'), icon: <Bell className="w-4 h-4" />, badge: notificationsData?.unreadCount },
    { id: 'security', label: isHindi ? 'सुरक्षा सेटिंग्स' : 'Security Settings', icon: <Lock className="w-4 h-4" /> },
    { id: 'shops', label: t('customer:home.nearbyStores'), icon: <Store className="w-4 h-4" />, badge: shops.length },
    { id: 'planner', label: isHindi ? 'मासिक प्लानर' : 'Monthly Planner', icon: <Calendar className="w-4 h-4" /> },
    { id: 'family_list', label: t('customer:dashboard.tabs.familyLists'), icon: <ListChecks className="w-4 h-4" /> },
    { id: 'subscriptions', label: t('customer:dashboard.tabs.subscriptions'), icon: <Repeat className="w-4 h-4" /> },
    { id: 'cart', label: t('common:nav.myCart'), icon: <ShoppingCart className="w-4 h-4" /> },
  ];

  const handleTabChange = (id: string) => {
    if (id === 'search') return navigate('/marketplace');
    if (id === 'cart') return setCartDrawerOpen(true);
    setActiveTab(id);
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingAddrId) {
        await api.patch(`/addresses/${editingAddrId}`, addrForm);
        showOk(isHindi ? 'पता अपडेट किया गया' : 'Address updated & checkout validated');
      } else {
        await api.post('/addresses', addrForm);
        showOk(isHindi ? 'नया पता जोड़ा गया' : 'Delivery address added');
      }
      setEditingAddrId(null);
      setAddrForm({ ...addrForm, line1: '', line2: '', landmark: '', isDefault: false });
      await qc.invalidateQueries({ queryKey: ['addresses'] });
    } catch (err) {
      showErr(err);
    }
  };

  const handleRequestContactOtp = async () => {
    if (!/^[6-9]\d{9}$/.test(contactMobileInput)) {
      showErr(isHindi ? 'मान्य 10-अंकीय मोबाइल नंबर दर्ज करें।' : 'Enter a valid 10-digit Indian mobile number.');
      return;
    }
    try {
      const res = await api.post('/auth/contact/request-otp', { newMobile: contactMobileInput });
      setContactOtpSent(true);
      setContactOtpHint(res.data.data?.devModeHint || '');
      showOk(isHindi ? 'नए मोबाइल नंबर पर OTP भेजा गया है।' : 'Verification OTP sent to your new mobile number.');
    } catch (err) {
      showErr(err);
    }
  };

  const handleVerifyContactMobile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.post('/auth/contact/verify-update', {
        newMobile: contactMobileInput,
        otpCode: contactOtpCode,
      });
      if (user && accessToken) {
        setAuth({ accessToken, refreshToken: refreshToken || undefined, user: { ...user, mobile: res.data.data.mobile } });
      }
      setContactMobileInput('');
      setContactOtpCode('');
      setContactOtpSent(false);
      setContactOtpHint('');
      showOk(isHindi ? 'सत्यापित मोबाइल नंबर सफलतापूर्वक अपडेट किया गया।' : 'Verified mobile number updated successfully.');
      await qc.invalidateQueries({ queryKey: ['auth-login-history'] });
    } catch (err) {
      showErr(err);
    }
  };

  const sidebarProfile = (
    <div className="relative overflow-hidden rounded-xl bg-gradient-to-br from-blue-50/95 via-sky-50/80 to-amber-50/65 border border-blue-100/80 p-3.5">
      <div className="flex items-center gap-3">
        {user?.profilePhotoUrl ? (
          <img src={user.profilePhotoUrl} alt={customerDisplayName} className="w-11 h-11 rounded-full object-cover border border-blue-200 shrink-0" />
        ) : (
          <div className="w-11 h-11 rounded-full bg-blue-600 text-white font-black flex items-center justify-center text-sm shrink-0">
            {customerDisplayName.slice(0, 2).toUpperCase()}
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-extrabold text-sm text-slate-900 truncate">{customerDisplayName}</div>
          <div className="text-[11px] font-semibold text-slate-600 truncate">+91 {user?.mobile}</div>
          {user?.email && <div className="text-[10px] text-slate-500 truncate">{user.email}</div>}
        </div>
      </div>
      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
        <StatusPill status={user?.status || 'active'} />
        <span className="font-bold text-blue-700 truncate bg-white/80 px-2 py-0.5 rounded-full border border-blue-100">
          <MapPin className="w-3 h-3 inline mr-0.5" /> {pincode}
        </span>
      </div>
    </div>
  );

  const sidebarFooter = (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-1 bg-slate-50 p-1 rounded-xl border border-slate-200 text-xs">
        <button
          type="button"
          onClick={() => void changeLanguage('en')}
          className={`flex-1 py-1 rounded-lg font-bold ${language === 'en' ? 'bg-blue-600 text-white' : 'text-slate-600'}`}
        >
          English
        </button>
        <button
          type="button"
          onClick={() => void changeLanguage('hi')}
          className={`flex-1 py-1 rounded-lg font-bold ${language === 'hi' ? 'bg-blue-600 text-white' : 'text-slate-600'}`}
        >
          हिंदी
        </button>
      </div>
      <Button
        size="sm"
        variant="outline"
        className="w-full text-rose-700 border-rose-200 hover:bg-rose-50"
        onClick={async () => {
          try {
            if (refreshToken) await api.post('/auth/logout', { refreshToken });
          } catch {
            // ensure local auth still clears cleanly
          }
          logout();
          navigate('/login');
        }}
      >
        <LogOut className="w-3.5 h-3.5 mr-1.5" /> {isHindi ? 'लॉगआउट' : 'Logout'}
      </Button>
    </div>
  );

  return (
    <DashboardShell
      title={t('customer:dashboard.welcome', { name: customerFirstName })}
      subtitle={`${isHindi ? 'स्थान:' : 'Location:'} ${pincode} • ${areaName}`}
      roleBadge={t('customer:dashboard.title')}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      sidebarProfile={sidebarProfile}
      sidebarFooter={sidebarFooter}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">{msg}</div>}
      {errMsg && <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800">{errMsg}</div>}

      {needsRealName && (
        <Card className="p-4 border border-amber-200/90 bg-gradient-to-r from-amber-50/80 via-white to-blue-50/70">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const clean = quickName.trim();
              if (clean.length < 2 || isPhoneLikeName(clean, user?.mobile)) {
                showErr(isHindi ? 'कृपया मान्य पूरा नाम दर्ज करें।' : 'Please enter your real full name.');
                return;
              }
              setSavingQuickName(true);
              try {
                const res = await api.patch('/auth/profile', { fullName: clean });
                if (user && accessToken) {
                  setAuth({
                    accessToken,
                    refreshToken: refreshToken || undefined,
                    user: { ...user, fullName: res.data?.data?.fullName || clean },
                  });
                }
                setProfileForm((f) => ({ ...f, fullName: clean }));
                setQuickName('');
                showOk(isHindi ? 'आपका नाम सफलतापूर्वक सहेजा गया!' : 'Your name has been saved to your profile!');
              } catch (err) {
                showErr(err);
              } finally {
                setSavingQuickName(false);
              }
            }}
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div>
              <p className="text-xs font-extrabold text-slate-900">
                {isHindi ? 'अपने खाते में अपना नाम जोड़ें' : 'Add your name to personalize your RashanHub profile'}
              </p>
              <p className="text-[11px] text-slate-600">
                {isHindi ? 'फ़ोन नंबर की जगह आपका नाम सभी जगह दिखाई देगा।' : 'Your display name will appear across your dashboard and orders.'}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <input
                required
                value={quickName}
                onChange={(e) => setQuickName(e.target.value)}
                placeholder={isHindi ? 'अपना पूरा नाम लिखें' : 'Enter your full name'}
                className="px-3 py-1.5 rounded-xl border border-slate-300 bg-white text-xs font-semibold w-48"
              />
              <Button type="submit" size="sm" loading={savingQuickName}>
                {isHindi ? 'नाम सहेजें' : 'Save Name'}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {/* 1. OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Date Filter Bar */}
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">{t('customer:dashboard.welcome', { name: customerFirstName })}</h2>
              <p className="text-xs text-slate-500">{pincode} • {areaName}</p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              {([
                ['today', isHindi ? 'आज' : 'Today'],
                ['7d', isHindi ? '7 दिन' : 'Last 7 Days'],
                ['30d', isHindi ? '30 दिन' : 'Last 30 Days'],
                ['90d', isHindi ? '90 दिन' : 'Last 90 Days'],
                ['all', isHindi ? 'सभी' : 'All Time'],
                ['custom', isHindi ? 'कस्टम' : 'Custom Range'],
              ] as const).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setDashRange(key)}
                  className={`px-2.5 py-1.5 rounded-lg font-bold border ${dashRange === key ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
                >
                  {label}
                </button>
              ))}
              {dashRange === 'custom' && (
                <div className="flex items-center gap-1.5">
                  <input type="date" value={dashFrom} onChange={(e) => setDashFrom(e.target.value)} className="px-2 py-1 border rounded-lg" />
                  <input type="date" value={dashTo} onChange={(e) => setDashTo(e.target.value)} className="px-2 py-1 border rounded-lg" />
                  <Button size="sm" onClick={() => void refetchOverview()}>Apply</Button>
                </div>
              )}
            </div>
          </Card>

          {/* Primary KPIs */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label={isHindi ? 'कुल ऑर्डर' : 'Total Orders'} value={stats.totalOrders} icon={<Package className="w-5 h-5" />} />
            <StatCard label={t('customer:dashboard.activeOrders')} value={stats.activeOrders} tone="blue" icon={<Truck className="w-5 h-5" />} />
            <StatCard label={isHindi ? 'पूर्ण ऑर्डर' : 'Completed Orders'} value={stats.completedOrders} tone="green" icon={<ShoppingBag className="w-5 h-5" />} />
            <StatCard label={isHindi ? 'रद्द ऑर्डर' : 'Cancelled Orders'} value={stats.cancelledOrders} tone="slate" icon={<Clock className="w-5 h-5" />} />
            <StatCard label={isHindi ? 'कुल बचत' : 'Total Savings'} value={formatINR(stats.totalSavingsPaise)} subtext={isHindi ? 'पूर्ण ऑर्डरों पर छूट व MRP बचत' : 'Verified completed order discounts'} tone="green" icon={<Tag className="w-5 h-5" />} />
            <StatCard
              label={isHindi ? 'क्रेडिट बकाया (समग्र)' : 'Credit Outstanding (Aggregate)'}
              value={formatINR(stats.aggregateCreditOutstandingPaise)}
              subtext={`Khata: ${formatINR(stats.retailerOutstandingPaise)} | Lender: ${formatINR(stats.lenderOutstandingPaise)}`}
              tone="amber"
              icon={<BookOpenCheck className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'आगामी पुनर्भुगतान' : 'Upcoming Repayments'}
              value={formatINR(stats.upcomingRepaymentsPaise)}
              subtext={`${stats.upcomingRepaymentsCount} upcoming • ${stats.overdueObligationsCount} overdue`}
              tone="amber"
              icon={<Calendar className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'वॉलेट बैलेंस' : 'Wallet Balance'}
              value={formatINR(stats.walletBalancePaise)}
              subtext={`${rewardsData?.loyaltyPoints || 0} pts • Cashback ${formatINR(stats.cashbackTotalPaise || 0)}`}
              tone="blue"
              icon={<Wallet className="w-5 h-5" />}
            />
          </div>

          {/* Interactive Overview Widgets Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div className="xl:col-span-7 space-y-5">
              {/* Recent Orders & Active Order Tracking */}
              <Card className="p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <h3 className="text-base font-extrabold text-slate-900">{isHindi ? 'हालिया ऑर्डर और लाइव ट्रैकिंग' : 'Recent Orders & Active Tracking'}</h3>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('orders')}>{t('common:actions.viewAll')}</Button>
                </div>
                {(overviewData?.recentOrders || []).length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">{isHindi ? 'चयनित अवधि में कोई ऑर्डर नहीं मिला।' : 'No orders found for selected period.'}</p>
                ) : (
                  <div className="divide-y text-xs">
                    {(overviewData?.recentOrders || []).map((o: any) => (
                      <div key={o._id} className="py-2.5 flex flex-wrap justify-between items-center gap-2">
                        <div>
                          <button type="button" onClick={() => navigate(`/orders/${o._id}`)} className="font-bold text-blue-700 hover:underline">
                            {o.orderNumber}
                          </button>
                          <div className="text-[11px] text-slate-500">{o.sellerName} • {o.itemCount} item(s) • {formatDateIST(o.createdAt)}</div>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusPill status={o.status} />
                          <span className="font-bold">{formatINR(o.totalPaise)}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Separated Credit Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <Card className="p-4 border-l-4 border-l-blue-600 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-extrabold text-slate-900">{isHindi ? 'रिटेलर खाता क्रेडिट' : 'Retailer Khata Credit'}</span>
                    <Button size="sm" variant="ghost" onClick={() => { setCreditSubTab('retailer'); setActiveTab('credit'); }}>Open</Button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>{isHindi ? 'सीमा:' : 'Limit:'} <strong>{formatINR(overviewData?.creditSummary?.retailer?.limitPaise || 0)}</strong></div>
                    <div>{isHindi ? 'उपलब्ध:' : 'Available:'} <strong className="text-emerald-700">{formatINR(overviewData?.creditSummary?.retailer?.availablePaise || 0)}</strong></div>
                    <div>{isHindi ? 'बकाया:' : 'Outstanding:'} <strong className="text-rose-600">{formatINR(overviewData?.creditSummary?.retailer?.outstandingPaise || 0)}</strong></div>
                    <div>{isHindi ? 'आगामी:' : 'Upcoming:'} <strong>{formatINR(overviewData?.creditSummary?.retailer?.upcomingPaise || 0)}</strong></div>
                  </div>
                  {overviewData?.creditSummary?.retailer?.isOverLimit && (
                    <div className="text-[11px] font-bold text-rose-700 bg-rose-50 px-2 py-1 rounded-lg">
                      {isHindi ? 'सीमा से अधिक बकाया — उपलब्ध क्रेडिट ₹0' : `Over-limit by ${formatINR(overviewData.creditSummary.retailer.overLimitPaise || 0)}`}
                    </div>
                  )}
                </Card>
                <Card className="p-4 border-l-4 border-l-amber-500 space-y-2 text-xs">
                  <div className="flex justify-between items-center">
                    <span className="font-extrabold text-slate-900">{isHindi ? 'थर्ड-पार्टी ऋणदाता क्रेडिट' : 'Lender Credit Facilities'}</span>
                    <Button size="sm" variant="ghost" onClick={() => { setCreditSubTab('lender'); setActiveTab('credit'); }}>Open</Button>
                  </div>
                  <div>Limit: <strong>{formatINR(overviewData?.creditSummary?.lender?.limitPaise || 0)}</strong></div>
                  <div>Outstanding: <strong className="text-rose-600">{formatINR(overviewData?.creditSummary?.lender?.outstandingPaise || 0)}</strong></div>
                  <div>Upcoming: <strong>{formatINR(overviewData?.creditSummary?.lender?.upcomingPaise || 0)}</strong></div>
                </Card>
              </div>

              {/* Recent Transactions */}
              <Card className="p-5 space-y-3">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'हालिया लेनदेन' : 'Recent Transactions'}</h3>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('wallet')}>{isHindi ? 'वॉलेट देखें' : 'View Wallet'}</Button>
                </div>
                {(overviewData?.recentTransactions || []).length === 0 ? (
                  <p className="text-xs text-slate-500">No recent wallet or credit transactions.</p>
                ) : (
                  <div className="divide-y text-xs">
                    {(overviewData?.recentTransactions || []).slice(0, 5).map((tx: any) => (
                      <div key={tx.id} className="py-2 flex justify-between items-center">
                        <div>
                          <span className="font-bold">{tx.reference}</span> • <Badge tone={tx.source === 'wallet' ? 'blue' : 'amber'}>{tx.source.replace('_', ' ')}</Badge>
                          <div className="text-[11px] text-slate-500">{tx.description}</div>
                        </div>
                        <span className="font-bold">{formatINR(tx.amountPaise)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            <div className="xl:col-span-5 space-y-5">
              {/* Upcoming Repayments Widget */}
              <Card className="p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'आगामी पुनर्भुगतान अनुसूची' : 'Upcoming Repayments'}</h3>
                  <Button size="sm" variant="outline" onClick={() => { setCreditSubTab('upcoming'); setActiveTab('credit'); }}>View All</Button>
                </div>
                {(overviewData?.upcomingRepayments || []).length === 0 ? (
                  <p className="text-slate-500">No upcoming repayments due.</p>
                ) : (
                  <div className="divide-y">
                    {(overviewData?.upcomingRepayments || []).slice(0, 4).map((u: any) => (
                      <div key={u.id} className="py-2 flex justify-between items-center">
                        <div>
                          <div className="font-bold">{u.creditorName} <Badge tone={u.creditType === 'retailer' ? 'blue' : 'amber'}>{u.creditType}</Badge></div>
                          <div className="text-[11px] text-slate-500">Due: {formatDateIST(u.dueDate)}</div>
                        </div>
                        <span className="font-extrabold text-rose-600">{formatINR(u.amountPaise)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Rewards, Cashback, Wishlist & Support Shortcut Widgets */}
              <Card className="p-5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'कूपन, कैशबैक और सहायता' : 'Offers, Cashback & Support'}</h3>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('coupons')}>All Rewards</Button>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setActiveTab('wallet')} className="p-3 rounded-xl bg-slate-50 border text-left hover:bg-blue-50">
                    <div className="text-slate-500">Cashback Earned</div>
                    <div className="font-extrabold text-emerald-700 text-sm">{formatINR(overviewData?.cashbackSummary?.totalEarnedPaise || 0)}</div>
                  </button>
                  <button type="button" onClick={() => setActiveTab('coupons')} className="p-3 rounded-xl bg-slate-50 border text-left hover:bg-blue-50">
                    <div className="text-slate-500">Loyalty Points</div>
                    <div className="font-extrabold text-blue-700 text-sm">{overviewData?.loyaltySummary?.availablePoints || 0} pts</div>
                  </button>
                  <button type="button" onClick={() => setActiveTab('wishlist')} className="p-3 rounded-xl bg-slate-50 border text-left hover:bg-blue-50">
                    <div className="text-slate-500">Saved Wishlist</div>
                    <div className="font-extrabold text-slate-900 text-sm">{wishlist.length} item(s)</div>
                  </button>
                  <button type="button" onClick={() => setActiveTab('support')} className="p-3 rounded-xl bg-slate-50 border text-left hover:bg-blue-50">
                    <div className="text-slate-500">Open Support Tickets</div>
                    <div className="font-extrabold text-amber-700 text-sm">{stats.openSupportTicketsCount || 0}</div>
                  </button>
                </div>
                {(overviewData?.availableCoupons || []).slice(0, 2).map((c: any) => (
                  <div key={c._id} className="p-2.5 rounded-xl border border-dashed border-blue-300 bg-blue-50/40 flex justify-between items-center">
                    <div><strong className="text-blue-700">{c.code}</strong> — {c.title}</div>
                    <Button size="sm" variant="ghost" onClick={() => { void navigator.clipboard.writeText(c.code); showOk(`Copied ${c.code}`); }}>Copy</Button>
                  </div>
                ))}
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* 2. MY PROFILE */}
      {activeTab === 'profile' && (
        <div className="space-y-5">
          <Card className="p-6 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-4 border-b pb-4">
              <div className="flex items-center gap-4">
                {profileForm.profilePhotoUrl ? (
                  <img src={profileForm.profilePhotoUrl} alt={customerDisplayName} className="w-16 h-16 rounded-full object-cover border-2 border-blue-200" />
                ) : (
                  <div className="w-16 h-16 rounded-full bg-blue-600 text-white font-black flex items-center justify-center text-xl">
                    {customerDisplayName.slice(0, 2).toUpperCase()}
                  </div>
                )}
                <div>
                  <h2 className="text-lg font-extrabold text-slate-900">{customerDisplayName}</h2>
                  <p className="text-xs text-slate-500">
                    +91 {user?.mobile} • {user?.email || 'No email'} • Registered {user?.createdAt ? formatDateIST(user.createdAt) : 'Active Member'}
                  </p>
                </div>
              </div>
              <ImageUploadInput
                folder="kiranasetu/avatars"
                label={isHindi ? 'प्रोफ़ाइल फोटो बदलें' : 'Upload Profile Photo'}
                value={profileForm.profilePhotoUrl}
                onUploaded={(url) => setProfileForm((f) => ({ ...f, profilePhotoUrl: url }))}
              />
            </div>

            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const cleanName = profileForm.fullName.trim();
                  if (cleanName && isPhoneLikeName(cleanName, user?.mobile)) {
                    showErr(isHindi ? 'कृपया मान्य पूरा नाम दर्ज करें।' : 'Please enter your real full name, not a phone number.');
                    return;
                  }
                  const res = await api.patch('/auth/profile', {
                    ...(cleanName ? { fullName: cleanName } : {}),
                    ...(profileForm.email.trim() ? { email: profileForm.email.trim() } : {}),
                    profilePhotoUrl: profileForm.profilePhotoUrl || undefined,
                    dateOfBirth: profileForm.dateOfBirth || undefined,
                    ...(profileForm.gender ? { gender: profileForm.gender } : {}),
                  });
                  if (user && accessToken) {
                    setAuth({
                      accessToken,
                      refreshToken: refreshToken || undefined,
                      user: { ...user, ...res.data?.data },
                    });
                  }
                  showOk(isHindi ? 'प्रोफ़ाइल विवरण सफलतापूर्वक अपडेट किया गया।' : 'Profile details updated successfully.');
                } catch (err) {
                  showErr(err);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl text-xs"
            >
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'पूरा नाम' : 'Full Name'}</label>
                <input value={profileForm.fullName} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'ईमेल पता' : 'Email Address'}</label>
                <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'जन्म तिथि' : 'Date of Birth'}</label>
                <input type="date" value={profileForm.dateOfBirth} onChange={(e) => setProfileForm({ ...profileForm, dateOfBirth: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'लिंग' : 'Gender'}</label>
                <select value={profileForm.gender} onChange={(e) => setProfileForm({ ...profileForm, gender: e.target.value })} className="w-full px-3 py-2 border rounded-xl bg-white text-sm">
                  <option value="">Prefer not to say</option>
                  <option value="male">Male</option>
                  <option value="female">Female</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <div className="sm:col-span-2 flex flex-wrap gap-3 items-center">
                <Button type="submit" size="sm">{isHindi ? 'प्रोफ़ाइल सहेजें' : 'Save Profile Changes'}</Button>
                <span className="text-slate-500">Role: <strong>{translateRole(user?.activeRole, t)}</strong></span>
              </div>
            </form>

            {/* OTP-Verified Mobile Number Update */}
            <div className="pt-4 border-t border-slate-100 space-y-3 max-w-2xl text-xs">
              <h3 className="font-extrabold text-sm text-slate-900 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-blue-600" /> {isHindi ? 'मोबाइल नंबर बदलें (OTP सत्यापन आवश्यक)' : 'Change Registered Mobile Number (OTP Verified)'}
              </h3>
              <form onSubmit={handleVerifyContactMobile} className="flex flex-wrap gap-2 items-center">
                <input
                  maxLength={10}
                  placeholder={isHindi ? 'नया 10-अंकीय मोबाइल नंबर' : 'New 10-digit mobile number'}
                  value={contactMobileInput}
                  onChange={(e) => setContactMobileInput(e.target.value.replace(/\D/g, ''))}
                  className="px-3 py-2 border rounded-xl w-52"
                />
                <Button type="button" size="sm" variant="outline" onClick={handleRequestContactOtp}>
                  {isHindi ? 'OTP भेजें' : 'Send Verification OTP'}
                </Button>
                {contactOtpSent && (
                  <>
                    <input
                      maxLength={6}
                      required
                      placeholder="6-digit OTP"
                      value={contactOtpCode}
                      onChange={(e) => setContactOtpCode(e.target.value.replace(/\D/g, ''))}
                      className="px-3 py-2 border rounded-xl w-32"
                    />
                    <Button type="submit" size="sm">{isHindi ? 'सत्यापित कर अपडेट करें' : 'Verify & Update Mobile'}</Button>
                  </>
                )}
              </form>
              {contactOtpHint && <p className="text-[11px] text-amber-700 font-semibold">{contactOtpHint}</p>}
            </div>

            <div className="p-4 rounded-xl bg-sky-50/60 border border-sky-200 space-y-2 max-w-md">
              <label className="block text-xs font-extrabold text-slate-800">{t('customer:dashboard.preferredLangLabel')}</label>
              <div className="flex gap-2">
                <Button size="sm" variant={language === 'en' ? 'primary' : 'outline'} onClick={() => { void changeLanguage('en'); showOk('Language preference saved: English'); }}>
                  English (EN)
                </Button>
                <Button size="sm" variant={language === 'hi' ? 'primary' : 'outline'} onClick={() => { void changeLanguage('hi'); showOk('खाता भाषा हिंदी में सहेजी गई'); }}>
                  हिंदी (HI)
                </Button>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* 3. SECURITY SETTINGS */}
      {(activeTab === 'security' || activeTab === 'settings') && (
        <div className="space-y-5">
          <Card className="p-6 space-y-5 text-xs">
            <h2 className="text-lg font-extrabold text-slate-900 flex items-center gap-2">
              <Lock className="w-5 h-5 text-blue-600" /> {isHindi ? 'खाता सुरक्षा और सत्र प्रबंधन' : 'Account Security & Active Sessions'}
            </h2>

            <div className="max-w-xl space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'पासवर्ड बदलें' : 'Change Password'}</h3>
                <a href="/forgot-password" className="text-blue-600 font-bold hover:underline">{isHindi ? 'पासवर्ड भूल गए?' : 'Forgot Password?'}</a>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api.post('/auth/change-password', pwdForm);
                    setPwdForm({ currentPassword: '', newPassword: '' });
                    showOk(isHindi ? 'पासवर्ड सफलतापूर्वक बदला गया' : 'Password updated successfully');
                  } catch (err) {
                    showErr(err);
                  }
                }}
                className="grid grid-cols-1 sm:grid-cols-3 gap-2"
              >
                <input type="password" placeholder="Current Password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} className="px-3 py-2 border rounded-xl" />
                <input type="password" required minLength={6} placeholder="New Password (min 6)" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} className="px-3 py-2 border rounded-xl" />
                <Button type="submit" size="sm" variant="outline">{isHindi ? 'अपडेट करें' : 'Update Password'}</Button>
              </form>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border flex flex-wrap justify-between items-center gap-3 max-w-xl">
              <div>
                <div className="font-extrabold text-sm text-slate-900">{isHindi ? 'दो-कारक सुरक्षा (2FA / OTP सत्यापन)' : 'Two-Factor Account Protection'}</div>
                <p className="text-slate-500">Require OTP / enhanced security checks on sensitive actions.</p>
              </div>
              <Button
                size="sm"
                variant={user?.twoFactorEnabled ? 'primary' : 'outline'}
                onClick={async () => {
                  try {
                    const nextVal = !Boolean(user?.twoFactorEnabled);
                    const res = await api.patch('/auth/security', { twoFactorEnabled: nextVal });
                    if (user && accessToken) {
                      setAuth({ accessToken, refreshToken: refreshToken || undefined, user: { ...user, twoFactorEnabled: res.data.data.twoFactorEnabled } });
                    }
                    showOk(`Two-Factor Security ${nextVal ? 'Enabled' : 'Disabled'}`);
                  } catch (err) {
                    showErr(err);
                  }
                }}
              >
                {user?.twoFactorEnabled ? 'Enabled (Click to Disable)' : 'Enable 2FA'}
              </Button>
            </div>

            <div className="pt-2 border-t space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-sm text-slate-900">Active Sessions ({sessions.length})</h3>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await api.post('/auth/logout-all');
                    logout();
                    navigate('/login');
                  }}
                >
                  Logout All Devices
                </Button>
              </div>
              {sessions.map((s: { _id: string; userAgent?: string; ipAddress?: string; createdAt: string }) => (
                <div key={s._id} className="p-2.5 rounded-xl bg-surface flex justify-between items-center">
                  <span className="truncate max-w-md">{s.userAgent || 'Browser Session'} • {s.ipAddress} ({formatDateIST(s.createdAt)})</span>
                  <Button size="sm" variant="ghost" onClick={async () => { await api.delete(`/auth/sessions/${s._id}`); qc.invalidateQueries({ queryKey: ['auth-sessions'] }); }}>
                    Revoke
                  </Button>
                </div>
              ))}
            </div>

            {/* Login History & Security Audit Trail */}
            {loginHistoryData && (
              <div className="pt-3 border-t grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <h4 className="font-extrabold text-slate-900 mb-2">Recent Login Activity</h4>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {(loginHistoryData.logins || []).map((lg: any) => (
                      <div key={lg._id} className="p-2 rounded-lg bg-slate-50 border flex justify-between">
                        <span>{lg.device || 'Device'} ({lg.browser}) • {lg.ipAddress}</span>
                        <Badge tone={lg.loginStatus === 'success' ? 'green' : 'red'}>{lg.loginStatus}</Badge>
                      </div>
                    ))}
                  </div>
                </div>
                <div>
                  <h4 className="font-extrabold text-slate-900 mb-2">Security Events</h4>
                  <div className="space-y-1.5 max-h-48 overflow-y-auto">
                    {(loginHistoryData.securityEvents || []).map((ev: any) => (
                      <div key={ev._id} className="p-2 rounded-lg bg-slate-50 border flex justify-between">
                        <span className="font-semibold">{ev.action}</span>
                        <span className="text-slate-500">{formatDateIST(ev.createdAt)}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            <AssignedAgreementsPanel onNotify={(m) => showOk(m)} />

            <Button
              variant="danger"
              size="sm"
              onClick={async () => {
                if (window.confirm(isHindi ? 'क्या आप स्थायी खाता हटाने का अनुरोध करना चाहते हैं?' : 'Request permanent account deletion?')) {
                  await api.post('/auth/delete-account');
                  showOk(isHindi ? 'खाता हटाने का अनुरोध दर्ज हो गया है।' : 'Account deletion request recorded.');
                }
              }}
            >
              {isHindi ? 'खाता हटाने का अनुरोध करें' : 'Request Account Deletion'}
            </Button>
          </Card>

          <RoleAnalyticsPanel role="customer" />
        </div>
      )}

      {/* 4. MY ADDRESSES */}
      {activeTab === 'addresses' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">
              {editingAddrId ? (isHindi ? 'पता संपादित करें' : 'Edit Delivery Address') : (isHindi ? 'नया डिलीवरी पता जोड़ें' : 'Add Delivery Address')}
            </h3>
            <form onSubmit={handleSaveAddress} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <select
                value={addrForm.addressType}
                onChange={(e) => {
                  const val = e.target.value as 'home' | 'office' | 'other';
                  setAddrForm({ ...addrForm, addressType: val, label: val === 'home' ? 'Home' : val === 'office' ? 'Office' : 'Other' });
                }}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="home">Home</option>
                <option value="office">Office</option>
                <option value="other">Other</option>
              </select>
              <input required placeholder="Label (Home/Office/Other)" value={addrForm.label} onChange={(e) => setAddrForm({ ...addrForm, label: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="Recipient Name" value={addrForm.recipientName} onChange={(e) => setAddrForm({ ...addrForm, recipientName: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required maxLength={10} placeholder="Mobile" value={addrForm.mobile} onChange={(e) => setAddrForm({ ...addrForm, mobile: e.target.value.replace(/\D/g, '') })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="House/Flat No & Street *" value={addrForm.line1} onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl" />
              <input placeholder="Locality / Area" value={addrForm.line2} onChange={(e) => setAddrForm({ ...addrForm, line2: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="Landmark" value={addrForm.landmark} onChange={(e) => setAddrForm({ ...addrForm, landmark: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="Pincode (6 digits)" maxLength={6} value={addrForm.pincode} onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value.replace(/\D/g, '') })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="City" value={addrForm.city} onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 bg-surface p-2.5 rounded-xl border border-slate-200">
                <span>Map Pin: <strong>{addrForm.lat.toFixed(4)}, {addrForm.lng.toFixed(4)}</strong></span>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    if (navigator.geolocation) {
                      navigator.geolocation.getCurrentPosition((pos) =>
                        setAddrForm((f) => ({ ...f, lat: Number(pos.coords.latitude.toFixed(4)), lng: Number(pos.coords.longitude.toFixed(4)) }))
                      );
                    }
                  }}
                >
                  <MapPin className="w-3.5 h-3.5 mr-1" /> Capture GPS Pin
                </Button>
              </div>
              <label className="sm:col-span-2 flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={addrForm.isDefault} onChange={(e) => setAddrForm({ ...addrForm, isDefault: e.target.checked })} />
                {isHindi ? 'इसे डिफ़ॉल्ट डिलीवरी पता बनाएँ' : 'Set as default delivery address'}
              </label>
              <div className="sm:col-span-2 flex gap-2">
                <Button type="submit">{editingAddrId ? 'Update Address' : 'Save Address'}</Button>
                {editingAddrId && <Button type="button" variant="ghost" onClick={() => setEditingAddrId(null)}>Cancel Edit</Button>}
              </div>
            </form>
          </Card>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {addresses.map((a: { _id: string; label: string; addressType?: string; recipientName: string; mobile: string; line1: string; line2?: string; landmark?: string; pincode: string; city: string; state?: string; isDefault?: boolean }) => (
              <Card key={a._id} className="p-4 flex justify-between items-start gap-2">
                <div className="text-xs space-y-1">
                  <div className="font-extrabold text-blue-700">
                    {a.label} ({a.addressType || 'home'}) • {a.pincode} {a.isDefault && <Badge tone="green">Default</Badge>}
                  </div>
                  <div className="font-bold text-slate-900">{a.recipientName} (+91 {a.mobile})</div>
                  <div className="text-slate-700">{a.line1}{a.line2 ? `, ${a.line2}` : ''}{a.landmark ? ` (Near ${a.landmark})` : ''}, {a.city}</div>
                </div>
                <div className="flex flex-col gap-1 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.post('/customer/delivery-location', { pincode: a.pincode, areaName: a.line1, city: a.city, state: a.state });
                      setLocation(a.pincode, `${a.line1}, ${a.city}`);
                      showOk(`Active delivery location switched to ${a.pincode}`);
                    }}
                  >
                    Select Delivery
                  </Button>
                  {!a.isDefault && (
                    <Button size="sm" variant="ghost" onClick={async () => { await api.patch(`/addresses/${a._id}`, { isDefault: true }); qc.invalidateQueries({ queryKey: ['addresses'] }); }}>
                      Set Default
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      setEditingAddrId(a._id);
                      setAddrForm({
                        label: a.label,
                        addressType: (a.addressType as 'home' | 'office' | 'other') || 'home',
                        recipientName: a.recipientName,
                        mobile: a.mobile,
                        line1: a.line1,
                        line2: a.line2 || '',
                        landmark: a.landmark || '',
                        pincode: a.pincode,
                        city: a.city,
                        state: a.state || 'Madhya Pradesh',
                        lat: 23.2599,
                        lng: 77.4126,
                        isDefault: Boolean(a.isDefault),
                      });
                    }}
                  >
                    Edit
                  </Button>
                  <Button size="sm" variant="ghost" onClick={async () => { await api.delete(`/addresses/${a._id}`); qc.invalidateQueries({ queryKey: ['addresses'] }); }}>
                    Remove
                  </Button>
                </div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {/* 5. MY ORDERS & ORDER TRACKING */}
      {(activeTab === 'orders' || activeTab === 'tracking') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">
                {activeTab === 'tracking'
                  ? isHindi
                    ? 'ऑर्डर ट्रैकिंग और लाइव डिलीवरी स्थिति'
                    : 'Order Tracking & Real-Time Delivery Status'
                  : `${t('customer:dashboard.tabs.orders')} & ${t('customer:dashboard.tabs.tracking')}`}
              </h2>
              <p className="text-xs text-slate-500">
                {isHindi
                  ? 'प्रत्येक ऑर्डर की वास्तविक समय स्थिति, स्टोर अपडेट और डिलीवरी विवरण देखें'
                  : 'Track real-time status milestones verified from retailer and delivery services'}
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => refetchOrders()}>
              {isHindi ? 'रिफ्रेश करें' : 'Refresh'}
            </Button>
          </div>

          <Card className="p-3.5 grid grid-cols-1 sm:grid-cols-4 gap-2 text-xs">
            <input
              placeholder={isHindi ? 'ऑर्डर ID खोजें...' : 'Search by Order ID...'}
              value={orderSearch}
              onChange={(e) => { setOrderSearch(e.target.value); setOrderPage(1); }}
              className="px-3 py-2 border rounded-xl"
            />
            <select value={orderPayFilter} onChange={(e) => { setOrderPayFilter(e.target.value); setOrderPage(1); }} className="px-3 py-2 border rounded-xl bg-white">
              <option value="all">{isHindi ? 'सभी भुगतान स्थितियाँ' : 'All Payment Statuses'}</option>
              <option value="paid">{isHindi ? 'भुगतान पूर्ण' : 'Paid'}</option>
              <option value="authorized">{isHindi ? 'अधिकृत' : 'Authorized'}</option>
              <option value="pending">{isHindi ? 'लंबित' : 'Pending'}</option>
              <option value="refunded">{isHindi ? 'रिफंड किया गया' : 'Refunded'}</option>
            </select>
            <input type="date" value={orderFrom} onChange={(e) => { setOrderFrom(e.target.value); setOrderPage(1); }} className="px-3 py-2 border rounded-xl" />
            <input type="date" value={orderTo} onChange={(e) => { setOrderTo(e.target.value); setOrderPage(1); }} className="px-3 py-2 border rounded-xl" />
          </Card>

          <div className="flex flex-wrap gap-1.5">
            {ORDER_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => { setOrderStatusFilter(st); setOrderPage(1); }}
                className={`px-3 py-1 rounded-full text-xs font-bold capitalize border transition ${
                  orderStatusFilter === st ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-surface'
                }`}
              >
                {st === 'all'
                  ? isHindi ? 'सभी ऑर्डर' : 'All Orders'
                  : st === 'active'
                    ? isHindi ? 'सक्रिय ऑर्डर' : 'Active Orders'
                    : st === 'return_refund'
                      ? isHindi ? 'रिटर्न / रिफंड' : 'Return / Refund'
                      : translateStatus(st, t)}
              </button>
            ))}
          </div>

          {ordersLoading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((sk) => (
                <Card key={sk} className="p-5 animate-pulse space-y-2.5">
                  <div className="h-4 w-44 bg-slate-200 rounded" />
                  <div className="h-3 w-72 bg-slate-100 rounded" />
                  <div className="h-8 w-36 bg-slate-100 rounded-xl" />
                </Card>
              ))}
            </div>
          ) : ordersError ? (
            <Card className="p-6 text-center space-y-2 border-rose-200 bg-rose-50">
              <p className="text-sm font-bold text-rose-800">
                {isHindi ? 'ऑर्डर लोड करने में समस्या हुई।' : 'Failed to load orders from server.'}
              </p>
              <Button size="sm" variant="outline" onClick={() => refetchOrders()}>
                {isHindi ? 'पुनः प्रयास करें' : 'Retry'}
              </Button>
            </Card>
          ) : orders.length === 0 ? (
            <EmptyState
              title={isHindi ? 'कोई ऑर्डर नहीं मिला' : t('common:states.emptyTitle')}
              description={isHindi ? 'चयनित फ़िल्टर के लिए कोई ऑर्डर उपलब्ध नहीं है।' : t('common:states.emptySubtitle')}
            />
          ) : (
            orders.map((o: any) => (
              <Card key={o._id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    {o.sellerLogoUrl ? (
                      <img src={o.sellerLogoUrl} alt={o.sellerName || 'Store'} className="w-11 h-11 rounded-xl object-cover border border-slate-200 shrink-0" />
                    ) : (
                      <div className="w-11 h-11 rounded-xl bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                        <Store className="w-5 h-5 text-blue-600" />
                      </div>
                    )}
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-extrabold text-slate-900">{o.orderNumber}</span>
                        <span className="text-xs font-semibold text-blue-700">{o.sellerName || 'Local Store'}</span>
                      </div>
                      <div className="text-xs text-slate-500 mt-0.5">
                        {formatDateIST(o.createdAt)} • {translatePaymentMode(o.paymentMode, t)} • {translateStatus(o.paymentStatus, t)}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-2">
                        <span>{o.items.length} {isHindi ? 'उत्पाद' : 'product(s)'}</span>
                        {o.deliverySlotWindow ? (
                          <span className="text-blue-700 font-semibold">• {isHindi ? 'स्लॉट:' : 'Slot:'} {o.deliverySlotWindow}</span>
                        ) : o.estimatedDeliveryMins ? (
                          <span className="text-blue-700 font-semibold">• {isHindi ? 'अनुमानित डिलीवरी:' : 'Est. Delivery:'} ~{o.estimatedDeliveryMins} mins</span>
                        ) : null}
                        {o.deliveryAddress?.line1 && (
                          <span className="truncate max-w-xs">
                            • <MapPin className="w-3 h-3 inline -mt-0.5 mr-0.5" />
                            {o.deliveryAddress.line1}, {o.deliveryAddress.city} ({o.deliveryAddress.pincode})
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={o.status} />
                    <span className="font-black text-blue-700">{formatINR(o.totalPaise)}</span>
                  </div>
                </div>
                <p className="text-xs text-slate-600">
                  {isHindi ? 'आइटम:' : 'Items:'} {o.items.map((i: any) => `${i.name} ×${i.quantity}`).join(', ')}
                </p>
                <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
                  {o.statusHistory?.map((h: any, idx: number) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-surface border border-slate-200">
                      {translateStatus(h.status, t)} ({formatDateIST(h.timestamp)})
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button size="sm" onClick={() => navigate(`/orders/${o._id}`)}>
                    <Truck className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'विस्तृत ट्रैकिंग देखें' : 'View Tracking'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>
                    <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'इनवॉइस' : 'Invoice'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      try {
                        const res = await api.post(`/orders/${o._id}/reorder`);
                        const unavail: Array<{ name: string; reason: string }> = res.data.data?.unavailableItems || [];
                        if (unavail.length > 0) {
                          showOk(`Added ${res.data.data.addedCount} item(s). Unavailable: ${unavail.map((u) => `${u.name} (${u.reason})`).join(', ')}`);
                        } else {
                          showOk('Eligible items added to cart at current live prices');
                        }
                        await qc.invalidateQueries({ queryKey: ['cart'] });
                        setCartDrawerOpen(true);
                      } catch (err) {
                        showErr(err);
                      }
                    }}
                  >
                    {isHindi ? 'दोबारा ऑर्डर करें' : 'Reorder'}
                  </Button>
                  {['pending', 'accepted', 'confirmed'].includes(o.status) && (
                    <Button
                      size="sm"
                      variant="danger"
                      onClick={async () => {
                        await api.post(`/orders/${o._id}/cancel`, { reason: 'Customer cancelled from dashboard' });
                        await qc.invalidateQueries({ queryKey: ['my-orders'] });
                      }}
                    >
                      {isHindi ? 'ऑर्डर रद्द करें' : 'Cancel Order'}
                    </Button>
                  )}
                  {o.status === 'delivered' && (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={async () => {
                        const reason = window.prompt(isHindi ? 'रिफंड / रिटर्न कारण लिखें:' : 'Reason for return/refund request:');
                        if (!reason || reason.trim().length < 5) return;
                        try {
                          await api.post(`/orders/${o._id}/return-request`, { reason });
                          showOk(isHindi ? 'रिटर्न/रिफंड अनुरोध दर्ज हुआ।' : 'Return/refund request submitted.');
                          await qc.invalidateQueries({ queryKey: ['my-orders'] });
                        } catch (e) {
                          showErr(e);
                        }
                      }}
                    >
                      {isHindi ? 'रिटर्न / रिफंड' : 'Return / Refund'}
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}

          {orderPagination.pages > 1 && (
            <div className="flex justify-center items-center gap-3 text-xs pt-2">
              <Button size="sm" variant="outline" disabled={orderPage <= 1} onClick={() => setOrderPage((p) => p - 1)}>Prev</Button>
              <span>Page {orderPage} of {orderPagination.pages}</span>
              <Button size="sm" variant="outline" disabled={orderPage >= orderPagination.pages} onClick={() => setOrderPage((p) => p + 1)}>Next</Button>
            </div>
          )}
        </div>
      )}

      {/* 6. MY CREDIT (STRICTLY SEPARATE RETAILER & LENDER LEDGERS + UNIFIED VIEWS) */}
      {(activeTab === 'credit' || activeTab === 'khata' || activeTab === 'shopkeeper_credit' || activeTab === 'lender_credit' || activeTab === 'repayments') && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">{isHindi ? 'मेरा क्रेडिट (रिटेलर खाता एवं ऋणदाता)' : 'My Credit (Retailer Khata & Third-Party Lenders)'}</h2>
            <div className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv(
                    'retailer-khata-statement.csv',
                    ['Ref', 'Type', 'Amount (INR)', 'Balance After', 'Date'],
                    khataTxns.map((tx: any) => [tx.transactionRef, tx.type, (tx.amountPaise / 100).toFixed(2), (tx.balanceAfterPaise / 100).toFixed(2), tx.createdAt])
                  )
                }
              >
                <Download className="w-3.5 h-3.5 mr-1" /> Retailer CSV
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv(
                    'lender-credit-statement.csv',
                    ['Ref', 'Event', 'Amount (INR)', 'Status', 'Date'],
                    lenderTxns.map((tx: any) => [tx.transactionRef, tx.eventType, (tx.amountPaise / 100).toFixed(2), tx.status, tx.createdAt])
                  )
                }
              >
                <Download className="w-3.5 h-3.5 mr-1" /> Lender CSV
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {([
              ['retailer', isHindi ? 'रिटेलर क्रेडिट' : 'Retailer Credit'],
              ['lender', isHindi ? 'ऋणदाता क्रेडिट' : 'Lender Credit'],
              ['applications', `${isHindi ? 'क्रेडिट आवेदन' : 'Credit Applications'} (${khataRequests.length + lenderApps.length})`],
              ['transactions', isHindi ? 'क्रेडिट लेनदेन' : 'Credit Transactions'],
              ['repayments', isHindi ? 'पुनर्भुगतान इतिहास' : 'Repayment History'],
              ['upcoming', `${isHindi ? 'आगामी देय' : 'Upcoming Due'} (${khataUpcomingDue.length + lenderUpcomingObs.length})`],
              ['overdue', `${isHindi ? 'अतिदेय' : 'Overdue'} (${khataOverdueAccounts.length + lenderOverdueObs.length})`],
            ] as [CreditSubTab, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCreditSubTab(id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${creditSubTab === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
              >
                {label}
              </button>
            ))}
          </div>

          {creditSubTab === 'retailer' && (
            <CustomerRetailerCreditPanel shops={shops} defaultShopId={params.get('shopId') || ''} onNotify={showOk} onError={showErr} />
          )}

          {creditSubTab === 'lender' && (
            <CustomerLenderCreditPanel onNotify={showOk} onError={showErr} fromCheckoutReturnUrl={params.get('from') === 'checkout' ? '/checkout' : undefined} />
          )}

          {creditSubTab === 'applications' && (
            <Card className="p-5 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900">All Credit Applications (Retailer Khata &amp; Third-Party Lenders)</h3>
              <div className="divide-y">
                {[
                  ...khataRequests.map((r: any) => ({
                    id: r._id,
                    ref: r.requestNumber,
                    creditType: 'Retailer Khata',
                    creditor: r.shopId?.name || 'Retail Store',
                    amount: r.requestedLimitPaise,
                    status: r.status,
                    date: r.createdAt,
                  })),
                  ...lenderApps.map((l: any) => ({
                    id: l._id,
                    ref: l.applicationNumber,
                    creditType: 'Third-Party Lender',
                    creditor: l.lenderCode,
                    amount: l.requestedAmountPaise,
                    status: l.status,
                    date: l.createdAt,
                  })),
                ].map((row) => (
                  <div key={row.id} className="py-2.5 flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <span className="font-bold font-mono">{row.ref}</span> • <Badge tone={row.creditType === 'Retailer Khata' ? 'blue' : 'amber'}>{row.creditType}</Badge> • {row.creditor}
                      <div className="text-slate-500">Requested: {formatINR(row.amount)} • {formatDateIST(row.date)}</div>
                    </div>
                    <StatusPill status={row.status} />
                  </div>
                ))}
              </div>
            </Card>
          )}

          {(creditSubTab === 'transactions' || creditSubTab === 'repayments') && (
            <Card className="p-5 space-y-2 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900 mb-2">
                {creditSubTab === 'repayments' ? 'Unified Repayment History (Separate Source Tags)' : 'Unified Credit Transactions (Separate Source Tags)'}
              </h3>
              {[
                ...khataTxns
                  .filter((tx: any) => (creditSubTab === 'repayments' ? ['repayment', 'partial_repayment', 'full_repayment'].includes(tx.type) : true))
                  .map((tx: any) => ({
                    id: tx._id,
                    ref: tx.transactionRef,
                    creditType: 'Retailer Khata',
                    creditor: tx.shopId?.name || 'Retail Store',
                    kind: tx.type,
                    amountPaise: tx.amountPaise,
                    status: tx.verificationStatus || 'verified',
                    date: tx.createdAt,
                  })),
                ...(creditSubTab === 'repayments'
                  ? lenderReps
                      .filter((r: any) => r.amountPaidPaise > 0)
                      .map((r: any) => ({
                        id: r._id,
                        ref: r.repaymentRef,
                        creditType: 'Third-Party Lender',
                        creditor: r.lenderCode,
                        kind: r.paymentMethod || 'repayment',
                        amountPaise: r.amountPaidPaise,
                        status: r.verificationStatus || r.paymentStatus,
                        date: r.paidAt || r.createdAt,
                      }))
                  : lenderTxns.map((lt: any) => ({
                      id: lt._id,
                      ref: lt.transactionRef || lt._id,
                      creditType: 'Third-Party Lender',
                      creditor: 'Partner Lender',
                      kind: lt.eventType,
                      amountPaise: lt.amountPaise,
                      status: lt.status,
                      date: lt.createdAt,
                    }))),
              ]
                .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
                .map((row) => (
                  <div key={row.id} className="flex flex-wrap justify-between py-2 border-b border-slate-100 gap-2">
                    <div>
                      <span className="font-bold font-mono">{row.ref}</span> • <Badge tone={row.creditType === 'Retailer Khata' ? 'blue' : 'amber'}>{row.creditType}</Badge> ({row.creditor}) • <span className="uppercase">{String(row.kind).replace(/_/g, ' ')}</span>
                      <div className="text-slate-400">{formatDateIST(row.date)}</div>
                    </div>
                    <div className="text-right">
                      <div className="font-extrabold">{formatINR(row.amountPaise)}</div>
                      <div className="text-[10px] text-slate-500">{row.status}</div>
                    </div>
                  </div>
                ))}
            </Card>
          )}

          {creditSubTab === 'upcoming' && (
            <div className="space-y-3 text-xs">
              {[
                ...khataObs.filter((o: any) => ['open', 'partial', 'partially_paid'].includes(o.status) && o.remainingPaise > 0).map((o: any) => ({
                  id: o._id,
                  type: 'Retailer Khata',
                  creditor: o.shopId?.name || 'Local Shop',
                  ref: o.obligationNumber,
                  due: o.dueDate,
                  remaining: o.remainingPaise,
                  tab: 'retailer' as CreditSubTab,
                })),
                ...lenderUpcomingObs.map((r: any) => ({
                  id: r._id,
                  type: 'Third-Party Lender',
                  creditor: r.lenderCode,
                  ref: r.repaymentRef,
                  due: r.dueDate,
                  remaining: r.remainingPaise,
                  tab: 'lender' as CreditSubTab,
                })),
              ].map((u) => (
                <Card key={u.id} className="p-4 flex justify-between items-center">
                  <div>
                    <div className="font-extrabold text-slate-900">{u.creditor} • <Badge tone={u.type === 'Retailer Khata' ? 'blue' : 'amber'}>{u.type}</Badge></div>
                    <div className="text-slate-500">{u.ref} • Due: {formatDateIST(u.due)}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="font-black text-blue-700 text-sm">{formatINR(u.remaining)}</span>
                    <Button size="sm" variant="outline" onClick={() => setCreditSubTab(u.tab)}>Pay</Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {creditSubTab === 'overdue' && (
            <div className="space-y-3 text-xs">
              {[
                ...khataObs.filter((o: any) => o.status === 'overdue' && o.remainingPaise > 0).map((o: any) => ({
                  id: o._id,
                  type: 'Retailer Khata',
                  creditor: o.shopId?.name || 'Local Shop',
                  orig: o.principalPaise,
                  paid: o.paidPaise,
                  rem: o.remainingPaise,
                  due: o.dueDate,
                  tab: 'retailer' as CreditSubTab,
                })),
                ...lenderOverdueObs.map((r: any) => ({
                  id: r._id,
                  type: 'Third-Party Lender',
                  creditor: r.lenderCode,
                  orig: r.amountDuePaise,
                  paid: r.amountPaidPaise,
                  rem: r.remainingPaise,
                  due: r.dueDate,
                  tab: 'lender' as CreditSubTab,
                })),
              ].length === 0 ? (
                <EmptyState title={isHindi ? 'कोई अतिदेय खाता नहीं' : 'No overdue obligations'} description="" />
              ) : (
                [
                  ...khataObs.filter((o: any) => o.status === 'overdue' && o.remainingPaise > 0).map((o: any) => ({
                    id: o._id, type: 'Retailer Khata', creditor: o.shopId?.name || 'Local Shop', orig: o.principalPaise, paid: o.paidPaise, rem: o.remainingPaise, due: o.dueDate, tab: 'retailer' as CreditSubTab,
                  })),
                  ...lenderOverdueObs.map((r: any) => ({
                    id: r._id, type: 'Third-Party Lender', creditor: r.lenderCode, orig: r.amountDuePaise, paid: r.amountPaidPaise, rem: r.remainingPaise, due: r.dueDate, tab: 'lender' as CreditSubTab,
                  })),
                ].map((o) => (
                  <Card key={o.id} className="p-4 flex flex-wrap justify-between items-center gap-2 border-rose-200 bg-rose-50/40">
                    <div>
                      <div className="font-extrabold text-slate-900">{o.creditor} • <Badge tone="red">{o.type}</Badge></div>
                      <div className="text-slate-600">Due: {formatDateIST(o.due)} • Original: {formatINR(o.orig)} • Paid: {formatINR(o.paid)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-black text-rose-700 text-sm">{formatINR(o.rem)}</span>
                      <Button size="sm" variant="danger" onClick={() => setCreditSubTab(o.tab)}>Repay Now</Button>
                    </div>
                  </Card>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* 7. MY WALLET */}
      {activeTab === 'wallet' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <StatCard label={isHindi ? 'उपलब्ध बैलेंस' : 'Available Balance'} value={formatINR(walletData?.availableBalancePaise ?? walletData?.balancePaise ?? 0)} tone="blue" />
            <StatCard label={isHindi ? 'लंबित रिफंड' : 'Pending Balance'} value={formatINR(walletData?.pendingBalancePaise || 0)} tone="amber" />
            <StatCard label={isHindi ? 'कैशबैक बैलेंस' : 'Cashback Balance'} value={formatINR(walletData?.cashbackBalancePaise ?? walletData?.totalCashbackPaise ?? 0)} tone="green" />
            <StatCard label={isHindi ? 'रिफंड बैलेंस' : 'Refund Balance'} value={formatINR(walletData?.refundBalancePaise ?? walletData?.totalRefundsPaise ?? 0)} tone="blue" />
            <StatCard label={isHindi ? 'कुल क्रेडिट' : 'Total Credits'} value={formatINR(walletData?.totalCreditsPaise || 0)} tone="green" />
            <StatCard label={isHindi ? 'कुल डेबिट' : 'Total Debits'} value={formatINR(walletData?.totalDebitsPaise || 0)} tone="slate" />
          </div>

          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">{isHindi ? 'वॉलेट लेनदेन इतिहास' : 'Immutable Wallet Transactions'}</h2>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv(
                    'wallet-statement.csv',
                    ['Reference', 'Type', 'Amount (INR)', 'Balance After', 'Description', 'Date'],
                    (walletData?.transactions || []).map((tx: any) => [
                      tx.reference, tx.type, (tx.amountPaise / 100).toFixed(2), (tx.balanceAfterPaise / 100).toFixed(2), tx.description, tx.createdAt,
                    ])
                  )
                }
              >
                <Download className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्टेटमेंट डाउनलोड' : 'Download CSV'}
              </Button>
            </div>
            {(walletData?.transactions || []).length === 0 ? (
              <p className="text-xs text-slate-500">{isHindi ? 'अभी कोई वॉलेट लेनदेन नहीं है।' : 'No wallet transactions recorded yet.'}</p>
            ) : (
              <div className="divide-y text-xs">
                {(walletData?.transactions || []).map((tx: any) => {
                  const isDebit = tx.type === 'debit';
                  return (
                    <div key={tx._id} className="py-2.5 flex justify-between items-center gap-2">
                      <div>
                        <span className="font-bold font-mono">{tx.reference}</span> • <Badge tone={isDebit ? 'red' : 'green'}>{tx.type}</Badge>
                        <div className="text-slate-500">{tx.description} • {formatDateIST(tx.createdAt)}</div>
                      </div>
                      <div className="text-right">
                        <div className={`font-black ${isDebit ? 'text-rose-600' : 'text-emerald-700'}`}>
                          {isDebit ? '-' : '+'}{formatINR(tx.amountPaise)}
                        </div>
                        <div className="text-[11px] text-slate-500">Bal: {formatINR(tx.balanceAfterPaise)}</div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">{isHindi ? 'ऑर्डर रिफंड स्थिति' : 'Order Refunds & Reversals'}</h3>
            {(walletData?.refunds || []).length === 0 ? (
              <p className="text-xs text-slate-500">No refunds initiated yet.</p>
            ) : (
              <div className="divide-y text-xs">
                {(walletData?.refunds || []).map((r: any) => (
                  <div key={r._id} className="py-2.5 flex justify-between items-center">
                    <div>
                      <span className="font-mono font-bold">{r.refundRef}</span> • {r.paymentMethod} • {r.reason}
                      <div className="text-[11px] text-slate-400">{formatDateIST(r.createdAt)}</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold">{formatINR(r.amountPaise)}</span>
                      <StatusPill status={r.status} />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 8. WISHLIST */}
      {activeTab === 'wishlist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {wishlist.length === 0 ? (
            <EmptyState title={isHindi ? 'विशलिस्ट खाली है' : 'Your wishlist is empty'} description={isHindi ? 'पसंदीदा उत्पाद यहाँ सहेजें।' : 'Save favorite grocery products to access them anytime.'} />
          ) : (
            wishlist.map((p: any) => (
              <Card key={p._id} className="p-4 flex flex-wrap justify-between items-center gap-3 text-xs">
                <div>
                  <h4 className="font-bold text-sm text-slate-900">{p.name}</h4>
                  <p className="text-slate-500">{p.brand ? `${p.brand} • ` : ''}{p.packSize} • {p.sellerInfo?.name || 'Local Store'}</p>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="font-black text-slate-900">{formatINR(p.sellingPricePaise)}</span>
                    {p.mrpPaise > p.sellingPricePaise && <span className="line-through text-slate-400">{formatINR(p.mrpPaise)}</span>}
                    {p.discountPct > 0 && <Badge tone="green">{p.discountPct}% OFF</Badge>}
                    <Badge tone={(p.availableStock ?? 0) > 0 ? 'green' : 'red'}>
                      {(p.availableStock ?? 0) > 0 ? `In Stock (${p.availableStock})` : 'Out of Stock'}
                    </Badge>
                  </div>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/users/wishlist/${p._id}/move-to-cart`, { pincode, quantity: 1 });
                        await Promise.all([qc.invalidateQueries({ queryKey: ['cart'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
                        showOk(isHindi ? 'उत्पाद कार्ट में जोड़ा गया' : 'Verified stock & moved item to cart');
                      } catch (err) {
                        showErr(err);
                      }
                    }}
                  >
                    {isHindi ? 'कार्ट में डालें' : 'Move to Cart'}
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => navigate(`/products/${p._id}`)}>View</Button>
                  <Button size="sm" variant="ghost" onClick={async () => { await api.post(`/users/wishlist/${p._id}`); await qc.invalidateQueries({ queryKey: ['wishlist'] }); }}>
                    <Trash2 className="w-4 h-4 text-rose-600" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* PLANNER / FAMILY LIST / SUBSCRIPTIONS */}
      {activeTab === 'planner' && (
        <Card className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Monthly Grocery Planner ({plannerData?.monthKey})</h2>
              <p className="text-xs text-slate-500">Track household grocery budget vs actual expenditure</p>
            </div>
            <div className="flex gap-2">
              <input type="number" value={budgetRupees} onChange={(e) => setBudgetRupees(e.target.value)} className="w-32 px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold" />
              <Button onClick={async () => { await api.put('/customer/monthly-planner', { budgetLimitPaise: toPaiseInput(Number(budgetRupees)), alertThresholdPct: 80 }); await qc.invalidateQueries({ queryKey: ['monthly-planner'] }); showOk('Monthly budget limit updated'); }}>
                Save Budget
              </Button>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={[{ name: 'Budget', amount: (plannerData?.budgetLimitPaise || 0) / 100 }, { name: 'Spent', amount: (plannerData?.spentPaise || 0) / 100 }]}>
                <XAxis dataKey="name" />
                <YAxis />
                <Tooltip />
                <Bar dataKey="amount" fill="#2563eb" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}

      {activeTab === 'family_list' && (
        <div className="space-y-4">
          <Card className="p-5 flex flex-wrap gap-2">
            <input placeholder="New Shared List (e.g. Monthly Home Ration)" value={newListName} onChange={(e) => setNewListName(e.target.value)} className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm" />
            <Button onClick={async () => { if (!newListName.trim()) return; await api.post('/customer/family-lists', { name: newListName }); setNewListName(''); await qc.invalidateQueries({ queryKey: ['family-lists'] }); }}>
              Create List
            </Button>
          </Card>
          {familyLists.map((fl: { _id: string; name: string; shareCode: string; items: Array<{ name: string; qtyText: string }> }) => (
            <Card key={fl._id} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-slate-900">{fl.name}</h3>
                <Badge tone="blue">Share Code: {fl.shareCode}</Badge>
              </div>
              <div className="flex gap-2">
                <input placeholder="Add item (e.g. Toor Dal 2kg)" value={newListItem} onChange={(e) => setNewListItem(e.target.value)} className="flex-1 px-3 py-1.5 border border-slate-200 rounded-xl text-xs" />
                <Button size="sm" onClick={async () => { if (!newListItem.trim()) return; await api.post(`/customer/family-lists/${fl._id}/items`, { name: newListItem }); setNewListItem(''); await qc.invalidateQueries({ queryKey: ['family-lists'] }); }}>
                  Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {fl.items.map((it, i) => (
                  <span key={i} className="px-2.5 py-1 rounded-lg bg-surface text-xs font-semibold text-slate-700 border border-slate-200">{it.name} ({it.qtyText})</span>
                ))}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'subscriptions' && (
        <Card className="p-5 space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">Recurring Daily &amp; Weekly Subscriptions</h2>
          {subscriptions.map((sub: { _id: string; productId?: { name: string }; frequency: string; status: string; nextRunAt: string }) => (
            <div key={sub._id} className="p-3.5 rounded-xl bg-surface flex items-center justify-between text-sm">
              <div>
                <div className="font-bold text-slate-900">{sub.productId?.name || 'Daily Item'} ({sub.frequency})</div>
                <div className="text-xs text-slate-500">Next Run: {formatDateIST(sub.nextRunAt)}</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={sub.status} />
                <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/customer/subscriptions/${sub._id}`, { status: sub.status === 'active' ? 'paused' : 'active' }); await qc.invalidateQueries({ queryKey: ['subscriptions'] }); }}>
                  {sub.status === 'active' ? 'Pause' : 'Resume'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'shops' && (
        <div className="space-y-4">
          {shops.length === 0 && (
            <Card className="p-4 bg-blue-50/70 border-blue-200 text-xs text-blue-950">
              {isHindi
                ? `पिनकोड ${pincode} में कोई स्थानीय स्टोर नहीं मिला — नीचे सभी ${allRetailerShops.length} स्वीकृत स्टोर रीयल-टाइम में दिखाए जा रहे हैं।`
                : `0 stores directly deliver to PIN ${pincode} — showing all ${allRetailerShops.length} approved retailers live below.`}
            </Card>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {(shops.length > 0 ? shops : allRetailerShops).map(
              (s: { _id: string; slug: string; name: string; address: string; city?: string; pincode?: string; estimatedDeliveryMins: number }) => (
                <Card key={s._id} className="p-4 flex justify-between items-center gap-3">
                  <div>
                    <h3 className="font-bold text-slate-900">{s.name}</h3>
                    <p className="text-xs text-slate-500">
                      {s.address}
                      {s.city ? `, ${s.city}` : ''}
                      {s.pincode ? ` (${s.pincode})` : ''} • {s.estimatedDeliveryMins || 25} mins
                    </p>
                  </div>
                  <Button size="sm" onClick={() => navigate(`/store/${s._id}`)}>{t('customer:home.viewStore')}</Button>
                </Card>
              )
            )}
          </div>
        </div>
      )}

      {/* 9. OFFERS AND REWARDS */}
      {activeTab === 'coupons' && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
            <StatCard label={isHindi ? 'लॉयल्टी पॉइंट्स' : 'Available Loyalty Points'} value={`${rewardsData?.loyaltyPoints || 0} (${rewardsData?.loyaltyAccount?.tier || 'bronze'})`} tone="blue" icon={<Award className="w-5 h-5" />} />
            <StatCard label={isHindi ? 'कैशबैक अर्जित' : 'Cashback Earned'} value={formatINR(rewardsData?.cashbackSummary?.totalEarnedPaise || 0)} tone="green" />
            <StatCard label={isHindi ? 'रेफ़रल कोड' : 'Referral Code'} value={rewardsData?.referralCode || 'RASHAN'} tone="amber" />
            <StatCard label={isHindi ? 'रेफ़रल इनाम' : 'Referral Rewards'} value={formatINR(rewardsData?.referralRewardPaise || 0)} />
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {([
              ['available', isHindi ? 'उपलब्ध कूपन' : 'Available Coupons'],
              ['applied', isHindi ? 'उपयोग किए गए कूपन' : 'Applied Coupons'],
              ['cashback', isHindi ? 'कैशबैक' : 'Cashback'],
              ['referrals', isHindi ? 'रेफ़रल इनाम' : 'Referral Rewards'],
              ['loyalty', isHindi ? 'लॉयल्टी पॉइंट्स' : 'Loyalty Points'],
              ['history', isHindi ? 'रिवॉर्ड इतिहास' : 'Reward History'],
            ] as [RewardsSubTab, string][]).map(([id, lbl]) => (
              <button
                key={id}
                type="button"
                onClick={() => setRewardsSubTab(id)}
                className={`px-3 py-1.5 rounded-xl font-bold border ${rewardsSubTab === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'}`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {rewardsSubTab === 'available' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(rewardsData?.activeCoupons || coupons).map((c: any) => (
                <Card key={c._id} className="p-4 border-dashed border-2 border-blue-300 bg-blue-50/40 flex justify-between items-center gap-3 text-xs">
                  <div>
                    <div className="text-base font-black text-blue-700">{c.code}</div>
                    <div className="text-sm font-bold text-slate-900 mt-1">{c.title}</div>
                    {c.description && <div className="text-slate-600">{c.description}</div>}
                    <div className="text-[11px] text-slate-500 mt-1">Min {formatINR(c.minOrderPaise || 0)}{c.validUntil ? ` • Valid till ${formatDateIST(c.validUntil)}` : ''}</div>
                  </div>
                  <div className="flex flex-col gap-1">
                    <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(c.code); showOk(`Coupon ${c.code} copied`); }}>Copy</Button>
                    <Button size="sm" variant="ghost" onClick={() => navigate('/marketplace')}>Shop →</Button>
                  </div>
                </Card>
              ))}
            </div>
          )}

          {rewardsSubTab === 'applied' && (
            <Card className="p-5 space-y-2 text-xs">
              <h3 className="font-extrabold text-sm">Applied / Redeemed Coupons</h3>
              {(rewardsData?.appliedCoupons || []).length === 0 ? (
                <p className="text-slate-500">No coupons redeemed yet.</p>
              ) : (
                (rewardsData?.appliedCoupons || []).map((cr: any) => (
                  <div key={cr._id} className="py-2 border-b flex justify-between">
                    <div><strong>{cr.couponId?.code || 'COUPON'}</strong> • Order {cr.orderNumber || '—'}</div>
                    <div className="font-bold text-emerald-700">Saved {formatINR(cr.discountPaise || 0)} • {formatDateIST(cr.createdAt)}</div>
                  </div>
                ))
              )}
            </Card>
          )}

          {rewardsSubTab === 'cashback' && (
            <Card className="p-5 space-y-3 text-xs">
              <h3 className="font-extrabold text-sm">Cashback Summary &amp; Credits</h3>
              <div className="grid grid-cols-3 gap-3 bg-slate-50 p-3 rounded-xl">
                <div>Total Earned: <strong>{formatINR(rewardsData?.cashbackSummary?.totalEarnedPaise || 0)}</strong></div>
                <div>Available: <strong className="text-emerald-700">{formatINR(rewardsData?.cashbackSummary?.availablePaise || 0)}</strong></div>
                <div>Pending: <strong className="text-amber-700">{formatINR(rewardsData?.cashbackSummary?.pendingPaise || 0)}</strong></div>
              </div>
              {(rewardsData?.cashbackSummary?.entries || []).map((cb: any) => (
                <div key={cb._id} className="py-2 border-b flex justify-between">
                  <div><span className="font-mono font-bold">{cb.reference}</span> • {cb.description}</div>
                  <strong className="text-emerald-700">+{formatINR(cb.amountPaise)}</strong>
                </div>
              ))}
            </Card>
          )}

          {rewardsSubTab === 'referrals' && (
            <Card className="p-5 space-y-3 text-xs">
              <div className="flex flex-wrap justify-between items-center gap-2 bg-blue-50 p-3 rounded-xl border border-blue-200">
                <div>
                  <div className="font-bold">Code: <strong className="text-blue-700">{rewardsData?.referralCode}</strong></div>
                  <div className="text-slate-600">Link: {window.location.origin}{rewardsData?.shareableReferralLink || `/register?ref=${rewardsData?.referralCode}`}</div>
                </div>
                <Button size="sm" variant="outline" onClick={() => { void navigator.clipboard.writeText(`${window.location.origin}${rewardsData?.shareableReferralLink || ''}`); showOk('Referral link copied'); }}>
                  <Copy className="w-3.5 h-3.5 mr-1" /> Copy Link
                </Button>
              </div>
              {(rewardsData?.referralTransactions || []).map((rt: any) => (
                <div key={rt._id} className="py-2 border-b flex justify-between">
                  <span>{rt.referredCustomerId?.fullName || 'Invited Customer'} ({rt.status})</span>
                  <strong className="text-emerald-700">+{formatINR(rt.referrerRewardPaise || 0)}</strong>
                </div>
              ))}
            </Card>
          )}

          {(rewardsSubTab === 'loyalty' || rewardsSubTab === 'history') && (
            <Card className="p-5 space-y-2 text-xs">
              <h3 className="font-extrabold text-sm">Loyalty Points &amp; Reward History</h3>
              {(rewardsData?.loyaltyTransactions || []).map((lt: any) => (
                <div key={lt._id} className="py-2 border-b flex justify-between">
                  <div>
                    <div className="font-bold">{lt.description}</div>
                    <div className="text-slate-400">{formatDateIST(lt.createdAt)} • Bal: {lt.balanceAfter} pts</div>
                  </div>
                  <span className={`font-black ${lt.points >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>{lt.points >= 0 ? `+${lt.points}` : lt.points} pts</span>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {/* 10. SUPPORT & HELP */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <Card className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 bg-blue-50/40 border-blue-200 text-xs">
            <div><strong>Order &amp; Delivery Help:</strong> Track or raise missing/damaged item tickets using your Order ID below.</div>
            <div><strong>Refund &amp; Return Help:</strong> Delivered orders support Return / Refund directly in My Orders or Disputes.</div>
            <div><strong>Credit &amp; Lender Queries:</strong> Raise Retailer Khata or Lender KFS queries under Disputes.</div>
          </Card>
          <PortalSupportDisputePanel portalRole="customer" onNotify={showOk} />
        </div>
      )}

      {/* 11. NOTIFICATIONS & PREFERENCES */}
      {activeTab === 'notifications' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-extrabold text-sm text-slate-900">
                {isHindi ? 'सूचना चैनल और सहमति वरीयताएँ' : 'Notification Channels & Consent Preferences'}
              </h3>
              <Badge tone="blue">{isHindi ? 'लेन-देन अलर्ट सुरक्षित' : 'Mandatory Alerts Protected'}</Badge>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2 p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="font-bold text-slate-800">{isHindi ? 'डिलीवरी चैनल' : 'Delivery Channels'}</div>
                <div className="flex flex-wrap gap-4">
                  <label className="flex items-center gap-1.5 font-semibold text-slate-600">
                    <input type="checkbox" checked disabled /> In-App ({isHindi ? 'अनिवार्य' : 'Mandatory'})
                  </label>
                  {(['email', 'sms', 'whatsapp'] as const).map((ch) => (
                    <label key={ch} className="flex items-center gap-1.5 font-semibold cursor-pointer capitalize">
                      <input
                        type="checkbox"
                        checked={Boolean(notifPrefs?.[ch])}
                        onChange={async (e) => {
                          await api.patch('/notifications/preferences', { [ch]: e.target.checked });
                          await qc.invalidateQueries({ queryKey: ['notification-prefs'] });
                          showOk(isHindi ? 'सूचना वरीयता सहेजी गई' : 'Notification preferences updated');
                        }}
                      />
                      {ch.toUpperCase()}
                    </label>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500">
                  {isHindi
                    ? 'नोट: SMS/Email डिलीवरी की पुष्टि लाइव प्रदाता क्रेडेंशियल कॉन्फ़िगर होने पर ही होती है।'
                    : 'Note: External SMS/Email dispatch logs reflect sandbox mode unless live provider credentials are configured.'}
                </p>
              </div>
              <div className="space-y-2 p-3 rounded-xl bg-blue-50/50 border border-blue-200">
                <div className="font-bold text-slate-800">{isHindi ? 'प्रचार सहमति' : 'Promotional Consent'}</div>
                <label className="flex items-center gap-2 font-semibold cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifPrefs?.promotionalConsent !== false}
                    onChange={async (e) => {
                      await api.patch('/notifications/preferences', { promotionalConsent: e.target.checked });
                      await qc.invalidateQueries({ queryKey: ['notification-prefs'] });
                      showOk(isHindi ? 'प्रचार वरीयता सहेजी गई' : 'Promotional notification consent updated');
                    }}
                  />
                  {isHindi ? 'नए ऑफ़र, कूपन और लॉयल्टी अलर्ट प्राप्त करें' : 'Receive New Offers, Coupons & Loyalty Campaigns'}
                </label>
                <p className="text-[11px] text-slate-500">
                  {isHindi
                    ? 'ऑर्डर, डिलीवरी, भुगतान, क्रेडिट, भुगतान तिथि और रिफंड अलर्ट सुरक्षा व अनुपालन हेतु सक्रिय रहते हैं।'
                    : 'Transactional Alerts (Orders, Delivery, Payments, Credit, Repayments, Refunds) remain always active.'}
                </p>
              </div>
            </div>
          </Card>

          <Card className="p-5 space-y-4">
            <div className="flex flex-wrap justify-between items-center gap-2">
              <div>
                <h2 className="text-lg font-extrabold">{t('customer:dashboard.tabs.notifications')}</h2>
                <p className="text-xs text-slate-500">
                  {isHindi ? 'अपठित सूचनाएँ:' : 'Unread Notifications:'} <strong>{notificationsData?.unreadCount || 0}</strong>
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant={notifArchived ? 'secondary' : 'outline'}
                  onClick={() => { setNotifArchived((a) => !a); setNotifPage(1); }}
                >
                  {notifArchived ? (isHindi ? 'सक्रिय देखें' : 'Show Active') : (isHindi ? 'संग्रहीत देखें' : 'Archived')}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.post('/notifications/read-all');
                    await qc.invalidateQueries({ queryKey: ['notif-center'] });
                    await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
                  }}
                >
                  {isHindi ? 'सभी पढ़े हुए चिह्नित करें' : 'Mark All Read'}
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
              <input
                value={notifSearch}
                onChange={(e) => { setNotifSearch(e.target.value); setNotifPage(1); }}
                placeholder={isHindi ? 'शीर्षक या संदेश खोजें...' : 'Search notifications...'}
                className="px-3 py-2 border rounded-xl sm:col-span-2"
              />
              <select
                value={notifReadFilter}
                onChange={(e) => { setNotifReadFilter(e.target.value as 'all' | 'unread' | 'read'); setNotifPage(1); }}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="all">{isHindi ? 'सभी (पठित + अपठित)' : 'All Read States'}</option>
                <option value="unread">{isHindi ? 'केवल अपठित' : 'Unread Only'}</option>
                <option value="read">{isHindi ? 'पठित' : 'Read Only'}</option>
              </select>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {[
                { id: 'all', en: 'All', hi: 'सभी' },
                { id: 'orders', en: 'Orders', hi: 'ऑर्डर' },
                { id: 'delivery', en: 'Delivery', hi: 'डिलीवरी' },
                { id: 'payments', en: 'Payments', hi: 'भुगतान' },
                { id: 'credit', en: 'Credit Approval/Usage', hi: 'क्रेडिट' },
                { id: 'repayments', en: 'Due Reminders', hi: 'देय अनुस्मारक' },
                { id: 'refunds', en: 'Refunds', hi: 'रिफंड' },
                { id: 'promotions', en: 'Promotions', hi: 'ऑफ़र' },
                { id: 'support', en: 'Support', hi: 'सहायता' },
              ].map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => { setNotifCatFilter(cat.id); setNotifPage(1); }}
                  className={`px-3 py-1 rounded-full text-xs font-bold border transition ${
                    notifCatFilter === cat.id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200 hover:bg-surface'
                  }`}
                >
                  {isHindi ? cat.hi : cat.en}
                </button>
              ))}
            </div>

            {notifications.length === 0 ? (
              <EmptyState
                title={isHindi ? 'कोई सूचना नहीं मिली' : 'No notifications found'}
                description={isHindi ? 'ऑर्डर, क्रेडिट, डिलीवरी और ऑफ़र अपडेट यहाँ दिखाई देंगे।' : 'Order, credit, payment & delivery updates will appear here.'}
              />
            ) : (
              <div className="space-y-2.5">
                {notifications.map((n: {
                  _id: string;
                  event?: string;
                  category?: string;
                  title: string;
                  message: string;
                  isRead: boolean;
                  isArchived?: boolean;
                  actionUrl?: string;
                  entityType?: string;
                  entityId?: string;
                  createdAt: string;
                }) => {
                  const openTarget = () => {
                    const dest = n.actionUrl
                      || (n.category === 'orders' || n.category === 'delivery'
                        ? n.entityId ? `/orders/${n.entityId}` : '/track-order'
                        : n.category === 'credit' || n.category === 'repayments'
                          ? 'tab:credit'
                          : n.category === 'refunds' || n.category === 'payments'
                            ? 'tab:wallet'
                            : n.category === 'support'
                              ? 'tab:support'
                              : n.category === 'promotions'
                                ? 'tab:coupons'
                                : null);
                    if (!dest) return;
                    if (dest.startsWith('tab:')) {
                      setActiveTab(dest.slice(4));
                    } else if (dest.startsWith('/dashboard/customer?tab=')) {
                      const tName = new URLSearchParams(dest.split('?')[1]).get('tab');
                      if (tName) setActiveTab(tName);
                    } else {
                      navigate(dest);
                    }
                  };

                  return (
                    <div
                      key={n._id}
                      className={`p-3.5 rounded-xl border text-xs flex flex-wrap justify-between items-start gap-3 ${
                        n.isRead ? 'bg-white border-slate-200' : 'bg-blue-50/70 border-blue-200'
                      }`}
                    >
                      <div className="space-y-1 w-full sm:flex-1 sm:min-w-[200px] min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={n.isRead ? 'slate' : 'blue'}>{n.category || 'system'}</Badge>
                          <button
                            type="button"
                            onClick={() => setSelectedNotif(n)}
                            className="font-bold text-slate-900 text-left hover:text-blue-700 hover:underline"
                          >
                            {n.title}
                          </button>
                        </div>
                        <p className="text-slate-600">{n.message}</p>
                        <div className="text-[10px] text-slate-400">
                          {formatDateIST(n.createdAt)} {n.entityId ? `• Ref: ${n.entityId}` : ''}
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-1.5 shrink-0">
                        <Button size="sm" variant="outline" onClick={openTarget}>
                          {isHindi ? 'देखें' : 'Open'}
                        </Button>
                        {!n.isRead && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await api.patch(`/notifications/${n._id}/read`);
                              await qc.invalidateQueries({ queryKey: ['notif-center'] });
                              await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
                            }}
                          >
                            {isHindi ? 'पठित' : 'Read'}
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await api.patch(`/notifications/${n._id}/archive`, { archived: !n.isArchived });
                            await qc.invalidateQueries({ queryKey: ['notif-center'] });
                            await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
                          }}
                        >
                          {n.isArchived ? (isHindi ? 'वापस लाएँ' : 'Unarchive') : (isHindi ? 'संग्रह करें' : 'Archive')}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={async () => {
                            await api.delete(`/notifications/${n._id}`);
                            await qc.invalidateQueries({ queryKey: ['notif-center'] });
                            await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {(notificationsData?.pagination?.pages || 1) > 1 && (
              <div className="flex justify-center items-center gap-3 text-xs pt-2">
                <Button size="sm" variant="outline" disabled={notifPage <= 1} onClick={() => setNotifPage((p) => p - 1)}>Prev</Button>
                <span>Page {notifPage} of {notificationsData.pagination.pages}</span>
                <Button size="sm" variant="outline" disabled={notifPage >= notificationsData.pagination.pages} onClick={() => setNotifPage((p) => p + 1)}>Next</Button>
              </div>
            )}
          </Card>

          {selectedNotif && (
            <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
              <Card className="max-w-md w-full p-5 space-y-3 text-xs">
                <div className="flex items-center justify-between border-b pb-2">
                  <Badge tone="blue">{selectedNotif.category || 'system'}</Badge>
                  <button type="button" onClick={() => setSelectedNotif(null)} className="text-slate-500 font-bold">✕</button>
                </div>
                <h3 className="text-base font-extrabold text-slate-900">{selectedNotif.title}</h3>
                <p className="text-slate-700 leading-relaxed">{selectedNotif.message}</p>
                <div className="text-[11px] text-slate-500 space-y-0.5 bg-slate-50 p-3 rounded-xl">
                  <div><strong>Event:</strong> {selectedNotif.event || 'SYSTEM'}</div>
                  <div><strong>Channel:</strong> {selectedNotif.channel || 'in_app'} ({selectedNotif.deliveryStatus || 'delivered'})</div>
                  <div><strong>Timestamp:</strong> {formatDateIST(selectedNotif.createdAt)}</div>
                  {selectedNotif.entityId && <div><strong>Reference ID:</strong> {selectedNotif.entityId}</div>}
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  {!selectedNotif.isRead && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.patch(`/notifications/${selectedNotif._id}/read`);
                        await qc.invalidateQueries({ queryKey: ['notif-center'] });
                        await qc.invalidateQueries({ queryKey: ['notifications-unread'] });
                        setSelectedNotif(null);
                      }}
                    >
                      {isHindi ? 'पठित चिह्नित करें' : 'Mark Read'}
                    </Button>
                  )}
                  <Button size="sm" onClick={() => setSelectedNotif(null)}>{isHindi ? 'बंद करें' : 'Close'}</Button>
                </div>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* INVOICE MODAL */}
      {invoiceOrderId && invoiceQ.data && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="max-w-lg w-full p-6 space-y-4">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <div className="text-xs font-mono font-bold text-blue-700">{invoiceQ.data.invoiceNumber}</div>
                <h3 className="font-black text-lg text-slate-900">Tax Invoice / Receipt</h3>
              </div>
              <button type="button" onClick={() => setInvoiceOrderId(null)} className="text-xs font-bold text-slate-500">✕ Close</button>
            </div>
            <div className="text-xs space-y-1 text-slate-600">
              <p><strong>Seller:</strong> {invoiceQ.data.seller?.name || 'Local Kirana Store'}</p>
              <p><strong>Order:</strong> {invoiceQ.data.order?.orderNumber} • {formatDateIST(invoiceQ.data.issuedAt)}</p>
              <p><strong>Payment:</strong> {invoiceQ.data.order?.paymentMode} ({invoiceQ.data.order?.paymentStatus})</p>
              <p><strong>Deliver To:</strong> {invoiceQ.data.order?.deliveryAddress?.recipientName}, {invoiceQ.data.order?.deliveryAddress?.line1} ({invoiceQ.data.order?.deliveryAddress?.pincode})</p>
            </div>
            <div className="divide-y text-xs border rounded-xl">
              {(invoiceQ.data.order?.items || []).map((it: { productId: string; name: string; quantity: number; lineTotalPaise: number }) => (
                <div key={it.productId} className="p-2.5 flex justify-between">
                  <span>{it.name} × {it.quantity}</span>
                  <strong>{formatINR(it.lineTotalPaise)}</strong>
                </div>
              ))}
            </div>
            <div className="text-xs space-y-1 bg-slate-50 p-3 rounded-xl">
              <div className="flex justify-between"><span>Subtotal:</span><span>{formatINR(invoiceQ.data.order?.subtotalPaise || 0)}</span></div>
              <div className="flex justify-between"><span>Discounts:</span><span>-{formatINR(invoiceQ.data.order?.discountPaise || 0)}</span></div>
              <div className="flex justify-between"><span>Delivery + Taxes:</span><span>{formatINR((invoiceQ.data.order?.deliveryFeePaise || 0) + (invoiceQ.data.order?.taxPaise || 0))}</span></div>
            </div>
            <div className="flex justify-between items-center pt-2">
              <span className="font-black text-base">Total: {formatINR(invoiceQ.data.order?.totalPaise || 0)}</span>
              <Button size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5 mr-1" /> Print / PDF</Button>
            </div>
          </Card>
        </div>
      )}
    </DashboardShell>
  );
}
