import React, { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bell,
  BookOpenCheck,
  Calendar,
  CreditCard,
  Heart,
  HelpCircle,
  Home,
  LayoutGrid,
  ListChecks,
  MapPin,
  Package,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  ShoppingCart,
  Store,
  Tag,
  Truck,
  User as UserIcon,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, getApiError } from '../../services/api';
import { useAppStore } from '../../store/useAppStore';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, EmptyState, StatCard, StatusPill } from '../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../utils/format';
import { RoleAnalyticsPanel } from '../../components/RoleAnalyticsPanel';

export function CustomerDashboard() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { user, pincode, setCartDrawerOpen } = useAppStore();
  const [activeTab, setActiveTab] = useState(params.get('tab') || 'overview');
  const [msg, setMsg] = useState('');

  // Form States
  const [budgetRupees, setBudgetRupees] = useState('10000');
  const [newListName, setNewListName] = useState('');
  const [newListItem, setNewListItem] = useState('');
  const [addrForm, setAddrForm] = useState({ label: 'Home', recipientName: user?.fullName || '', mobile: user?.mobile || '', line1: '', pincode: '462001' });
  const [ticketForm, setTicketForm] = useState({ category: 'order', subject: '', description: '' });
  const [loanForm, setLoanForm] = useState({ requestedRupees: '2500', tenureDays: '30', consent: false, kyc: false });
  const [repayInputs, setRepayInputs] = useState<Record<string, string>>({});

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
    queryFn: async () => (await api.get('/users/notifications')).data.data,
    enabled: Boolean(user),
  });
  const { data: coupons = [] } = useQuery({
    queryKey: ['public-coupons'],
    queryFn: async () => (await api.get('/coupons/public')).data.data,
  });
  const { data: tickets = [] } = useQuery({
    queryKey: ['support-tickets'],
    queryFn: async () => (await api.get('/users/support')).data.data,
    enabled: Boolean(user),
  });
  const { data: shops = [] } = useQuery({
    queryKey: ['shops', pincode],
    queryFn: async () => (await api.get(`/shops?pincode=${pincode}`)).data.data,
  });

  const orders = ordersData?.items || [];
  const khataAccounts = khataData?.accounts || [];
  const khataTxns = khataData?.transactions || [];
  const lenderApps = lenderData?.applications || [];
  const notifications = notificationsData?.items || [];

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Overview', icon: <Home className="w-4 h-4" /> },
    { id: 'categories', label: 'Shop by Category', icon: <LayoutGrid className="w-4 h-4" /> },
    { id: 'shops', label: 'Nearby Shops', icon: <Store className="w-4 h-4" />, badge: shops.length },
    { id: 'search', label: 'Search Products', icon: <Search className="w-4 h-4" /> },
    { id: 'cart', label: 'My Cart', icon: <ShoppingCart className="w-4 h-4" /> },
    { id: 'orders', label: 'My Orders', icon: <Package className="w-4 h-4" />, badge: orders.length },
    { id: 'tracking', label: 'Order Tracking', icon: <Truck className="w-4 h-4" /> },
    { id: 'wishlist', label: 'My Wishlist', icon: <Heart className="w-4 h-4" />, badge: wishlist.length },
    { id: 'khata', label: 'Digital Khata', icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'shopkeeper_credit', label: 'Shopkeeper Credit', icon: <Wallet className="w-4 h-4" /> },
    { id: 'lender_credit', label: 'Lender Credit', icon: <CreditCard className="w-4 h-4" /> },
    { id: 'repayments', label: 'Repayments', icon: <RefreshCw className="w-4 h-4" /> },
    { id: 'family_list', label: 'Family Grocery List', icon: <ListChecks className="w-4 h-4" /> },
    { id: 'planner', label: 'Monthly Planner', icon: <Calendar className="w-4 h-4" /> },
    { id: 'subscriptions', label: 'Subscriptions', icon: <Repeat className="w-4 h-4" /> },
    { id: 'coupons', label: 'Coupons & Offers', icon: <Tag className="w-4 h-4" /> },
    { id: 'notifications', label: 'Notifications', icon: <Bell className="w-4 h-4" />, badge: notificationsData?.unreadCount },
    { id: 'support', label: 'Support & Complaints', icon: <HelpCircle className="w-4 h-4" /> },
    { id: 'profile', label: 'My Profile', icon: <UserIcon className="w-4 h-4" /> },
    { id: 'addresses', label: 'Address Book', icon: <MapPin className="w-4 h-4" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const handleTabChange = (id: string) => {
    if (id === 'categories' || id === 'search') return navigate('/marketplace');
    if (id === 'cart') return setCartDrawerOpen(true);
    setActiveTab(id);
  };

  const handleRepayKhata = async (accountId: string) => {
    const rupees = Number(repayInputs[accountId] || 0);
    if (rupees <= 0) return;
    try {
      await api.post(`/khata/my/${accountId}/repay`, { amountPaise: toPaiseInput(rupees), paymentMethod: 'upi' });
      setMsg(`Repayment of ₹${rupees} recorded in Digital Khata!`);
      await qc.invalidateQueries({ queryKey: ['my-khata'] });
    } catch (err) {
      setMsg(getApiError(err));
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
      setMsg('Mock Lender Application evaluated (TEST DATA). Review KFS & accept agreement below.');
      await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
    } catch (err) {
      setMsg(getApiError(err));
    }
  };

  const handleAcceptLoan = async (id: string) => {
    await api.post(`/lender-applications/${id}/accept-agreement`);
    setMsg('Mock loan agreement accepted & simulated disbursement recorded (TEST DATA).');
    await qc.invalidateQueries({ queryKey: ['my-lender-apps'] });
  };

  return (
    <DashboardShell
      title={`Welcome, ${user?.fullName?.split(' ')[0] || 'Customer'}`}
      subtitle={`Location: ${pincode}, Bhopal`}
      roleBadge="B2C CUSTOMER DASHBOARD"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={handleTabChange}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="Total Orders" value={orders.length} icon={<Package className="w-5 h-5" />} />
            <StatCard label="Khata Outstanding" value={formatINR(khataData?.totalOutstandingPaise)} tone="amber" icon={<BookOpenCheck className="w-5 h-5" />} />
            <StatCard label="Monthly Spent" value={formatINR(plannerData?.spentPaise)} tone="blue" icon={<Calendar className="w-5 h-5" />} />
            <StatCard label="Nearby Shops" value={shops.length} subtext={`Pincode ${pincode}`} icon={<Store className="w-5 h-5" />} />
          </div>

          <Card className="p-5">
            <div className="flex items-center justify-between mb-3">
              <h2 className="text-base font-extrabold text-slate-900">Recent Grocery Orders</h2>
              <Button size="sm" variant="outline" onClick={() => setActiveTab('orders')}>View All</Button>
            </div>
            {orders.slice(0, 4).map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; createdAt: string }) => (
              <div key={o._id} className="flex items-center justify-between py-2.5 border-b border-slate-100 last:border-0 text-sm">
                <div>
                  <span className="font-bold text-slate-900">{o.orderNumber}</span>
                  <span className="text-xs text-slate-400 ml-2">{formatDateIST(o.createdAt)}</span>
                </div>
                <div className="flex items-center gap-3">
                  <StatusPill status={o.status} />
                  <span className="font-extrabold">{formatINR(o.totalPaise)}</span>
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {activeTab === 'shops' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {shops.map((s: { _id: string; slug: string; name: string; address: string; estimatedDeliveryMins: number }) => (
            <Card key={s._id} className="p-4 flex justify-between items-center">
              <div>
                <h3 className="font-bold text-slate-900">{s.name}</h3>
                <p className="text-xs text-slate-500">{s.address} • {s.estimatedDeliveryMins} mins</p>
              </div>
              <Button size="sm" onClick={() => navigate(`/shops/${s.slug}`)}>Shop</Button>
            </Card>
          ))}
        </div>
      )}

      {(activeTab === 'orders' || activeTab === 'tracking') && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900">My Orders & Live Tracking</h2>
          {orders.length === 0 ? (
            <EmptyState title="No orders yet" description="Start shopping from Bhopal Kirana stores." />
          ) : (
            orders.map((o: { _id: string; orderNumber: string; totalPaise: number; status: string; paymentMode: string; paymentStatus: string; items: Array<{ name: string; quantity: number }>; statusHistory?: Array<{ status: string; timestamp: string }> }) => (
              <Card key={o._id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <span className="font-extrabold text-slate-900">{o.orderNumber}</span>
                    <span className="text-xs text-slate-500 ml-2">({o.paymentMode.toUpperCase()} • {o.paymentStatus})</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusPill status={o.status} />
                    <span className="font-black text-blue-700">{formatINR(o.totalPaise)}</span>
                  </div>
                </div>
                <p className="text-xs text-slate-600">
                  Items: {o.items.map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                </p>
                <div className="flex flex-wrap gap-2 text-[11px] text-slate-500">
                  {o.statusHistory?.map((h, idx) => (
                    <span key={idx} className="px-2 py-0.5 rounded bg-surface border border-slate-200">
                      {h.status} ({formatDateIST(h.timestamp)})
                    </span>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.post(`/orders/${o._id}/reorder`);
                      setCartDrawerOpen(true);
                    }}
                  >
                    Repeat Last Order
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
                      Cancel Order
                    </Button>
                  )}
                </div>
              </Card>
            ))
          )}
        </div>
      )}

      {activeTab === 'wishlist' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {wishlist.map((p: { _id: string; name: string; packSize: string; sellingPricePaise: number }) => (
            <Card key={p._id} className="p-4 flex justify-between items-center">
              <div>
                <h4 className="font-bold text-sm">{p.name}</h4>
                <p className="text-xs text-slate-500">{p.packSize} • {formatINR(p.sellingPricePaise)}</p>
              </div>
              <Button size="sm" onClick={() => navigate(`/product/${p._id}`)}>View</Button>
            </Card>
          ))}
        </div>
      )}

      {(activeTab === 'khata' || activeTab === 'shopkeeper_credit' || activeTab === 'repayments') && (
        <div className="space-y-5">
          <h2 className="text-lg font-extrabold text-slate-900">Digital Khata & Shopkeeper Credit</h2>
          {khataAccounts.map((a: { _id: string; shopId?: { name: string }; creditLimitPaise: number; outstandingPaise: number; durationDays: number; status: string; nextDueDate?: string }) => (
            <Card key={a._id} className="p-5 space-y-3">
              <div className="flex flex-wrap justify-between gap-3">
                <div>
                  <h3 className="font-extrabold text-slate-900">{a.shopId?.name || 'Local Shop'}</h3>
                  <p className="text-xs text-slate-500">Terms: {a.durationDays} days • Due: {formatDateIST(a.nextDueDate)}</p>
                </div>
                <StatusPill status={a.status} />
              </div>
              <div className="grid grid-cols-3 gap-3 text-xs bg-surface p-3 rounded-xl">
                <div><span className="text-slate-500">Limit</span><div className="font-extrabold">{formatINR(a.creditLimitPaise)}</div></div>
                <div><span className="text-slate-500">Outstanding</span><div className="font-extrabold text-rose-600">{formatINR(a.outstandingPaise)}</div></div>
                <div><span className="text-slate-500">Remaining</span><div className="font-extrabold text-blue-700">{formatINR(a.creditLimitPaise - a.outstandingPaise)}</div></div>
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
                  <Button onClick={() => handleRepayKhata(a._id)}>Pay via UPI</Button>
                </div>
              )}
            </Card>
          ))}

          <Card className="p-5">
            <h3 className="text-sm font-extrabold text-slate-900 mb-3">Immutable Khata Ledger History</h3>
            <div className="space-y-2 text-xs">
              {khataTxns.map((t: { _id: string; transactionRef: string; type: string; amountPaise: number; balanceAfterPaise: number; createdAt: string }) => (
                <div key={t._id} className="flex justify-between py-2 border-b border-slate-100">
                  <div>
                    <span className="font-bold">{t.transactionRef}</span> • <span className="uppercase">{t.type.replace('_', ' ')}</span>
                    <div className="text-slate-400">{formatDateIST(t.createdAt)}</div>
                  </div>
                  <div className="text-right">
                    <div className={`font-extrabold ${t.type === 'repayment' ? 'text-blue-600' : 'text-rose-600'}`}>
                      {t.type === 'repayment' ? '-' : '+'}{formatINR(t.amountPaise)}
                    </div>
                    <div className="text-slate-500">Bal: {formatINR(t.balanceAfterPaise)}</div>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      )}

      {activeTab === 'lender_credit' && (
        <div className="space-y-5">
          <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
            TEST DATA / SANDBOX MODE: Partner lending flows below use the Mock Lender Adapter. Regulated underwriting & disbursements occur solely through licensed RBI-regulated NBFC partners in production.
          </div>
          <Card className="p-5">
            <h3 className="text-base font-extrabold text-slate-900 mb-3">Apply for B2C Grocery Financing (Mock Adapter)</h3>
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
                Initiate partner KYC verification (no raw Aadhaar/PAN stored by platform).
              </label>
              <Button type="submit">Check Eligibility & Generate KFS</Button>
            </form>
          </Card>

          {lenderApps.map((l: { _id: string; applicationNumber: string; status: string; isTestData: boolean; approvedLimitPaise: number; outstandingPaise: number; aprBps: number; kfsDocument?: { totalRepayablePaise: number; coolingOffDays: number } }) => (
            <Card key={l._id} className="p-5 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-extrabold">{l.applicationNumber} {l.isTestData && <Badge tone="amber">TEST DATA</Badge>}</span>
                <StatusPill status={l.status} />
              </div>
              <p className="text-xs text-slate-600">
                Limit: <strong>{formatINR(l.approvedLimitPaise)}</strong> • APR: {(l.aprBps / 100).toFixed(1)}% • Outstanding: <strong>{formatINR(l.outstandingPaise)}</strong>
              </p>
              {l.kfsDocument && (
                <p className="text-xs text-slate-500">
                  KFS Total Repayable: {formatINR(l.kfsDocument.totalRepayablePaise)} • Cooling-off Period: {l.kfsDocument.coolingOffDays} days
                </p>
              )}
              {l.status === 'agreement_pending' && (
                <Button size="sm" onClick={() => handleAcceptLoan(l._id)}>Accept KFS & Disperse (Mock)</Button>
              )}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'planner' && (
        <Card className="p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-extrabold text-slate-900">Monthly Grocery Planner ({plannerData?.monthKey})</h2>
              <p className="text-xs text-slate-500">Track household grocery budget vs actual expenditure</p>
            </div>
            <div className="flex gap-2">
              <input
                type="number"
                value={budgetRupees}
                onChange={(e) => setBudgetRupees(e.target.value)}
                className="w-32 px-3 py-2 border border-slate-300 rounded-xl text-sm font-bold"
              />
              <Button
                size="sm"
                onClick={async () => {
                  await api.put('/customer/monthly-planner', {
                    monthKey: plannerData?.monthKey || new Date().toISOString().slice(0, 7),
                    budgetPaise: toPaiseInput(Number(budgetRupees)),
                  });
                  await qc.invalidateQueries({ queryKey: ['monthly-planner'] });
                }}
              >
                Update Budget
              </Button>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-4">
            <StatCard label="Monthly Budget" value={formatINR(plannerData?.budgetPaise)} />
            <StatCard label="Spent So Far" value={formatINR(plannerData?.spentPaise)} tone="amber" />
            <StatCard label="Remaining" value={formatINR(plannerData?.remainingPaise)} tone="blue" />
          </div>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={(plannerData?.dailyExpenditure || []).map((d: { date: string; amountPaise: number }) => ({ date: d.date, rupees: d.amountPaise / 100 }))}>
                <XAxis dataKey="date" tick={{ fontSize: 11 }} />
                <YAxis tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="rupees" fill="#1D4ED8" radius={[6, 6, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <RoleAnalyticsPanel role="customer" />
        </Card>
      )}

      {activeTab === 'family_list' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900">Shared Family Grocery Lists</h2>
          <div className="flex gap-2">
            <input
              placeholder="New list name (e.g. Monthly Ration)"
              value={newListName}
              onChange={(e) => setNewListName(e.target.value)}
              className="flex-1 px-3 py-2 border border-slate-300 rounded-xl text-sm"
            />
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
          </div>
          {familyLists.map((fl: { _id: string; name: string; items: Array<{ name: string; quantity: number; unit: string }> }) => (
            <div key={fl._id} className="p-4 rounded-xl bg-surface space-y-2">
              <h4 className="font-bold text-slate-900">{fl.name}</h4>
              <div className="flex gap-2">
                <input
                  placeholder="Add item..."
                  value={newListItem}
                  onChange={(e) => setNewListItem(e.target.value)}
                  className="flex-1 px-3 py-1.5 border border-slate-200 rounded-lg text-xs bg-white"
                />
                <Button
                  size="sm"
                  onClick={async () => {
                    if (!newListItem.trim()) return;
                    await api.post(`/customer/family-lists/${fl._id}/items`, { name: newListItem, quantity: 1 });
                    setNewListItem('');
                    await qc.invalidateQueries({ queryKey: ['family-lists'] });
                  }}
                >
                  Add
                </Button>
              </div>
              <ul className="text-xs text-slate-700 list-disc pl-5">
                {fl.items.map((it, idx) => <li key={idx}>{it.name} ({it.quantity} {it.unit})</li>)}
              </ul>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'subscriptions' && (
        <Card className="p-5 space-y-3">
          <h2 className="text-lg font-extrabold text-slate-900">Daily / Weekly Grocery Subscriptions</h2>
          {subscriptions.map((s: { _id: string; productId?: { name: string }; frequency: string; status: string }) => (
            <div key={s._id} className="flex items-center justify-between p-3 rounded-xl bg-surface text-sm">
              <div>
                <div className="font-bold">{s.productId?.name || 'Subscription Item'}</div>
                <div className="text-xs text-slate-500">Frequency: {s.frequency}</div>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={s.status} />
                <Button
                  size="sm"
                  variant="outline"
                  onClick={async () => {
                    await api.patch(`/customer/subscriptions/${s._id}`, { status: s.status === 'active' ? 'paused' : 'active' });
                    await qc.invalidateQueries({ queryKey: ['subscriptions'] });
                  }}
                >
                  {s.status === 'active' ? 'Pause' : 'Resume'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'coupons' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {coupons.map((c: { _id: string; code: string; title: string; description: string }) => (
            <Card key={c._id} className="p-4 border-dashed border-2 border-blue-300 bg-blue-50/40">
              <div className="text-base font-black text-blue-700">{c.code}</div>
              <div className="text-sm font-bold text-slate-900 mt-1">{c.title}</div>
              <div className="text-xs text-slate-600">{c.description}</div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'notifications' && (
        <Card className="p-5 space-y-3">
          <div className="flex justify-between items-center">
            <h2 className="text-lg font-extrabold">Notifications</h2>
            <Button size="sm" variant="outline" onClick={async () => { await api.post('/users/notifications/read-all'); qc.invalidateQueries({ queryKey: ['notifications'] }); }}>
              Mark All Read
            </Button>
          </div>
          {notifications.map((n: { _id: string; title: string; message: string; isRead: boolean; createdAt: string }) => (
            <div key={n._id} className={`p-3 rounded-xl border text-xs ${n.isRead ? 'bg-white' : 'bg-blue-50 border-blue-200'}`}>
              <div className="font-bold text-slate-900">{n.title}</div>
              <p className="text-slate-600 mt-0.5">{n.message}</p>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'support' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h2 className="text-base font-extrabold mb-3">Raise Support Ticket / Grievance</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.post('/users/support', ticketForm);
                setTicketForm({ category: 'order', subject: '', description: '' });
                await qc.invalidateQueries({ queryKey: ['support-tickets'] });
              }}
              className="space-y-3"
            >
              <input required placeholder="Subject" value={ticketForm.subject} onChange={(e) => setTicketForm({ ...ticketForm, subject: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              <textarea required placeholder="Describe issue..." value={ticketForm.description} onChange={(e) => setTicketForm({ ...ticketForm, description: e.target.value })} className="w-full px-3 py-2 border rounded-xl text-sm" />
              <Button type="submit">Submit Ticket</Button>
            </form>
          </Card>
          {tickets.map((t: { _id: string; ticketNumber: string; subject: string; status: string }) => (
            <Card key={t._id} className="p-4 flex justify-between items-center text-sm">
              <div><strong>{t.ticketNumber}</strong> — {t.subject}</div>
              <StatusPill status={t.status} />
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'addresses' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Add Delivery Address</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.post('/addresses', addrForm);
                setAddrForm({ ...addrForm, line1: '' });
                await qc.invalidateQueries({ queryKey: ['addresses'] });
              }}
              className="grid grid-cols-1 sm:grid-cols-2 gap-3"
            >
              <input required placeholder="Label (Home/Office)" value={addrForm.label} onChange={(e) => setAddrForm({ ...addrForm, label: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
              <input required placeholder="Pincode" maxLength={6} value={addrForm.pincode} onChange={(e) => setAddrForm({ ...addrForm, pincode: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
              <input required placeholder="Address Line 1" value={addrForm.line1} onChange={(e) => setAddrForm({ ...addrForm, line1: e.target.value })} className="sm:col-span-2 px-3 py-2 border rounded-xl text-sm" />
              <Button type="submit">Save Address</Button>
            </form>
          </Card>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {addresses.map((a: { _id: string; label: string; line1: string; pincode: string; city: string }) => (
              <Card key={a._id} className="p-4 flex justify-between items-start">
                <div className="text-xs">
                  <div className="font-extrabold text-blue-700">{a.label} • {a.pincode}</div>
                  <div className="text-slate-700 mt-1">{a.line1}, {a.city}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={async () => { await api.delete(`/addresses/${a._id}`); qc.invalidateQueries({ queryKey: ['addresses'] }); }}>
                  Remove
                </Button>
              </Card>
            ))}
          </div>
        </div>
      )}

      {(activeTab === 'profile' || activeTab === 'settings') && (
        <Card className="p-6 space-y-4">
          <h2 className="text-lg font-extrabold text-slate-900">Account Profile & Privacy Settings</h2>
          <div className="text-sm space-y-1">
            <p><strong>Name:</strong> {user?.fullName}</p>
            <p><strong>Mobile:</strong> +91 {user?.mobile}</p>
            <p><strong>Active Role:</strong> {user?.activeRole}</p>
          </div>
          <Button
            variant="danger"
            size="sm"
            onClick={async () => {
              if (window.confirm('Request permanent account deletion?')) {
                await api.post('/auth/delete-account');
                setMsg('Account deletion request recorded.');
              }
            }}
          >
            Request Account Deletion
          </Button>
        </Card>
      )}
    </DashboardShell>
  );
}
