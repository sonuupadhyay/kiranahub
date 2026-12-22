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
  MapPin,
  Package,
  Printer,
  Repeat,
  Search,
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
import { useAppStore } from '../../store/useAppStore';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, EmptyState, StatCard, StatusPill } from '../../components/ui/Primitives';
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
  'pending',
  'confirmed',
  'accepted',
  'processing',
  'packed',
  'dispatched',
  'out_for_delivery',
  'delivered',
  'cancelled',
  'refund_requested',
  'refunded',
] as const;

type CreditSubTab = 'retailer' | 'lender' | 'applications' | 'transactions' | 'repayments' | 'upcoming' | 'overdue';

export function CustomerDashboard() {
  const { t, isHindi, language, changeLanguage } = useLanguage();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, areaName, setCartDrawerOpen, setAuth, accessToken, refreshToken, logout } = useAppStore();
  const [activeTab, setActiveTab] = useState(params.get('tab') || 'overview');
  const [orderStatusFilter, setOrderStatusFilter] = useState<string>('all');
  const [creditSubTab, setCreditSubTab] = useState<CreditSubTab>('retailer');
  const [invoiceOrderId, setInvoiceOrderId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [errMsg, setErrMsg] = useState('');

  // Form states
  const [budgetRupees, setBudgetRupees] = useState('10000');
  const [newListName, setNewListName] = useState('');
  const [newListItem, setNewListItem] = useState('');
  const [editingAddrId, setEditingAddrId] = useState<string | null>(null);
  const [addrForm, setAddrForm] = useState({
    label: 'Home',
    addressType: 'home' as 'home' | 'office' | 'other',
    recipientName: user?.fullName || '',
    mobile: user?.mobile || '',
    line1: '',
    pincode: pincode || '462001',
    city: 'Bhopal',
    lat: 23.2599,
    lng: 77.4126,
    isDefault: false,
  });
  const [ticketForm, setTicketForm] = useState({ category: 'order', subject: '', description: '', attachmentUrl: '' });
  const [ticketReply, setTicketReply] = useState<Record<string, string>>({});
  const [khataReqForm, setKhataReqForm] = useState({ shopId: '', requestedRupees: '2000', durationDays: '15' });
  const [loanForm, setLoanForm] = useState({ requestedRupees: '2500', tenureDays: '30', consent: false, kyc: false });
  const [repayInputs, setRepayInputs] = useState<Record<string, string>>({});
  const needsRealName = Boolean(user && isPhoneLikeName(user.fullName, user.mobile));
  const customerDisplayName = getCustomerDisplayName(user, t('common:roles.customer'));
  const customerFirstName = customerDisplayName.split(' ')[0];
  const [quickName, setQuickName] = useState('');
  const [savingQuickName, setSavingQuickName] = useState(false);
  const [profileForm, setProfileForm] = useState({
    fullName: needsRealName ? '' : user?.fullName || '',
    email: user?.email || '',
  });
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

  const { data: ordersData } = useQuery({
    queryKey: ['my-orders'],
    queryFn: async () => (await api.get('/orders/my')).data.data,
    enabled: Boolean(user),
  });
  const { data: khataData } = useQuery({
    queryKey: ['my-khata'],
    queryFn: async () => (await api.get('/khata/my')).data.data,
    enabled: Boolean(user),
  });
  const { data: lenderData } = useQuery({
    queryKey: ['my-lender-apps'],
    queryFn: async () => (await api.get('/lender-applications/my')).data.data,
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
    queryKey: ['notifications'],
    queryFn: async () => (await api.get('/notifications')).data.data,
    enabled: Boolean(user),
  });
  const { data: coupons = [] } = useQuery({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data,
  });
  const { data: tickets = [] } = useQuery({
    queryKey: ['support-tickets'],
    queryFn: async () => (await api.get('/support')).data.data,
    enabled: Boolean(user),
  });
  const { data: sessions = [] } = useQuery({
    queryKey: ['auth-sessions'],
    queryFn: async () => (await api.get('/auth/sessions')).data.data,
    enabled: Boolean(user),
  });
  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
  });
  const invoiceQ = useQuery({
    queryKey: ['order-invoice', invoiceOrderId],
    queryFn: async () => (await api.get(`/orders/${invoiceOrderId}/invoice`)).data.data,
    enabled: Boolean(user) && Boolean(invoiceOrderId),
  });

  const orders = ordersData?.items || [];
  const activeOrders = orders.filter((o: { status: string }) => !['delivered', 'cancelled', 'rejected', 'refunded'].includes(o.status));
  const completedOrders = orders.filter((o: { status: string }) => o.status === 'delivered');
  const cancelledOrders = orders.filter((o: { status: string }) => ['cancelled', 'rejected'].includes(o.status));
  const totalSavingsPaise = orders.reduce((s: number, o: { discountPaise?: number }) => s + (o.discountPaise || 0), 0);

  const khataAccounts = khataData?.accounts || [];
  const khataTxns = khataData?.transactions || [];
  const upcomingDue = khataData?.upcomingDue || [];
  const overdueAccounts = khataData?.overdueAccounts || [];
  const lenderApps = lenderData?.applications || [];
  const lenderTxns = lenderData?.transactions || [];
  const notifications = notificationsData?.items || [];

  const filteredOrders =
    orderStatusFilter === 'all'
      ? orders
      : orders.filter((o: { status: string }) => o.status === orderStatusFilter);

  const tabs: NavTab[] = [
    { id: 'overview', label: t('customer:dashboard.tabs.overview'), icon: <Home className="w-4 h-4" /> },
    { id: 'shops', label: t('customer:home.nearbyStores'), icon: <Store className="w-4 h-4" />, badge: shops.length },
    { id: 'search', label: t('common:actions.search'), icon: <Search className="w-4 h-4" /> },
    { id: 'cart', label: t('common:nav.myCart'), icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'orders', label: t('customer:dashboard.tabs.orders'), icon: <Package className="w-4 h-4" />, badge: orders.length },
    { id: 'tracking', label: t('customer:dashboard.tabs.tracking'), icon: <Truck className="w-4 h-4" /> },
    { id: 'wallet', label: isHindi ? 'मेरा वॉलेट' : 'My Wallet', icon: <Wallet className="w-4 h-4" /> },
    { id: 'wishlist', label: t('customer:dashboard.tabs.wishlist'), icon: <Heart className="w-4 h-4" />, badge: wishlist.length },
    { id: 'credit', label: isHindi ? 'मेरा क्रेडिट (खाता व ऋण)' : 'My Credit', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'family_list', label: t('customer:dashboard.tabs.familyLists'), icon: <ListChecks className="w-4 h-4" /> },
    { id: 'planner', label: isHindi ? 'मासिक प्लानर' : 'Monthly Planner', icon: <Calendar className="w-4 h-4" /> },
    { id: 'subscriptions', label: t('customer:dashboard.tabs.subscriptions'), icon: <Repeat className="w-4 h-4" /> },
    { id: 'coupons', label: isHindi ? 'ऑफ़र व रिवॉर्ड्स' : 'Offers & Rewards', icon: <Award className="w-4 h-4" /> },
    { id: 'notifications', label: t('customer:dashboard.tabs.notifications'), icon: <Bell className="w-4 h-4" />, badge: notificationsData?.unreadCount },
    { id: 'support', label: t('customer:dashboard.tabs.support'), icon: <HelpCircle className="w-4 h-4" /> },
    { id: 'addresses', label: t('customer:dashboard.tabs.addresses'), icon: <MapPin className="w-4 h-4" /> },
    { id: 'profile', label: isHindi ? 'प्रोफ़ाइल व सुरक्षा' : 'Profile & Security', icon: <UserIcon className="w-4 h-4" /> },
  ];

  const handleTabChange = (id: string) => {
    if (id === 'search') return navigate('/marketplace');
    if (id === 'cart') return setCartDrawerOpen(true);
    setActiveTab(id);
  };

  const handleRepayKhata = async (accountId: string) => {
    const rupees = Number(repayInputs[accountId] || 0);
    if (rupees <= 0) return;
    try {
      await api.post(`/khata/my/${accountId}/repay`, { amountPaise: toPaiseInput(rupees), paymentMethod: 'upi' });
      showOk(`Repayment of ₹${rupees} recorded in Digital Khata!`);
      await qc.invalidateQueries({ queryKey: ['my-khata'] });
    } catch (err) {
      showErr(err);
    }
  };

  const handleRequestKhata = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/khata/request', {
        shopId: khataReqForm.shopId,
        requestedLimitPaise: toPaiseInput(Number(khataReqForm.requestedRupees)),
        durationDays: Number(khataReqForm.durationDays),
      });
      showOk(isHindi ? 'दुकानदार को क्रेडिट अनुरोध भेजा गया।' : 'Retailer credit request sent for shopkeeper approval.');
      await qc.invalidateQueries({ queryKey: ['my-khata'] });
    } catch (err) {
      showErr(err);
    }
  };

  const handleApplyLoan = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.post('/lender-applications', {
        lendingType: 'b2c_personal',
        requestedAmountPaise: toPaiseInput(Number(loanForm.requestedRupees)),
        tenureDays: Number(loanForm.tenureDays),
        consentAccepted: loanForm.consent,
        kycConfirmed: loanForm.kyc,
      });
      showOk(isHindi ? 'पार्टनर ऋणदाता आवेदन सबमिट किया गया।' : 'Partner lender application submitted. Review terms & status below.');
      await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
    } catch (err) {
      showErr(err);
    }
  };

  const handleAcceptLoan = async (id: string) => {
    try {
      await api.post(`/lender-applications/${id}/accept-agreement`);
      showOk(isHindi ? 'ऋण समझौता स्वीकार किया गया।' : 'Loan agreement accepted & recorded.');
      await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
    } catch (err) {
      showErr(err);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingAddrId) {
        await api.patch(`/addresses/${editingAddrId}`, addrForm);
        showOk(isHindi ? 'पता अपडेट किया गया' : 'Address updated');
      } else {
        await api.post('/addresses', addrForm);
        showOk(isHindi ? 'नया पता जोड़ा गया' : 'Delivery address added');
      }
      setEditingAddrId(null);
      setAddrForm({ ...addrForm, line1: '', isDefault: false });
      await qc.invalidateQueries({ queryKey: ['addresses'] });
    } catch (err) {
      showErr(err);
    }
  };

  return (
    <DashboardShell
      title={t('customer:dashboard.welcome', { name: customerFirstName })}
      subtitle={`${isHindi ? 'स्थान:' : 'Location:'} ${pincode} • ${areaName}`}
      roleBadge={t('customer:dashboard.title')}
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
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
                {isHindi
                  ? 'फ़ोन नंबर की जगह आपका नाम सभी जगह दिखाई देगा।'
                  : 'Your display name will appear across your dashboard and navbar instead of a generic label.'}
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

      {/* A. OVERVIEW */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Welcome Command Banner */}
          <Card className="rh-hero-light-fade p-5 sm:p-6 border border-blue-200/80 overflow-hidden">
            <div className="absolute top-0 inset-x-0 h-[3px] rh-fade-bar-blue" />
            <div className="relative z-10 flex flex-col xl:flex-row xl:items-center xl:justify-between gap-4">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-white/90 border border-blue-200 text-blue-700 text-xs font-extrabold shadow-xs">
                    <MapPin className="w-3.5 h-3.5 text-blue-600" />
                    {pincode} • {areaName}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 border border-amber-200/90 text-amber-900 text-xs font-bold">
                    <Store className="w-3.5 h-3.5 text-amber-600" />
                    {shops.length} {isHindi ? 'सक्रिय स्टोर' : 'Active Stores'}
                  </span>
                  <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-blue-50 border border-blue-200/80 text-blue-800 text-xs font-bold">
                    <Award className="w-3.5 h-3.5 text-blue-600" />
                    {rewardsData?.loyaltyPoints || 0} {isHindi ? 'पॉइंट्स' : 'Points'}
                  </span>
                </div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight">
                  {t('customer:dashboard.welcome', { name: customerFirstName })}
                </h2>
                <p className="text-xs sm:text-sm text-slate-600 max-w-2xl">
                  {isHindi
                    ? 'अपने ऑर्डर ट्रैक करें, डिजिटल खाता और वॉलेट बैलेंस देखें, मासिक बजट प्लान करें और नजदीकी किराना स्टोर से तुरंत खरीदारी करें।'
                    : 'Track live deliveries, monitor your Digital Khata & wallet savings, plan your monthly ration budget, and shop nearby kirana stores.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <Button size="md" onClick={() => navigate('/marketplace')}>
                  <ShoppingBag className="w-4 h-4" />
                  {isHindi ? 'खरीदारी शुरू करें' : 'Explore Marketplace'}
                </Button>
                <Button size="md" variant="accent" onClick={() => setActiveTab('shops')}>
                  <Store className="w-4 h-4" />
                  {isHindi ? 'नजदीकी स्टोर' : 'Nearby Stores'}
                </Button>
                <Button size="md" variant="outline" onClick={() => setCartDrawerOpen(true)}>
                  <ShoppingCart className="w-4 h-4" />
                  {t('common:nav.myCart')}
                </Button>
              </div>
            </div>
          </Card>

          {/* 8 KPI Cards Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard
              label={isHindi ? 'कुल ऑर्डर' : 'Total Orders'}
              value={orders.length}
              subtext={isHindi ? `${completedOrders.length} पूर्ण ऑर्डर` : `${completedOrders.length} delivered`}
              icon={<Package className="w-5 h-5" />}
            />
            <StatCard
              label={t('customer:dashboard.activeOrders')}
              value={activeOrders.length}
              subtext={isHindi ? 'लाइव ट्रैकिंग उपलब्ध' : 'Live delivery tracking'}
              tone="blue"
              icon={<Truck className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'पूर्ण ऑर्डर' : 'Completed Orders'}
              value={completedOrders.length}
              subtext={isHindi ? 'सफल डिलीवरी' : 'Successful deliveries'}
              icon={<ShoppingBag className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'रद्द ऑर्डर' : 'Cancelled Orders'}
              value={cancelledOrders.length}
              subtext={isHindi ? 'रद्द व रिफंड अनुरोध' : 'Cancelled & rejected'}
              tone="slate"
              icon={<Clock className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'कुल बचत' : 'Total Savings'}
              value={formatINR(totalSavingsPaise)}
              subtext={isHindi ? 'कूपन और MRP छूट' : 'Coupons & MRP savings'}
              tone="blue"
              icon={<Tag className="w-5 h-5" />}
            />
            <StatCard
              label={t('customer:dashboard.khataBalance')}
              value={formatINR(khataData?.totalOutstandingPaise || 0)}
              subtext={isHindi ? `${khataAccounts.length} सक्रिय खाता` : `${khataAccounts.length} khata account(s)`}
              tone="amber"
              icon={<BookOpenCheck className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'आगामी पुनर्भुगतान' : 'Upcoming Due'}
              value={upcomingDue.length}
              subtext={isHindi ? `${overdueAccounts.length} अतिदेय` : `${overdueAccounts.length} overdue`}
              tone="amber"
              icon={<Calendar className="w-5 h-5" />}
            />
            <StatCard
              label={isHindi ? 'वॉलेट बैलेंस' : 'Wallet Balance'}
              value={formatINR(walletData?.balancePaise || 0)}
              subtext={isHindi ? `${(walletData?.transactions || []).length} लेनदेन` : `${(walletData?.transactions || []).length} transaction(s)`}
              icon={<Wallet className="w-5 h-5" />}
            />
          </div>

          {/* 2-Column Interactive Overview Grid */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            {/* Left Column: Recent Orders + Nearby Stores */}
            <div className="xl:col-span-7 space-y-5">
              <Card className="p-5 overflow-hidden">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100">
                      <Package className="w-4 h-4" />
                    </span>
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">{t('customer:dashboard.tabs.orders')}</h2>
                      <p className="text-[11px] text-slate-500">
                        {isHindi ? 'ताज़ा खरीदारी और ऑर्डर स्थिति' : 'Latest grocery purchases & live status'}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" onClick={() => setActiveTab('orders')}>
                      {t('common:actions.viewAll')}
                    </Button>
                    <Button size="sm" onClick={() => navigate('/marketplace')}>
                      {isHindi ? 'नया ऑर्डर करें' : 'Shop Now'}
                    </Button>
                  </div>
                </div>
                {orders.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-blue-200/80 bg-gradient-to-br from-blue-50/40 via-white to-amber-50/40 p-6 text-center">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-blue-100 to-sky-100 text-blue-600 flex items-center justify-center mx-auto shadow-xs">
                      <ShoppingBag className="w-6 h-6" />
                    </div>
                    <p className="mt-3 text-sm font-extrabold text-slate-900">
                      {isHindi ? 'अभी कोई ऑर्डर नहीं है' : 'No orders placed yet'}
                    </p>
                    <p className="mt-1 text-xs text-slate-500 max-w-sm mx-auto">
                      {isHindi
                        ? `पिनकोड ${pincode} के नजदीकी स्टोर से ताज़ा किराना सामान ऑर्डर करें।`
                        : `Start your first order from verified kirana stores delivering to pincode ${pincode}.`}
                    </p>
                    <div className="mt-4 flex flex-wrap justify-center gap-2">
                      <Button size="sm" onClick={() => navigate('/marketplace')}>
                        {isHindi ? 'उत्पाद देखें' : 'Browse Products'} <ArrowRight className="w-3.5 h-3.5" />
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => setActiveTab('shops')}>
                        {isHindi ? 'स्टोर देखें' : 'View Nearby Stores'}
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {orders.slice(0, 5).map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; createdAt: string }) => (
                      <div key={o._id} className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm hover:bg-blue-50/30 px-2 -mx-2 rounded-xl transition-colors">
                        <div>
                          <button type="button" onClick={() => navigate(`/orders/${o._id}`)} className="font-bold text-blue-700 hover:underline">
                            {o.orderNumber}
                          </button>
                          <div className="text-[11px] text-slate-400 mt-0.5">{formatDateIST(o.createdAt)}</div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <StatusPill status={o.status} />
                          <span className="font-extrabold text-slate-900 tabular-nums">{formatINR(o.totalPaise)}</span>
                          <Button size="sm" variant="ghost" onClick={() => navigate(`/orders/${o._id}`)}>
                            <ArrowRight className="w-3.5 h-3.5" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              <Card className="p-5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-200/80">
                      <Store className="w-4 h-4" />
                    </span>
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {isHindi ? `${pincode} में नजदीकी स्टोर` : `Nearby Stores in ${pincode}`}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {isHindi ? 'तेज़ डिलीवरी और भरोसेमंद स्थानीय दुकानें' : 'Verified hyperlocal kirana partners serving your area'}
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('shops')}>
                    {t('common:actions.viewAll')} ({shops.length})
                  </Button>
                </div>
                {shops.length === 0 ? (
                  <p className="text-xs text-slate-500 py-3">
                    {isHindi ? 'इस पिनकोड में अभी कोई सक्रिय स्टोर उपलब्ध नहीं है।' : `No active stores listed for pincode ${pincode} yet.`}
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {shops.slice(0, 4).map((s: { _id: string; slug: string; name: string; address: string; estimatedDeliveryMins: number }) => (
                      <div
                        key={s._id}
                        className="p-3.5 rounded-xl bg-gradient-to-br from-slate-50/90 via-white to-blue-50/40 border border-slate-200/80 hover:border-blue-300 transition-all flex flex-col justify-between gap-2.5"
                      >
                        <div>
                          <div className="flex items-start justify-between gap-2">
                            <h3 className="font-extrabold text-sm text-slate-900 line-clamp-1">{s.name}</h3>
                            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 shrink-0">
                              {s.estimatedDeliveryMins} mins
                            </span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 line-clamp-1">{s.address}</p>
                        </div>
                        <Button size="sm" variant="outline" className="w-full" onClick={() => navigate(`/shops/${s.slug}`)}>
                          {t('customer:home.viewStore')}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Right Column: Monthly Budget + Offers + Account Quick Summary */}
            <div className="xl:col-span-5 space-y-5">
              <Card className="p-5 overflow-hidden bg-gradient-to-br from-white via-blue-50/30 to-amber-50/30">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center border border-blue-100">
                      <Calendar className="w-4 h-4" />
                    </span>
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {isHindi ? 'मासिक किराना प्लानर' : 'Monthly Budget Snapshot'}
                      </h2>
                      <p className="text-[11px] text-slate-500">{plannerData?.monthKey || (isHindi ? 'वर्तमान माह' : 'Current Month')}</p>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('planner')}>
                    {isHindi ? 'प्रबंधित करें' : 'Manage'}
                  </Button>
                </div>
                {(() => {
                  const limit = plannerData?.budgetLimitPaise || 0;
                  const spent = plannerData?.spentPaise || 0;
                  const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
                  return (
                    <div className="space-y-3">
                      <div className="flex items-baseline justify-between text-xs">
                        <span className="text-slate-600 font-medium">
                          {isHindi ? 'खर्च:' : 'Spent:'} <strong className="text-slate-900">{formatINR(spent)}</strong>
                        </span>
                        <span className="text-slate-600 font-medium">
                          {isHindi ? 'बजट सीमा:' : 'Limit:'} <strong className="text-blue-700">{formatINR(limit)}</strong>
                        </span>
                      </div>
                      <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden border border-slate-200/70">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-blue-600 via-sky-500 to-amber-400 transition-all duration-500"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 text-xs">
                        <span className="text-slate-500 font-medium">
                          {isHindi ? 'रेफ़रल कोड:' : 'Referral:'}{' '}
                          <strong className="text-blue-700">{rewardsData?.referralCode || 'RASHAN'}</strong>
                        </span>
                        {rewardsData?.referralCode && (
                          <button
                            type="button"
                            onClick={() => {
                              void navigator.clipboard.writeText(rewardsData.referralCode);
                              showOk(isHindi ? 'रेफ़रल कोड कॉपी किया गया' : 'Referral code copied');
                            }}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800"
                          >
                            <Copy className="w-3 h-3" /> {isHindi ? 'कॉपी' : 'Copy'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()}
              </Card>

              <Card className="p-5">
                <div className="flex items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center border border-amber-200/80">
                      <Sparkles className="w-4 h-4" />
                    </span>
                    <div>
                      <h2 className="text-base font-extrabold text-slate-900">
                        {isHindi ? 'ऑफ़र और सक्रिय गतिविधि' : 'Active Offers & Shortcuts'}
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        {isHindi ? 'तुरंत बचत और अकाउंट शॉर्टकट' : 'Apply promo codes or jump to saved lists'}
                      </p>
                    </div>
                  </div>
                  <Button size="sm" variant="outline" onClick={() => setActiveTab('coupons')}>
                    {isHindi ? 'सभी ऑफ़र' : 'All Offers'}
                  </Button>
                </div>

                <div className="space-y-2.5">
                  {(rewardsData?.activeCoupons || coupons).slice(0, 2).map((c: { _id: string; code: string; title: string; description: string }) => (
                    <div
                      key={c._id}
                      className="p-3 rounded-xl border border-dashed border-blue-300 bg-gradient-to-r from-blue-50/70 via-white to-amber-50/50 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <span className="inline-block text-xs font-black text-blue-700 tracking-wide">{c.code}</span>
                        <div className="text-xs font-bold text-slate-800 truncate">{c.title}</div>
                      </div>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          void navigator.clipboard.writeText(c.code);
                          showOk(`Coupon ${c.code} copied`);
                        }}
                      >
                        <Copy className="w-3 h-3" /> {isHindi ? 'कॉपी' : 'Copy'}
                      </Button>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-2 gap-2.5 mt-4 pt-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setActiveTab('wishlist')}
                    className="p-2.5 rounded-xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/80 text-left transition-colors"
                  >
                    <div className="text-[11px] font-semibold text-slate-500">{t('customer:dashboard.tabs.wishlist')}</div>
                    <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">{wishlist.length}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('family_list')}
                    className="p-2.5 rounded-xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/80 text-left transition-colors"
                  >
                    <div className="text-[11px] font-semibold text-slate-500">{t('customer:dashboard.tabs.familyLists')}</div>
                    <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">{familyLists.length}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('subscriptions')}
                    className="p-2.5 rounded-xl bg-slate-50 hover:bg-blue-50/70 border border-slate-200/80 text-left transition-colors"
                  >
                    <div className="text-[11px] font-semibold text-slate-500">{t('customer:dashboard.tabs.subscriptions')}</div>
                    <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">{subscriptions.length}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('notifications')}
                    className="p-2.5 rounded-xl bg-slate-50 hover:bg-amber-50/70 border border-slate-200/80 text-left transition-colors"
                  >
                    <div className="text-[11px] font-semibold text-slate-500">{t('customer:dashboard.tabs.notifications')}</div>
                    <div className="text-sm font-extrabold text-slate-900 mt-0.5 tabular-nums">{notificationsData?.unreadCount || 0}</div>
                  </button>
                </div>
              </Card>
            </div>
          </div>
        </div>
      )}

      {/* SHOPS */}
      {activeTab === 'shops' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {shops.map((s: { _id: string; slug: string; name: string; address: string; estimatedDeliveryMins: number }) => (
            <Card key={s._id} className="p-4 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-900">{s.name}</h3>
                <p className="text-xs text-slate-500">{s.address} • {s.estimatedDeliveryMins} mins</p>
              </div>
              <Button size="sm" onClick={() => navigate(`/shops/${s.slug}`)}>{t('customer:home.viewStore')}</Button>
            </Card>
          ))}
        </div>
      )}

      {/* D. MY ORDERS & TRACKING */}
      {(activeTab === 'orders' || activeTab === 'tracking') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">
              {t('customer:dashboard.tabs.orders')} &amp; {t('customer:dashboard.tabs.tracking')}
            </h2>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {ORDER_FILTERS.map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setOrderStatusFilter(st)}
                className={`px-3 py-1 rounded-full text-xs font-bold capitalize border transition ${
                  orderStatusFilter === st
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-white text-slate-600 border-slate-200 hover:bg-surface'
                }`}
              >
                {st === 'all' ? (isHindi ? 'सभी' : 'All') : translateStatus(st, t)}
              </button>
            ))}
          </div>

          {filteredOrders.length === 0 ? (
            <EmptyState title={t('common:states.emptyTitle')} description={t('common:states.emptySubtitle')} />
          ) : (
            filteredOrders.map(
              (o: {
                _id: string;
                orderNumber: string;
                totalPaise: number;
                status: string;
                paymentMode: string;
                paymentStatus: string;
                items: Array<{ name: string; quantity: number }>;
                statusHistory?: Array<{ status: string; timestamp: string }>;
              }) => (
                <Card key={o._id} className="p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-extrabold text-slate-900">{o.orderNumber}</span>
                      <span className="text-xs text-slate-500 ml-2">
                        ({translatePaymentMode(o.paymentMode, t)} • {translateStatus(o.paymentStatus, t)})
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill status={o.status} />
                      <span className="font-black text-blue-700">{formatINR(o.totalPaise)}</span>
                    </div>
                  </div>
                  <p className="text-xs text-slate-600">
                    {isHindi ? 'आइटम:' : 'Items:'} {o.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                  </p>
                  <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
                    {o.statusHistory?.map((h, idx) => (
                      <span key={idx} className="px-2 py-0.5 rounded bg-surface border border-slate-200">
                        {h.status} ({formatDateIST(h.timestamp)})
                      </span>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <Button size="sm" onClick={() => navigate(`/orders/${o._id}`)}>
                      <Truck className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'लाइव ट्रैक करें' : 'Track Live'}
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => setInvoiceOrderId(o._id)}>
                      <Printer className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'इनवॉइस' : 'Invoice'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.post(`/orders/${o._id}/reorder`);
                        setCartDrawerOpen(true);
                      }}
                    >
                      {isHindi ? 'दोबारा ऑर्डर करें' : 'Repeat Order'}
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
              )
            )
          )}
        </div>
      )}

      {/* F. MY WALLET */}
      {activeTab === 'wallet' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <StatCard label={isHindi ? 'वॉलेट बैलेंस' : 'Wallet Balance'} value={formatINR(walletData?.balancePaise || 0)} tone="blue" />
            <StatCard label={isHindi ? 'कुल कैशबैक' : 'Total Cashback'} value={formatINR(walletData?.totalCashbackPaise || 0)} tone="amber" />
            <StatCard label={isHindi ? 'कुल रिफंड' : 'Total Refunds'} value={formatINR(walletData?.totalRefundsPaise || 0)} />
          </div>
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-extrabold text-slate-900">
                {isHindi ? 'वॉलेट लेनदेन इतिहास' : 'Wallet Transactions & Refunds'}
              </h2>
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  downloadCsv(
                    'wallet-statement.csv',
                    ['Reference', 'Type', 'Amount (INR)', 'Balance After', 'Description', 'Date'],
                    (walletData?.transactions || []).map((tx: { reference: string; type: string; amountPaise: number; balanceAfterPaise: number; description: string; createdAt: string }) => [
                      tx.reference,
                      tx.type,
                      (tx.amountPaise / 100).toFixed(2),
                      (tx.balanceAfterPaise / 100).toFixed(2),
                      tx.description,
                      tx.createdAt,
                    ])
                  )
                }
              >
                <Download className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्टेटमेंट डाउनलोड' : 'Download Statement'}
              </Button>
            </div>
            {(walletData?.transactions || []).length === 0 ? (
              <p className="text-xs text-slate-500">
                {isHindi ? 'अभी कोई वॉलेट लेनदेन नहीं है। रिफंड व रेफ़रल कैशबैक यहाँ दिखाई देंगे।' : 'No wallet transactions yet. Refunds and cashback credits appear here.'}
              </p>
            ) : (
              <div className="divide-y text-xs">
                {(walletData?.transactions || []).map((tx: { _id: string; reference: string; type: string; amountPaise: number; description: string; createdAt: string }) => (
                  <div key={tx._id} className="py-2.5 flex justify-between">
                    <div>
                      <span className="font-bold">{tx.reference}</span> • <span className="uppercase">{tx.type}</span>
                      <div className="text-slate-500">{tx.description}</div>
                    </div>
                    <div className="text-right">
                      <span className="font-black text-blue-700">{formatINR(tx.amountPaise)}</span>
                      <div className="text-slate-400">{formatDateIST(tx.createdAt)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      )}

      {/* G. WISHLIST */}
      {activeTab === 'wishlist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {wishlist.length === 0 ? (
            <EmptyState
              title={isHindi ? 'विशलिस्ट खाली है' : 'Your wishlist is empty'}
              description={isHindi ? 'पसंदीदा उत्पाद यहाँ सहेजें।' : 'Save favorite grocery products to access them anytime.'}
            />
          ) : (
            wishlist.map((p: { _id: string; name: string; packSize: string; sellingPricePaise: number }) => (
              <Card key={p._id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <h4 className="font-bold text-sm">{p.name}</h4>
                  <p className="text-xs text-slate-500">{p.packSize} • {formatINR(p.sellingPricePaise)}</p>
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={async () => {
                      await api.post('/carts/items', { mode: 'b2c', productId: p._id, quantity: 1, pincode });
                      await api.post(`/users/wishlist/${p._id}`);
                      await Promise.all([qc.invalidateQueries({ queryKey: ['cart'] }), qc.invalidateQueries({ queryKey: ['wishlist'] })]);
                      showOk(isHindi ? 'उत्पाद कार्ट में जोड़ा गया' : 'Moved item to cart');
                    }}
                  >
                    {isHindi ? 'कार्ट में डालें' : 'Move to Cart'}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.post(`/users/wishlist/${p._id}`);
                      await qc.invalidateQueries({ queryKey: ['wishlist'] });
                    }}
                  >
                    <Trash2 className="w-4 h-4 text-rose-600" />
                  </Button>
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {/* E. MY CREDIT (7 SUB-TABS + STATEMENT DOWNLOAD) */}
      {(activeTab === 'credit' || activeTab === 'khata' || activeTab === 'shopkeeper_credit' || activeTab === 'lender_credit' || activeTab === 'repayments') && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-extrabold text-slate-900">
              {isHindi ? 'डिजिटल खाता और ऋणदाता क्रेडिट' : 'Retailer Khata & Lender Credit'}
            </h2>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                downloadCsv(
                  'credit-statement.csv',
                  ['Ref', 'Type', 'Amount (INR)', 'Balance After', 'Date'],
                  khataTxns.map((tx: { transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; createdAt: string }) => [
                    tx.transactionRef,
                    tx.type,
                    (tx.amountPaise / 100).toFixed(2),
                    (tx.balanceAfterPaise / 100).toFixed(2),
                    tx.createdAt,
                  ])
                )
              }
            >
              <Download className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्टेटमेंट डाउनलोड करें' : 'Download Statement'}
            </Button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {([
              ['retailer', isHindi ? 'रिटेलर क्रेडिट' : 'Retailer Credit'],
              ['lender', isHindi ? 'ऋणदाता क्रेडिट' : 'Lender Credit'],
              ['applications', isHindi ? 'क्रेडिट आवेदन' : 'Credit Applications'],
              ['transactions', isHindi ? 'क्रेडिट लेनदेन' : 'Credit Transactions'],
              ['repayments', isHindi ? 'पुनर्भुगतान इतिहास' : 'Repayment History'],
              ['upcoming', `${isHindi ? 'आगामी देय' : 'Upcoming Due'} (${upcomingDue.length})`],
              ['overdue', `${isHindi ? 'अतिदेय' : 'Overdue'} (${overdueAccounts.length})`],
            ] as [CreditSubTab, string][]).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCreditSubTab(id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                  creditSubTab === id ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {creditSubTab === 'retailer' && (
            <div className="space-y-4">
              <Card className="p-5">
                <h3 className="text-sm font-extrabold text-slate-900 mb-3">
                  {isHindi ? 'किराना स्टोर से डिजिटल खाता क्रेडिट अनुरोध करें' : 'Request Retailer Digital Khata Credit'}
                </h3>
                <form onSubmit={handleRequestKhata} className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <select
                    required
                    value={khataReqForm.shopId}
                    onChange={(e) => setKhataReqForm({ ...khataReqForm, shopId: e.target.value })}
                    className="px-3 py-2 border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="">{isHindi ? '-- स्टोर चुनें --' : '-- Select Shop --'}</option>
                    {shops.filter((s: { creditEnabled?: boolean }) => s.creditEnabled).map((s: { _id: string; name: string }) => (
                      <option key={s._id} value={s._id}>{s.name}</option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={500}
                    required
                    value={khataReqForm.requestedRupees}
                    onChange={(e) => setKhataReqForm({ ...khataReqForm, requestedRupees: e.target.value })}
                    placeholder="Limit (₹)"
                    className="px-3 py-2 border border-slate-200 rounded-xl"
                  />
                  <select
                    value={khataReqForm.durationDays}
                    onChange={(e) => setKhataReqForm({ ...khataReqForm, durationDays: e.target.value })}
                    className="px-3 py-2 border border-slate-200 rounded-xl bg-white"
                  >
                    <option value="7">7 Days</option>
                    <option value="15">15 Days</option>
                    <option value="30">30 Days</option>
                  </select>
                  <Button type="submit">{isHindi ? 'अनुरोध भेजें' : 'Request Credit'}</Button>
                </form>
              </Card>

              {khataAccounts.map((a: { _id: string; shopId?: { name: string }; creditLimitPaise: number; outstandingPaise: number; durationDays: number; status: string; isCustomerVerified?: boolean; nextDueDate?: string }) => (
                <Card key={a._id} className="p-5 space-y-3">
                  <div className="flex flex-wrap justify-between gap-3">
                    <div>
                      <h3 className="font-extrabold text-slate-900">{a.shopId?.name || 'Local Shop'}</h3>
                      <p className="text-xs text-slate-500">
                        Terms: {a.durationDays} days • Due: {formatDateIST(a.nextDueDate)}
                      </p>
                    </div>
                    <Badge tone={a.isCustomerVerified ? 'green' : 'amber'}>
                      {a.isCustomerVerified ? a.status.toUpperCase() : isHindi ? 'दुकानदार स्वीकृति लंबित' : 'PENDING SHOP APPROVAL'}
                    </Badge>
                  </div>
                  <div className="grid grid-cols-3 gap-3 text-xs bg-surface p-3 rounded-xl">
                    <div><span className="text-slate-500">Limit</span><div className="font-extrabold">{formatINR(a.creditLimitPaise)}</div></div>
                    <div><span className="text-slate-500">Outstanding</span><div className="font-extrabold text-rose-600">{formatINR(a.outstandingPaise)}</div></div>
                    <div><span className="text-slate-500">Available</span><div className="font-extrabold text-blue-700">{formatINR(Math.max(0, a.creditLimitPaise - a.outstandingPaise))}</div></div>
                  </div>
                  {a.outstandingPaise > 0 && (
                    <div className="flex gap-2">
                      <input
                        type="number"
                        placeholder="Repay amount (₹)"
                        value={repayInputs[a._id] || ''}
                        onChange={(e) => setRepayInputs({ ...repayInputs, [a._id]: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-xl text-sm flex-1"
                      />
                      <Button onClick={() => handleRepayKhata(a._id)}>{isHindi ? 'UPI से चुकाएँ' : 'Pay via UPI'}</Button>
                    </div>
                  )}
                </Card>
              ))}
            </div>
          )}

          {(creditSubTab === 'lender' || creditSubTab === 'applications') && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
                {isHindi
                  ? 'पार्टनर ऋणदाता एकीकरण: बिना लाइसेंस प्राप्त NBFC API प्रतिक्रिया के प्लेटफ़ॉर्म स्वयं ऋण स्वीकृत नहीं करता।'
                  : 'INTEGRATION NOTICE: Third-party lender eligibility & disbursement statuses come exclusively from verified partner lender responses (never self-approved).'}
              </div>
              {creditSubTab === 'lender' && (
                <Card className="p-5">
                  <h3 className="text-base font-extrabold text-slate-900 mb-3">
                    {isHindi ? 'B2C किराना वित्तपोषण आवेदन' : 'Apply for Partner Lender Credit'}
                  </h3>
                  <form onSubmit={handleApplyLoan} className="space-y-3 text-sm">
                    <div className="grid grid-cols-2 gap-3">
                      <input
                        type="number"
                        value={loanForm.requestedRupees}
                        onChange={(e) => setLoanForm({ ...loanForm, requestedRupees: e.target.value })}
                        placeholder="Amount (₹)"
                        className="px-3 py-2 border border-slate-300 rounded-xl"
                      />
                      <select
                        value={loanForm.tenureDays}
                        onChange={(e) => setLoanForm({ ...loanForm, tenureDays: e.target.value })}
                        className="px-3 py-2 border border-slate-300 rounded-xl bg-white"
                      >
                        <option value="15">15 Days</option>
                        <option value="30">30 Days</option>
                        <option value="60">60 Days</option>
                      </select>
                    </div>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input type="checkbox" checked={loanForm.consent} onChange={(e) => setLoanForm({ ...loanForm, consent: e.target.checked })} required />
                      I provide explicit RBI Digital Lending consent to share eligibility details with the lending partner.
                    </label>
                    <label className="flex items-center gap-2 text-xs text-slate-700">
                      <input type="checkbox" checked={loanForm.kyc} onChange={(e) => setLoanForm({ ...loanForm, kyc: e.target.checked })} required />
                      Initiate partner KYC verification.
                    </label>
                    <Button type="submit">Submit to Partner Lender</Button>
                  </form>
                </Card>
              )}
              {lenderApps.map((l: { _id: string; applicationNumber: string; status: string; isTestData: boolean; approvedLimitPaise: number; outstandingPaise: number; aprBps: number; kfsDocument?: { totalRepayablePaise: number; coolingOffDays: number; processingFeePaise?: number } }) => (
                <Card key={l._id} className="p-5 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-extrabold">
                      {l.applicationNumber} {l.isTestData && <Badge tone="amber">SANDBOX</Badge>}
                    </span>
                    <StatusPill status={l.status} />
                  </div>
                  <p className="text-xs text-slate-600">
                    Limit: <strong>{formatINR(l.approvedLimitPaise)}</strong> • APR: {(l.aprBps / 100).toFixed(1)}% • Outstanding: <strong>{formatINR(l.outstandingPaise)}</strong>
                  </p>
                  {l.kfsDocument && (
                    <p className="text-xs text-slate-500">
                      KFS Total Repayable: {formatINR(l.kfsDocument.totalRepayablePaise)} • Processing Fee: {formatINR(l.kfsDocument.processingFeePaise || 0)} • Cooling-off: {l.kfsDocument.coolingOffDays} days
                    </p>
                  )}
                  {l.status === 'agreement_pending' && (
                    <Button size="sm" onClick={() => handleAcceptLoan(l._id)}>
                      {isHindi ? 'KFS स्वीकारें' : 'Accept KFS & Agreement'}
                    </Button>
                  )}
                </Card>
              ))}
            </div>
          )}

          {(creditSubTab === 'transactions' || creditSubTab === 'repayments') && (
            <Card className="p-5 space-y-2 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900 mb-2">
                {creditSubTab === 'repayments' ? (isHindi ? 'पुनर्भुगतान इतिहास' : 'Repayment History') : (isHindi ? 'क्रेडिट लेनदेन' : 'Credit Transactions')}
              </h3>
              {[
                ...khataTxns
                  .filter((tx: { type: string }) => (creditSubTab === 'repayments' ? tx.type === 'repayment' : true))
                  .map((tx: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; createdAt: string }) => ({
                    id: tx._id,
                    ref: tx.transactionRef,
                    kind: tx.type,
                    amountPaise: tx.amountPaise,
                    bal: tx.balanceAfterPaise,
                    date: tx.createdAt,
                  })),
                ...lenderTxns.map((lt: { _id: string; transactionRef?: string; type: string; amountPaise: number; createdAt: string }) => ({
                  id: lt._id,
                  ref: lt.transactionRef || lt._id,
                  kind: `Lender ${lt.type}`,
                  amountPaise: lt.amountPaise,
                  bal: 0,
                  date: lt.createdAt,
                })),
              ].map((row) => (
                <div key={row.id} className="flex justify-between py-2 border-b border-slate-100">
                  <div>
                    <span className="font-bold">{row.ref}</span> • <span className="uppercase">{row.kind.replace('_', ' ')}</span>
                    <div className="text-slate-400">{formatDateIST(row.date)}</div>
                  </div>
                  <div className="text-right font-extrabold">{formatINR(row.amountPaise)}</div>
                </div>
              ))}
            </Card>
          )}

          {(creditSubTab === 'upcoming' || creditSubTab === 'overdue') && (
            <div className="space-y-3">
              {(creditSubTab === 'upcoming' ? upcomingDue : overdueAccounts).length === 0 ? (
                <EmptyState
                  title={creditSubTab === 'upcoming' ? (isHindi ? 'कोई आगामी देय राशि नहीं' : 'No upcoming dues in next 5 days') : (isHindi ? 'कोई अतिदेय खाता नहीं' : 'No overdue accounts')}
                  description=""
                />
              ) : (
                (creditSubTab === 'upcoming' ? upcomingDue : overdueAccounts).map((a: { _id: string; shopId?: { name: string }; outstandingPaise: number; nextDueDate?: string }) => (
                  <Card key={a._id} className="p-4 flex justify-between items-center text-xs">
                    <div>
                      <div className="font-extrabold text-slate-900">{a.shopId?.name || 'Local Shop'}</div>
                      <div className="text-slate-500">Due: {formatDateIST(a.nextDueDate)}</div>
                    </div>
                    <div className="font-black text-rose-600 text-sm">{formatINR(a.outstandingPaise)}</div>
                  </Card>
                ))
              )}
            </div>
          )}
        </div>
      )}

      {/* PLANNER / FAMILY LIST / SUBSCRIPTIONS PRESERVED */}
      {activeTab === 'planner' && (
        <Card className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Monthly Grocery Planner ({plannerData?.monthKey})</h2>
              <p className="text-xs text-slate-500">Track household grocery budget vs actual expenditure</p>
            </div>
            <div className="flex gap-2">
              <input type="number" value={budgetRupees} onChange={(e) => setBudgetRupees(e.target.value)} className="w-32 px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold" />
              <Button
                onClick={async () => {
                  await api.put('/customer/monthly-planner', { budgetLimitPaise: toPaiseInput(Number(budgetRupees)), alertThresholdPct: 80 });
                  await qc.invalidateQueries({ queryKey: ['monthly-planner'] });
                  showOk('Monthly budget limit updated');
                }}
              >
                Save Budget
              </Button>
            </div>
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={[
                  { name: 'Budget', amount: (plannerData?.budgetLimitPaise || 0) / 100 },
                  { name: 'Spent', amount: (plannerData?.spentPaise || 0) / 100 },
                ]}
              >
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
            <Button
              onClick={async () => {
                if (!newListName.trim()) return;
                await api.post('/customer/family-lists', { name: newListName });
                setNewListName('');
                await qc.invalidateQueries({ queryKey: ['family-lists'] });
              }}
            >
              Create List
            </Button>
          </Card>
          {familyLists.map((fl: { _id: string; name: string; shareCode: string; items: Array<{ name: string; qtyText: string; isPurchased: boolean }> }) => (
            <Card key={fl._id} className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-slate-900">{fl.name}</h3>
                <Badge tone="blue">Share Code: {fl.shareCode}</Badge>
              </div>
              <div className="flex gap-2">
                <input placeholder="Add item (e.g. Toor Dal 2kg)" value={newListItem} onChange={(e) => setNewListItem(e.target.value)} className="flex-1 px-3 py-1.5 border border-slate-200 rounded-xl text-xs" />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!newListItem.trim()) return;
                    await api.post(`/customer/family-lists/${fl._id}/items`, { name: newListItem });
                    setNewListItem('');
                    await qc.invalidateQueries({ queryKey: ['family-lists'] });
                  }}
                >
                  Add
                </Button>
              </div>
              <div className="flex flex-wrap gap-2">
                {fl.items.map((it, i) => (
                  <span key={i} className="px-2.5 py-1 rounded-lg bg-surface text-xs font-semibold text-slate-700 border border-slate-200">
                    {it.name} ({it.qtyText})
                  </span>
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
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.patch(`/customer/subscriptions/${sub._id}`, { status: sub.status === 'active' ? 'paused' : 'active' });
                    await qc.invalidateQueries({ queryKey: ['subscriptions'] });
                  }}
                >
                  {sub.status === 'active' ? 'Pause' : 'Resume'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {/* H. OFFERS & REWARDS */}
      {activeTab === 'coupons' && (
        <div className="space-y-5">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
            <StatCard
              label={isHindi ? 'लॉयल्टी पॉइंट्स' : 'Available Loyalty Points'}
              value={`${rewardsData?.loyaltyPoints || 0} (${rewardsData?.loyaltyAccount?.tier || 'bronze'})`}
              tone="blue"
              icon={<Award className="w-5 h-5" />}
            />
            <StatCard label={isHindi ? 'जीवनकाल अर्जित पॉइंट्स' : 'Lifetime Earned Points'} value={rewardsData?.loyaltyAccount?.lifetimeEarnedPoints || 0} />
            <StatCard label={isHindi ? 'रेफ़रल कोड' : 'Referral Code'} value={rewardsData?.referralCode || 'RASHAN'} tone="amber" />
            <StatCard label={isHindi ? 'रेफ़रल इनाम' : 'Referral Rewards Earned'} value={formatINR(rewardsData?.referralRewardPaise || 0)} />
          </div>
          {rewardsData?.referralCode && (
            <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-blue-50/50 border-blue-200 text-xs">
              <div>
                <p className="font-bold text-slate-900">
                  {isHindi ? 'दोस्तों को आमंत्रित करें और पात्र ऑर्डर पूर्ण होने पर इनाम अर्जित करें:' : 'Share your referral code to earn rewards on qualifying orders:'}{' '}
                  <strong className="text-blue-700">{rewardsData.referralCode}</strong>
                </p>
                {(rewardsData?.activeReferralCampaigns?.[0]) && (
                  <p className="text-slate-600 mt-0.5">
                    {rewardsData.activeReferralCampaigns[0].name} • Min Order {formatINR(rewardsData.activeReferralCampaigns[0].minQualifyingOrderPaise || 0)}
                  </p>
                )}
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  void navigator.clipboard.writeText(rewardsData.referralCode);
                  showOk(isHindi ? 'रेफ़रल कोड कॉपी किया गया' : 'Referral code copied');
                }}
              >
                <Copy className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'कोड कॉपी करें' : 'Copy Code'}
              </Button>
            </Card>
          )}
          <div>
            <h3 className="text-sm font-extrabold text-slate-900 mb-2">
              {isHindi ? 'उपलब्ध कूपन और ऑफ़र' : 'Available Coupons & Offers'}
            </h3>
            {(rewardsData?.activeCoupons || coupons).length === 0 ? (
              <EmptyState title={isHindi ? 'कोई सक्रिय कूपन नहीं' : 'No active coupons'} description={isHindi ? 'नए कूपन उपलब्ध होने पर यहाँ दिखाई देंगे।' : 'Check back soon for new promotional offers.'} />
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(rewardsData?.activeCoupons || coupons).map((c: { _id: string; code: string; title: string; description?: string; minOrderPaise?: number; validUntil?: string; discountType?: string; discountValue?: number }) => (
                  <Card key={c._id} className="p-4 border-dashed border-2 border-blue-300 bg-blue-50/40 flex justify-between items-center gap-3">
                    <div>
                      <div className="text-base font-black text-blue-700">{c.code}</div>
                      <div className="text-sm font-bold text-slate-900 mt-1">{c.title}</div>
                      {c.description && <div className="text-xs text-slate-600">{c.description}</div>}
                      <div className="text-[11px] text-slate-500 mt-1">
                        Min {formatINR(c.minOrderPaise || 0)}
                        {c.validUntil ? ` • Valid till ${formatDateIST(c.validUntil)}` : ''}
                      </div>
                    </div>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(c.code);
                        showOk(`Coupon ${c.code} copied`);
                      }}
                    >
                      {isHindi ? 'कॉपी' : 'Copy'}
                    </Button>
                  </Card>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isHindi ? 'लॉयल्टी पॉइंट्स लेज़र' : 'Loyalty Points Ledger'}
              </h3>
              {(rewardsData?.loyaltyTransactions || []).length === 0 ? (
                <p className="text-xs text-slate-500">{isHindi ? 'अभी तक कोई लॉयल्टी लेनदेन नहीं।' : 'No loyalty points transactions yet.'}</p>
              ) : (
                <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
                  {rewardsData.loyaltyTransactions.map((lt: { _id: string; type: string; points: number; balanceAfter: number; description: string; createdAt: string }) => (
                    <div key={lt._id} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div>
                        <p className="font-bold text-slate-800">{lt.description}</p>
                        <p className="text-[10px] text-slate-500">{formatDateIST(lt.createdAt)} • Bal: {lt.balanceAfter} pts</p>
                      </div>
                      <span className={`font-black ${lt.points >= 0 ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {lt.points >= 0 ? `+${lt.points}` : lt.points} pts
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
            <Card className="p-4 space-y-2">
              <h3 className="text-sm font-extrabold text-slate-900">
                {isHindi ? 'रेफ़रल इतिहास' : 'Referral History'}
              </h3>
              {(rewardsData?.referralTransactions || []).length === 0 ? (
                <p className="text-xs text-slate-500">{isHindi ? 'अभी तक कोई रेफ़रल रिकॉर्ड नहीं।' : 'No referrals recorded yet.'}</p>
              ) : (
                <div className="space-y-1.5 max-h-64 overflow-y-auto text-xs">
                  {rewardsData.referralTransactions.map((rt: { _id: string; referralCode: string; status: string; referrerRewardPaise: number; referredCustomerId?: { fullName?: string }; createdAt: string }) => (
                    <div key={rt._id} className="flex items-center justify-between p-2 rounded-lg bg-slate-50 border border-slate-100">
                      <div>
                        <p className="font-bold text-slate-800">{rt.referredCustomerId?.fullName || 'Invited Friend'} ({rt.referralCode})</p>
                        <p className="text-[10px] text-slate-500">{formatDateIST(rt.createdAt)} • {rt.status}</p>
                      </div>
                      <span className="font-black text-emerald-700">+{formatINR(rt.referrerRewardPaise || 0)}</span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* NOTIFICATIONS */}
      {activeTab === 'notifications' && (
        <Card className="p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="text-lg font-extrabold">{t('customer:dashboard.tabs.notifications')}</h2>
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                await api.post('/notifications/read-all');
                qc.invalidateQueries({ queryKey: ['notifications'] });
              }}
            >
              {isHindi ? 'सभी पढ़े हुए चिह्नित करें' : 'Mark All Read'}
            </Button>
          </div>
          {notifications.length === 0 ? (
            <EmptyState
              title={isHindi ? 'कोई सूचना नहीं' : 'No notifications'}
              description={isHindi ? 'ऑर्डर और क्रेडिट अपडेट यहाँ दिखाई देंगे।' : 'Order, credit & delivery updates will appear here.'}
            />
          ) : (
            notifications.map((n: { _id: string; title: string; message: string; isRead: boolean; createdAt: string }) => (
              <div key={n._id} className={`p-3 rounded-xl border text-xs flex justify-between items-start gap-3 ${n.isRead ? 'bg-white' : 'bg-blue-50 border-blue-200'}`}>
                <div>
                  <div className="font-bold text-slate-900">{n.title}</div>
                  <p className="text-slate-600 mt-0.5">{n.message}</p>
                  <span className="text-[10px] text-slate-400">{formatDateIST(n.createdAt)}</span>
                </div>
                <div className="flex gap-1.5 shrink-0">
                  {!n.isRead && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.patch(`/notifications/${n._id}/read`);
                        qc.invalidateQueries({ queryKey: ['notifications'] });
                      }}
                    >
                      {isHindi ? 'पढ़ा गया' : 'Read'}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api.delete(`/notifications/${n._id}`);
                      qc.invalidateQueries({ queryKey: ['notifications'] });
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  </Button>
                </div>
              </div>
            ))
          )}
        </Card>
      )}

      {/* I. SUPPORT */}
      {activeTab === 'support' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-base font-extrabold mb-3">{isHindi ? 'सहायता टिकट / शिकायत दर्ज करें' : 'Raise Support Ticket / Grievance'}</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.post('/support', {
                  category: ticketForm.category,
                  subject: ticketForm.subject,
                  description: ticketForm.description,
                  attachments: ticketForm.attachmentUrl ? [ticketForm.attachmentUrl] : undefined,
                });
                setTicketForm({ category: 'order', subject: '', description: '', attachmentUrl: '' });
                showOk(isHindi ? 'सहायता टिकट बनाया गया' : 'Support ticket created');
                await qc.invalidateQueries({ queryKey: ['support-tickets'] });
              }}
              className="space-y-3"
            >
              <select
                value={ticketForm.category}
                onChange={(e) => setTicketForm({ ...ticketForm, category: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl text-sm bg-white"
              >
                <option value="order">Order Issue</option>
                <option value="payment">Payment / Refund</option>
                <option value="credit">Retailer Credit / Khata</option>
                <option value="lending">Lender Credit</option>
                <option value="other">Other</option>
              </select>
              <input required placeholder="Subject" value={ticketForm.subject} onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              <textarea required placeholder="Describe issue..." value={ticketForm.description} onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              <input placeholder="Supporting Document / Screenshot URL (optional)" value={ticketForm.attachmentUrl} onChange={(e) => setTicketForm({ ...ticketForm, attachmentUrl: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              <Button type="submit">{isHindi ? 'टिकट सबमिट करें' : 'Submit Ticket'}</Button>
            </form>
          </Card>
          {tickets.map((tk: { _id: string; ticketNumber: string; subject: string; description: string; resolutionNotes?: string; status: string }) => (
            <Card key={tk._id} className="p-4 space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <div className="font-bold text-sm"><strong>{tk.ticketNumber}</strong> — {tk.subject}</div>
                <StatusPill status={tk.status} />
              </div>
              <p className="text-slate-600 whitespace-pre-line">{tk.description}</p>
              {tk.resolutionNotes && (
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                  <strong>Support Response:</strong> {tk.resolutionNotes}
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <input
                  value={ticketReply[tk._id] || ''}
                  onChange={(e) => setTicketReply({ ...ticketReply, [tk._id]: e.target.value })}
                  placeholder={isHindi ? 'अतिरिक्त जानकारी जोड़ें...' : 'Add follow-up message...'}
                  className="flex-1 px-3 py-1.5 border rounded-xl"
                />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    if (!ticketReply[tk._id]?.trim()) return;
                    await api.post(`/support/${tk._id}/reply`, { message: ticketReply[tk._id] });
                    setTicketReply({ ...ticketReply, [tk._id]: '' });
                    await qc.invalidateQueries({ queryKey: ['support-tickets'] });
                  }}
                >
                  Reply
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* C. MY ADDRESSES (ADD, EDIT, DEFAULT, TYPE, MAP COORDINATES) */}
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
              <input required placeholder="Complete Address Line 1" value={addrForm.line1} onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl" />
              <input required placeholder="Pincode" maxLength={6} value={addrForm.pincode} onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value.replace(/\D/g, '') })} className="px-3 py-2 border rounded-xl" />
              <input required placeholder="City" value={addrForm.city} onChange={(e) => setAddrForm({ ...addrForm, city: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2 bg-surface p-2.5 rounded-xl border border-slate-200">
                <span>
                  Map Pin: <strong>{addrForm.lat.toFixed(4)}, {addrForm.lng.toFixed(4)}</strong>
                </span>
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
                {editingAddrId && (
                  <Button type="button" variant="ghost" onClick={() => setEditingAddrId(null)}>
                    Cancel Edit
                  </Button>
                )}
              </div>
            </form>
          </Card>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {addresses.map((a: { _id: string; label: string; addressType?: string; recipientName: string; mobile: string; line1: string; pincode: string; city: string; isDefault?: boolean }) => (
              <Card key={a._id} className="p-4 flex justify-between items-start gap-2">
                <div className="text-xs space-y-1">
                  <div className="font-extrabold text-blue-700">
                    {a.label} • {a.pincode} {a.isDefault && <Badge tone="green">Default</Badge>}
                  </div>
                  <div className="font-bold text-slate-900">{a.recipientName}</div>
                  <div className="text-slate-700">{a.line1}, {a.city}</div>
                </div>
                <div className="flex flex-col gap-1">
                  {!a.isDefault && (
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        await api.patch(`/addresses/${a._id}`, { isDefault: true });
                        qc.invalidateQueries({ queryKey: ['addresses'] });
                      }}
                    >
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
                        pincode: a.pincode,
                        city: a.city,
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

      {/* B. PROFILE & SECURITY */}
      {(activeTab === 'profile' || activeTab === 'settings') && (
        <div className="space-y-5">
          <Card className="p-6 space-y-4">
            <h2 className="text-lg font-extrabold text-slate-900">{t('customer:dashboard.tabs.profile')}</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  const cleanName = profileForm.fullName.trim();
                  if (cleanName && isPhoneLikeName(cleanName, user?.mobile)) {
                    showErr(isHindi ? 'कृपया फ़ोन नंबर की जगह अपना पूरा नाम दर्ज करें।' : 'Please enter your full name, not a phone number.');
                    return;
                  }
                  const payload: { fullName?: string; email?: string } = {};
                  if (cleanName) payload.fullName = cleanName;
                  if (profileForm.email.trim()) payload.email = profileForm.email.trim();
                  const res = await api.patch('/auth/profile', payload);
                  if (user && accessToken) {
                    setAuth({
                      accessToken,
                      refreshToken: refreshToken || undefined,
                      user: {
                        ...user,
                        fullName: res.data?.data?.fullName || cleanName || user.fullName,
                        email: res.data?.data?.email ?? user.email,
                      },
                    });
                  }
                  showOk(isHindi ? 'प्रोफ़ाइल अपडेट की गई' : 'Profile details updated');
                } catch (err) {
                  showErr(err);
                }
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-xl text-sm"
            >
              <input value={profileForm.fullName} onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })} placeholder="Full Name" className="px-3 py-2 border rounded-xl" />
              <input type="email" value={profileForm.email} onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })} placeholder="Email" className="px-3 py-2 border rounded-xl" />
              <div className="sm:col-span-2 text-xs text-slate-500">
                {t('customer:auth.mobileLabel')}: <strong>+91 {user?.mobile}</strong> • Role: <strong>{translateRole(user?.activeRole, t)}</strong>
              </div>
              <div>
                <Button type="submit" size="sm">{isHindi ? 'प्रोफ़ाइल सहेजें' : 'Save Profile'}</Button>
              </div>
            </form>

            <div className="pt-4 border-t border-slate-100 max-w-xl space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-1.5">
                <Lock className="w-4 h-4 text-blue-600" /> {isHindi ? 'पासवर्ड बदलें' : 'Change Password'}
              </h3>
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
                className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs"
              >
                <input type="password" placeholder="Current Password" value={pwdForm.currentPassword} onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })} className="px-3 py-2 border rounded-xl" />
                <input type="password" required minLength={6} placeholder="New Password (min 6)" value={pwdForm.newPassword} onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })} className="px-3 py-2 border rounded-xl" />
                <Button type="submit" size="sm" variant="outline">{isHindi ? 'पासवर्ड अपडेट करें' : 'Update Password'}</Button>
              </form>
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

            <AssignedAgreementsPanel onNotify={(m) => showOk(m)} />

            <div className="pt-4 border-t border-slate-100 space-y-2 text-xs">
              <div className="flex items-center justify-between">
                <h3 className="font-extrabold text-slate-900">Active Sessions ({sessions.length})</h3>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={async () => {
                    await api.post('/auth/logout-all');
                    logout();
                    navigate('/login');
                  }}
                >
                  Revoke All Sessions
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
            <div className="flex justify-between items-center pt-2">
              <span className="font-black text-base">Total: {formatINR(invoiceQ.data.order?.totalPaise || 0)}</span>
              <Button size="sm" onClick={() => window.print()}><Printer className="w-3.5 h-3.5 mr-1" /> Print</Button>
            </div>
          </Card>
        </div>
      )}
    </DashboardShell>
  );
}
