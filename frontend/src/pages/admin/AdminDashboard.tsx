import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  BarChart3,
  BookOpenCheck,
  CheckSquare,
  FileText,
  Home,
  Landmark,
  MapPin,
  Package,
  Settings,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { DashboardShell, NavTab } from '../../layouts/DashboardShell';
import { Badge, Button, Card, StatCard, StatusPill } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export function AdminDashboard() {
  const qc = useQueryClient();
  const [activeTab, setActiveTab] = useState('overview');
  const [msg, setMsg] = useState('');

  const [newPincode, setNewPincode] = useState({ pincode: '', areaName: '', city: 'Bhopal' });
  const [b2cFeeBps, setB2cFeeBps] = useState('300');
  const [b2bFeeBps, setB2bFeeBps] = useState('150');
  const [cmsSlug, setCmsSlug] = useState('terms');
  const [cmsTitle, setCmsTitle] = useState('');
  const [cmsContent, setCmsContent] = useState('');

  const { data: dash } = useQuery({
    queryKey: ['admin-dashboard'],
    queryFn: async () => (await api.get('/admin/dashboard')).data.data,
  });
  const { data: verifications } = useQuery({
    queryKey: ['admin-verifications'],
    queryFn: async () => (await api.get('/admin/verifications')).data.data,
  });
  const { data: users = [] } = useQuery({
    queryKey: ['admin-users'],
    queryFn: async () => (await api.get('/admin/users')).data.data,
  });
  const { data: pincodes = [] } = useQuery({
    queryKey: ['admin-pincodes'],
    queryFn: async () => (await api.get('/admin/pincodes')).data.data,
  });
  const { data: orders = [] } = useQuery({
    queryKey: ['admin-orders'],
    queryFn: async () => (await api.get('/admin/orders')).data.data,
  });
  const { data: settlements = [] } = useQuery({
    queryKey: ['admin-settlements'],
    queryFn: async () => (await api.get('/admin/settlements')).data.data,
  });
  const { data: creditMon } = useQuery({
    queryKey: ['admin-credit-mon'],
    queryFn: async () => (await api.get('/admin/credit-monitoring')).data.data,
  });
  const { data: cmsPages = [] } = useQuery({
    queryKey: ['admin-cms'],
    queryFn: async () => (await api.get('/admin/cms')).data.data,
  });
  const { data: auditLogs = [] } = useQuery({
    queryKey: ['admin-audit'],
    queryFn: async () => (await api.get('/admin/audit-logs')).data.data,
  });

  const tabs: NavTab[] = [
    { id: 'overview', label: 'Dashboard & GMV', icon: <Home className="w-4 h-4" /> },
    { id: 'verifications', label: 'Seller & Buyer Approvals', icon: <CheckSquare className="w-4 h-4" />, badge: dash?.counts?.pendingVerifications },
    { id: 'users', label: 'Users & Roles', icon: <Users className="w-4 h-4" /> },
    { id: 'pincodes', label: 'Pincodes & Service Areas', icon: <MapPin className="w-4 h-4" /> },
    { id: 'orders', label: 'B2C & B2B Orders', icon: <Package className="w-4 h-4" /> },
    { id: 'settlements', label: 'Payments & Settlements', icon: <Landmark className="w-4 h-4" /> },
    { id: 'credit', label: 'Credit & Lender Monitor', icon: <BookOpenCheck className="w-4 h-4" /> },
    { id: 'settings', label: 'Commissions & Settings', icon: <Settings className="w-4 h-4" /> },
    { id: 'cms', label: 'CMS & Legal Policies', icon: <FileText className="w-4 h-4" /> },
    { id: 'audit', label: 'Audit Logs', icon: <Activity className="w-4 h-4" /> },
  ];

  const verifyEntity = async (entityType: string, id: string, status: string) => {
    try {
      await api.patch(`/admin/verifications/${entityType}/${id}`, { status });
      setMsg(`Updated ${entityType} status to ${status}`);
      await qc.invalidateQueries({ queryKey: ['admin-verifications'] });
      await qc.invalidateQueries({ queryKey: ['admin-dashboard'] });
    } catch (err) { setMsg(getApiError(err)); }
  };

  return (
    <DashboardShell
      title="Super Admin Ecosystem Control"
      subtitle="RashanHub Marketplace Governance & Analytics"
      roleBadge="SUPER ADMIN"
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
    >
      {msg && <div className="p-3 rounded-xl bg-blue-50 text-xs font-bold text-blue-900">{msg}</div>}

      {activeTab === 'overview' && dash && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <StatCard label="B2C GMV" value={formatINR(dash.financials.b2cGmvPaise)} subtext={`${dash.counts.b2cOrders} orders`} icon={<BarChart3 className="w-5 h-5" />} />
            <StatCard label="B2B GMV" value={formatINR(dash.financials.b2bGmvPaise)} subtext={`${dash.counts.b2bOrders} orders`} tone="blue" icon={<Package className="w-5 h-5" />} />
            <StatCard label="Platform Fee Revenue" value={formatINR(dash.financials.platformRevenuePaise)} subtext="Separated from GMV" icon={<Landmark className="w-5 h-5" />} />
            <StatCard label="Pending Verifications" value={dash.counts.pendingVerifications} tone="amber" icon={<ShieldCheck className="w-5 h-5" />} />
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            <Card className="p-3.5 text-center"><div className="text-xs text-slate-500">Customers</div><div className="text-xl font-black">{dash.counts.customers}</div></Card>
            <Card className="p-3.5 text-center"><div className="text-xs text-slate-500">Business Buyers</div><div className="text-xl font-black">{dash.counts.businessBuyers}</div></Card>
            <Card className="p-3.5 text-center"><div className="text-xs text-slate-500">Retail Shops</div><div className="text-xl font-black">{dash.counts.retailShops}</div></Card>
            <Card className="p-3.5 text-center"><div className="text-xs text-slate-500">Wholesalers</div><div className="text-xl font-black">{dash.counts.wholesalers}</div></Card>
            <Card className="p-3.5 text-center"><div className="text-xs text-slate-500">Delivery Partners</div><div className="text-xl font-black">{dash.counts.deliveryPartners}</div></Card>
          </div>
        </div>
      )}

      {activeTab === 'verifications' && verifications && (
        <div className="space-y-5">
          {[
            ['shop', 'Retail Kirana Shops', verifications.shops, 'name'],
            ['wholesaler', 'Wholesalers / Distributors', verifications.wholesalers, 'companyName'],
            ['business', 'Business Buyers', verifications.businesses, 'businessName'],
            ['delivery', 'Delivery Partners', verifications.deliveryPartners, 'vehicleNumber'],
          ].map(([type, title, list, nameField]) => (
            <Card key={String(type)} className="p-5 space-y-3">
              <h3 className="font-extrabold text-base">{String(title)}</h3>
              {(list as Array<Record<string, unknown>>).map((item) => {
                const st = String(item.approvalStatus || item.verificationStatus);
                return (
                  <div key={String(item._id)} className="flex flex-wrap justify-between items-center gap-2 py-2 border-b last:border-0 text-xs">
                    <div>
                      <span className="font-bold text-sm">{String(item[String(nameField)])}</span>
                      <span className="text-slate-500 ml-2">Pincode: {String(item.pincode || 'Bhopal')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <StatusPill status={st} />
                      <Button size="sm" onClick={() => verifyEntity(String(type), String(item._id), 'approved')}>Approve</Button>
                      <Button size="sm" variant="danger" onClick={() => verifyEntity(String(type), String(item._id), 'suspended')}>Suspend</Button>
                    </div>
                  </div>
                );
              })}
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'users' && (
        <Card className="p-5 space-y-2">
          <h2 className="font-extrabold text-base mb-2">Platform Users ({users.length})</h2>
          {users.map((u: { _id: string; fullName: string; mobile: string; roles: string[]; status: string }) => (
            <div key={u._id} className="flex flex-wrap justify-between items-center py-2 border-b text-xs">
              <div>
                <strong>{u.fullName}</strong> (+91 {u.mobile}) • Roles: {u.roles.join(', ')}
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={u.status} />
                <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/admin/users/${u._id}/status`, { status: u.status === 'active' ? 'suspended' : 'active' }); qc.invalidateQueries({ queryKey: ['admin-users'] }); }}>
                  {u.status === 'active' ? 'Suspend' : 'Activate'}
                </Button>
              </div>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'pincodes' && (
        <div className="space-y-4">
          <Card className="p-5">
            <h3 className="font-extrabold text-base mb-3">Add Serviceable Pincode</h3>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                await api.post('/admin/pincodes', newPincode);
                setNewPincode({ pincode: '', areaName: '', city: 'Bhopal' });
                qc.invalidateQueries({ queryKey: ['admin-pincodes'] });
              }}
              className="flex flex-wrap gap-3"
            >
              <input required maxLength={6} placeholder="6-digit Pincode" value={newPincode.pincode} onChange={(e) => setNewPincode({ ...newPincode, pincode: e.target.value })} className="px-3 py-2 border rounded-xl text-sm" />
              <input required placeholder="Area Name" value={newPincode.areaName} onChange={(e) => setNewPincode({ ...newPincode, areaName: e.target.value })} className="flex-1 px-3 py-2 border rounded-xl text-sm" />
              <Button type="submit">Add Area</Button>
            </form>
          </Card>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {pincodes.map((p: { _id: string; pincode: string; areaName: string; city: string }) => (
              <Card key={p._id} className="p-4 text-xs">
                <div className="font-black text-blue-700 text-base">{p.pincode}</div>
                <div className="font-bold text-slate-900">{p.areaName}</div>
                <div className="text-slate-500">{p.city}</div>
              </Card>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'orders' && (
        <Card className="p-5 space-y-2">
          <h2 className="font-extrabold text-base mb-2">All B2C & B2B Orders</h2>
          {orders.slice(0, 30).map((o: { _id: string; orderNumber: string; orderType: string; totalPaise: number; status: string; paymentMode: string }) => (
            <div key={o._id} className="flex justify-between items-center py-2 border-b text-xs">
              <div>
                <strong>{o.orderNumber}</strong> <Badge tone={o.orderType === 'b2b' ? 'blue' : 'green'}>{o.orderType.toUpperCase()}</Badge> • {o.paymentMode}
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={o.status} />
                <strong>{formatINR(o.totalPaise)}</strong>
              </div>
            </div>
          ))}
        </Card>
      )}

      {activeTab === 'settlements' && (
        <div className="space-y-4">
          <h2 className="text-lg font-extrabold">Seller Settlements & Reconciliation</h2>
          {settlements.map((s: { _id: string; settlementRef: string; grossPaise: number; platformFeePaise: number; netPayablePaise: number; status: string }) => (
            <Card key={s._id} className="p-4 flex justify-between items-center text-xs">
              <div>
                <strong>{s.settlementRef}</strong> • Gross {formatINR(s.grossPaise)} − Fee {formatINR(s.platformFeePaise)} = <strong>Net {formatINR(s.netPayablePaise)}</strong>
              </div>
              <div className="flex items-center gap-2">
                <StatusPill status={s.status} />
                {s.status === 'pending' && (
                  <Button size="sm" onClick={async () => { await api.patch(`/admin/settlements/${s._id}/settle`, { utrNumber: `UTR${Date.now()}` }); qc.invalidateQueries({ queryKey: ['admin-settlements'] }); }}>
                    Mark Settled
                  </Button>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {activeTab === 'credit' && creditMon && (
        <div className="space-y-4">
          <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 font-semibold">
            Compliance Guardrail: Super Admin can monitor Shopkeeper Credit, Supplier Credit, and Lender Applications, but cannot arbitrarily alter regulated lender underwriting or customer repayments.
          </div>
          <Card className="p-5 space-y-2">
            <h3 className="font-extrabold text-sm">Lender Applications ({creditMon.lenderApps?.length || 0})</h3>
            {creditMon.lenderApps?.map((l: { _id: string; applicationNumber: string; lendingType: string; approvedLimitPaise: number; status: string; isTestData: boolean }) => (
              <div key={l._id} className="flex justify-between text-xs py-1.5 border-b">
                <span><strong>{l.applicationNumber}</strong> ({l.lendingType}) {l.isTestData && <Badge tone="amber">TEST DATA</Badge>}</span>
                <span>{formatINR(l.approvedLimitPaise)} • <StatusPill status={l.status} /></span>
              </div>
            ))}
          </Card>
        </div>
      )}

      {activeTab === 'settings' && (
        <Card className="p-5 space-y-4">
          <h2 className="font-extrabold text-base">Configurable Commission & Revenue Rates</h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
            <div>
              <label className="block text-xs font-bold mb-1">B2C Commission (Basis Points: 300 = 3%)</label>
              <div className="flex gap-2">
                <input type="number" value={b2cFeeBps} onChange={(e) => setB2cFeeBps(e.target.value)} className="px-3 py-2 border rounded-xl flex-1" />
                <Button onClick={async () => { await api.put('/admin/settings', { key: 'b2c_commission_bps', value: Number(b2cFeeBps) }); setMsg('B2C commission updated'); }}>Save</Button>
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold mb-1">B2B Commission (Basis Points: 150 = 1.5%)</label>
              <div className="flex gap-2">
                <input type="number" value={b2bFeeBps} onChange={(e) => setB2bFeeBps(e.target.value)} className="px-3 py-2 border rounded-xl flex-1" />
                <Button onClick={async () => { await api.put('/admin/settings', { key: 'b2b_commission_bps', value: Number(b2bFeeBps) }); setMsg('B2B commission updated'); }}>Save</Button>
              </div>
            </div>
          </div>
        </Card>
      )}

      {activeTab === 'cms' && (
        <Card className="p-5 space-y-4">
          <h2 className="font-extrabold text-base">CMS & Legal Policy Management</h2>
          <div className="flex flex-wrap gap-2">
            {cmsPages.map((p: { slug: string; title: string; content: string }) => (
              <button
                key={p.slug}
                type="button"
                onClick={() => {
                  setCmsSlug(p.slug);
                  setCmsTitle(p.title);
                  setCmsContent(p.content);
                }}
                className="px-3 py-1.5 rounded-lg bg-surface hover:bg-blue-50 text-xs font-bold border"
              >
                {p.slug}
              </button>
            ))}
          </div>
          <input placeholder="Title" value={cmsTitle} onChange={(e) => setCmsTitle(e.target.value)} className="w-full px-3 py-2 border rounded-xl text-sm" />
          <textarea rows={4} placeholder="Page content..." value={cmsContent} onChange={(e) => setCmsContent(e.target.value)} className="w-full px-3 py-2 border rounded-xl text-sm" />
          <Button onClick={async () => { await api.put(`/admin/cms/${cmsSlug}`, { title: cmsTitle, content: cmsContent, sectionType: 'legal' }); setMsg(`Saved CMS page /page/${cmsSlug}`); }}>
            Publish CMS Page
          </Button>
        </Card>
      )}

      {activeTab === 'audit' && (
        <Card className="p-5 space-y-2">
          <h2 className="font-extrabold text-base mb-2">Immutable Security & Operational Audit Logs</h2>
          {auditLogs.slice(0, 40).map((a: { _id: string; action: string; resourceType: string; resourceId?: string; actorId?: { fullName: string }; createdAt: string }) => (
            <div key={a._id} className="flex justify-between text-xs py-1.5 border-b">
              <span><strong>{a.action}</strong> • {a.resourceType} ({a.resourceId || '—'}) by {a.actorId?.fullName || 'System'}</span>
              <span className="text-slate-400">{formatDateIST(a.createdAt)}</span>
            </div>
          ))}
        </Card>
      )}
    </DashboardShell>
  );
}
