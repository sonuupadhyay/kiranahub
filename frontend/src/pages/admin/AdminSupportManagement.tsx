import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  CreditCard,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  FolderKanban,
  Headphones,
  Inbox,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  RefreshCcw,
  RotateCcw,
  Scale,
  Send,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Store,
  Timer,
  Upload,
  UserCheck,
  Users,
  Warehouse,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { usePermissions } from '../../utils/rbac';
import { formatDateIST, formatINR } from '../../utils/format';

export const SUPPORT_SIDEBAR_TABS = new Set([
  'sup-dashboard',
  'sup-customer',
  'sup-retailer',
  'sup-wholesaler',
  'sup-dispute-payment',
  'sup-dispute-credit',
  'sup-dispute-order',
  'sup-dispute-refund',
  'sup-all',
  'sup-mine',
  'sup-unassigned',
  'sup-pending',
  'sup-in-progress',
  'sup-escalated',
  'sup-resolved',
  'sup-closed',
  'sup-categories',
  'sup-assignment',
  'sup-sla',
  'sup-reports',
  'sup-audit-logs',
  'sup-settings',
]);

const CHART_COLORS = ['#1d4ed8', '#059669', '#d97706', '#7c3aed', '#e11d48', '#0891b2'];

function priorityTone(p?: string): 'slate' | 'blue' | 'amber' | 'red' {
  if (p === 'critical' || p === 'urgent') return 'red';
  if (p === 'high') return 'amber';
  if (p === 'medium') return 'blue';
  return 'slate';
}

function statusTone(s?: string): 'slate' | 'blue' | 'green' | 'amber' | 'red' {
  if (['resolved', 'closed', 'payment_verified'].includes(s || '')) return 'green';
  if (['escalated', 'rejected', 'overdue'].includes(s || '')) return 'red';
  if (['waiting_for_customer', 'waiting_for_internal', 'pending', 'resolution_proposed', 'approaching_deadline'].includes(s || '')) {
    return 'amber';
  }
  return 'blue';
}

async function downloadProtectedFile(url: string, filename: string, onNotify: (m: string) => void) {
  try {
    const res = await api.get(url, { responseType: 'blob' });
    const href = URL.createObjectURL(new Blob([res.data]));
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  } catch (err) {
    onNotify(getApiError(err));
  }
}

export function AdminSupportManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab: (nextTab: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const { can } = usePermissions();

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [creditSystemFilter, setCreditSystemFilter] = useState('all');
  const [selectedTicketId, setSelectedTicketId] = useState<string | null>(null);
  const [selectedDisputeId, setSelectedDisputeId] = useState<string | null>(null);
  const [showNewTicket, setShowNewTicket] = useState(false);
  const [showNewDispute, setShowNewDispute] = useState(false);

  const [replyText, setReplyText] = useState('');
  const [internalNoteText, setInternalNoteText] = useState('');
  const [assignStaffId, setAssignStaffId] = useState('');
  const [assignDept, setAssignDept] = useState('Customer Support');
  const [newPriority, setNewPriority] = useState<'low' | 'medium' | 'high' | 'critical'>('medium');
  const [priorityReason, setPriorityReason] = useState('');
  const [escalateTeam, setEscalateTeam] = useState('Dispute Resolution');
  const [escalateReason, setEscalateReason] = useState('');
  const [nextTicketStatus, setNextTicketStatus] = useState('in_progress');
  const [statusNotes, setStatusNotes] = useState('');

  const [newTicketForm, setNewTicketForm] = useState({
    ticketType: 'customer' as 'customer' | 'retailer' | 'wholesaler',
    category: 'order_issue',
    priority: 'medium' as 'low' | 'medium' | 'high' | 'critical',
    department: 'Customer Support',
    subject: '',
    description: '',
    relatedOrderNumber: '',
  });

  const [newDisputeForm, setNewDisputeForm] = useState({
    disputeKind: 'payment' as 'payment' | 'credit' | 'order' | 'refund',
    subType: 'payment_deducted_not_confirmed',
    userType: 'customer' as 'customer' | 'retailer' | 'wholesaler' | 'business_buyer',
    creditSystem: 'customer_retailer' as 'customer_retailer' | 'retailer_wholesaler' | 'third_party_lender',
    transactionRef: '',
    orderNumber: '',
    refundNumber: '',
    disputedAmountRupees: '0',
    description: '',
  });

  const [proposeForm, setProposeForm] = useState({
    outcome: 'payment_verified',
    summary: '',
    findings: '',
    resolutionAmountRupees: '',
    linkedActionRef: '',
  });

  const [catForm, setCatForm] = useState({
    code: '',
    name: '',
    nameHi: '',
    department: 'Customer Support',
    defaultPriority: 'medium' as 'low' | 'medium' | 'high' | 'critical',
    firstResponseTargetMins: 120,
    resolutionTargetMins: 1440,
  });

  const [slaDraft, setSlaDraft] = useState<any | null>(null);

  const invalidateAll = async () => {
    await qc.invalidateQueries({ queryKey: ['admin-support-mgmt'] });
    await qc.invalidateQueries({ queryKey: ['admin-sup-sidebar-counts'] });
  };

  const dashQ = useQuery({
    queryKey: ['admin-support-mgmt', 'dashboard'],
    enabled: tab === 'sup-dashboard',
    queryFn: async () => (await api.get('/admin/support-management/dashboard')).data.data,
  });

  const staffMetaQ = useQuery({
    queryKey: ['admin-support-mgmt', 'staff-meta'],
    enabled: Boolean(selectedTicketId) || tab === 'sup-assignment' || showNewTicket,
    queryFn: async () => (await api.get('/admin/support-management/staff-meta')).data.data,
  });

  const isTicketListTab = [
    'sup-customer',
    'sup-retailer',
    'sup-wholesaler',
    'sup-all',
    'sup-mine',
    'sup-unassigned',
    'sup-pending',
    'sup-in-progress',
    'sup-escalated',
    'sup-resolved',
    'sup-closed',
    'sup-assignment',
  ].includes(tab);

  const ticketsQ = useQuery({
    queryKey: ['admin-support-mgmt', 'tickets', tab, search, statusFilter, priorityFilter],
    enabled: isTicketListTab,
    queryFn: async () => {
      const params: Record<string, string | number> = { limit: 80 };
      if (tab === 'sup-customer') params.ticketType = 'customer';
      else if (tab === 'sup-retailer') params.ticketType = 'retailer';
      else if (tab === 'sup-wholesaler') params.ticketType = 'wholesaler';
      else if (tab === 'sup-mine') params.queue = 'mine';
      else if (tab === 'sup-unassigned' || tab === 'sup-assignment') params.queue = 'unassigned';
      else if (tab === 'sup-pending') params.queue = 'pending';
      else if (tab === 'sup-in-progress') params.status = 'in_progress';
      else if (tab === 'sup-escalated') params.status = 'escalated';
      else if (tab === 'sup-resolved') params.status = 'resolved';
      else if (tab === 'sup-closed') params.queue = 'closed';
      else if (statusFilter !== 'all') params.status = statusFilter;

      if (priorityFilter !== 'all') params.priority = priorityFilter;
      if (search.trim()) params.search = search.trim();
      return (await api.get('/admin/support-management/tickets', { params })).data.data;
    },
  });

  const disputeTabKind: Record<string, string> = {
    'sup-dispute-payment': 'payment',
    'sup-dispute-credit': 'credit',
    'sup-dispute-order': 'order',
    'sup-dispute-refund': 'refund',
  };

  const disputesQ = useQuery({
    queryKey: ['admin-support-mgmt', 'disputes', tab, search, creditSystemFilter],
    enabled: Boolean(disputeTabKind[tab]),
    queryFn: async () =>
      (
        await api.get('/admin/support-management/disputes', {
          params: {
            disputeKind: disputeTabKind[tab],
            creditSystem: tab === 'sup-dispute-credit' && creditSystemFilter !== 'all' ? creditSystemFilter : undefined,
            search: search.trim() || undefined,
            limit: 60,
          },
        })
      ).data.data,
  });

  const ticketDetailQ = useQuery({
    queryKey: ['admin-support-mgmt', 'ticket-detail', selectedTicketId],
    enabled: Boolean(selectedTicketId),
    queryFn: async () => (await api.get(`/admin/support-management/tickets/${selectedTicketId}`)).data.data,
  });

  const disputeDetailQ = useQuery({
    queryKey: ['admin-support-mgmt', 'dispute-detail', selectedDisputeId],
    enabled: Boolean(selectedDisputeId),
    queryFn: async () => (await api.get(`/admin/support-management/disputes/${selectedDisputeId}`)).data.data,
  });

  const categoriesQ = useQuery({
    queryKey: ['admin-support-mgmt', 'categories'],
    enabled: tab === 'sup-categories',
    queryFn: async () => (await api.get('/admin/support-management/categories')).data.data,
  });

  const slaQ = useQuery({
    queryKey: ['admin-support-mgmt', 'sla'],
    enabled: tab === 'sup-sla' || tab === 'sup-settings',
    queryFn: async () => {
      const d = (await api.get('/admin/support-management/sla')).data.data;
      setSlaDraft(d.settings);
      return d;
    },
  });

  const reportsQ = useQuery({
    queryKey: ['admin-support-mgmt', 'reports'],
    enabled: tab === 'sup-reports',
    queryFn: async () => (await api.get('/admin/support-management/reports')).data.data,
  });

  const auditsQ = useQuery({
    queryKey: ['admin-support-mgmt', 'audits', search],
    enabled: tab === 'sup-audit-logs',
    queryFn: async () =>
      (
        await api.get('/admin/support-management/audit-logs', {
          params: { ref: search.trim() || undefined, limit: 80 },
        })
      ).data.data,
  });

  const runAction = async (fn: () => Promise<any>, successMsg: string) => {
    try {
      await fn();
      onNotify(successMsg);
      await invalidateAll();
      if (selectedTicketId) await qc.invalidateQueries({ queryKey: ['admin-support-mgmt', 'ticket-detail', selectedTicketId] });
      if (selectedDisputeId) await qc.invalidateQueries({ queryKey: ['admin-support-mgmt', 'dispute-detail', selectedDisputeId] });
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const tabTitles: Record<string, { en: string; hi: string }> = {
    'sup-dashboard': { en: 'Support & Dispute Dashboard', hi: 'सहायता और विवाद डैशबोर्ड' },
    'sup-customer': { en: 'Customer Tickets', hi: 'ग्राहक सहायता टिकट' },
    'sup-retailer': { en: 'Retailer Tickets', hi: 'खुदरा विक्रेता टिकट' },
    'sup-wholesaler': { en: 'Wholesaler Tickets', hi: 'थोक विक्रेता टिकट' },
    'sup-dispute-payment': { en: 'Payment Disputes', hi: 'भुगतान विवाद' },
    'sup-dispute-credit': { en: 'Credit Disputes (Isolated Ledgers)', hi: 'क्रेडिट विवाद' },
    'sup-dispute-order': { en: 'Order Disputes (B2C & B2B)', hi: 'ऑर्डर विवाद' },
    'sup-dispute-refund': { en: 'Refund Disputes', hi: 'रिफंड विवाद' },
    'sup-all': { en: 'All Support Tickets', hi: 'सभी टिकट' },
    'sup-mine': { en: 'Assigned to Me', hi: 'मुझे सौंपे गए' },
    'sup-unassigned': { en: 'Unassigned Queue', hi: 'अनअसाइन किए गए टिकट' },
    'sup-pending': { en: 'Pending / Waiting Response', hi: 'लंबित टिकट' },
    'sup-in-progress': { en: 'In Progress Tickets', hi: 'प्रगति पर टिकट' },
    'sup-escalated': { en: 'Escalated Tickets', hi: 'एस्केलेटेड टिकट' },
    'sup-resolved': { en: 'Resolved Tickets', hi: 'सुलझाए गए टिकट' },
    'sup-closed': { en: 'Closed & Rejected Tickets', hi: 'बंद टिकट' },
    'sup-categories': { en: 'Ticket Categories & Routing', hi: 'टिकट श्रेणियाँ' },
    'sup-assignment': { en: 'Staff Assignment & Workload', hi: 'स्टाफ असाइनमेंट' },
    'sup-sla': { en: 'SLA & Escalation Management', hi: 'SLA और एस्केलेशन' },
    'sup-reports': { en: 'Support Reports & Analytics', hi: 'सहायता रिपोर्ट' },
    'sup-audit-logs': { en: 'Dispute Audit Logs', hi: 'विवाद ऑडिट लॉग' },
    'sup-settings': { en: 'Support Governance Settings', hi: 'सहायता सेटिंग्स' },
  };
  const headerTitle = tabTitles[tab] || { en: 'Support & Dispute Management', hi: 'सहायता प्रबंधन' };

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-blue-950 via-slate-900 to-indigo-950 text-white border-0 shadow-md">
        <div>
          <div className="flex items-center gap-2 text-blue-200 text-xs font-bold uppercase tracking-wider">
            <Headphones className="w-4 h-4 text-amber-400" />
            {isHindi ? 'मॉड्यूल 21 • सहायता, SLA और विवाद समाधान' : 'Module 21 • Support, SLA & Dispute Resolution'}
          </div>
          <h1 className="text-xl font-black mt-1">{isHindi ? headerTitle.hi : headerTitle.en}</h1>
          <p className="text-xs text-blue-100/80 mt-0.5">
            {isHindi
              ? 'गोपनीय आंतरिक नोट्स, सत्यापित बहीखाता जाँच, निजी अनुलग्नक और SLA एस्केलेशन'
              : 'Authoritative ledger verification, strict internal-note privacy, private evidence vault & SLA escalation.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="outline"
            className="bg-white/10 border-white/25 text-white hover:bg-white/20"
            onClick={() => invalidateAll()}
          >
            <RefreshCcw className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'रीफ़्रेश' : 'Refresh'}
          </Button>
          {can('disputes.create') && (
            <Button
              size="sm"
              variant="outline"
              className="bg-white/10 border-white/25 text-white hover:bg-white/20"
              onClick={() => setShowNewDispute(true)}
            >
              <ShieldAlert className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'नया विवाद दर्ज करें' : 'Open Dispute'}
            </Button>
          )}
          {can('support.create') && (
            <Button size="sm" variant="accent" onClick={() => setShowNewTicket(true)}>
              <Plus className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'नया टिकट' : 'Create Ticket'}
            </Button>
          )}
        </div>
      </Card>

      {/* 1. DASHBOARD */}
      {tab === 'sup-dashboard' && (
        <div className="space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            {[
              { label: isHindi ? 'कुल टिकट' : 'Total Tickets', val: dashQ.data?.kpis?.totalTickets ?? 0, goto: 'sup-all' },
              { label: isHindi ? 'नए टिकट' : 'New / Open', val: dashQ.data?.kpis?.newTickets ?? 0, goto: 'sup-all' },
              { label: isHindi ? 'सक्रिय खुले' : 'Open Tickets', val: dashQ.data?.kpis?.openTickets ?? 0, goto: 'sup-all' },
              { label: isHindi ? 'अनअसाइन' : 'Unassigned', val: dashQ.data?.kpis?.unassignedTickets ?? 0, goto: 'sup-unassigned' },
              { label: isHindi ? 'असाइन किए गए' : 'Assigned Tickets', val: dashQ.data?.kpis?.assignedTickets ?? 0, goto: 'sup-assignment' },
              { label: isHindi ? 'प्रगति पर' : 'In Progress', val: dashQ.data?.kpis?.inProgressTickets ?? 0, goto: 'sup-in-progress' },
              { label: isHindi ? 'ग्राहक प्रतीक्षारत' : 'Waiting Customer', val: dashQ.data?.kpis?.waitingCustomer ?? 0, goto: 'sup-pending' },
              { label: isHindi ? 'आंतरिक प्रतीक्षारत' : 'Waiting Internal', val: dashQ.data?.kpis?.waitingInternal ?? 0, goto: 'sup-pending' },
              { label: isHindi ? 'एस्केलेटेड' : 'Escalated Tickets', val: dashQ.data?.kpis?.escalatedTickets ?? 0, goto: 'sup-escalated' },
              { label: isHindi ? 'सुलझाए गए' : 'Resolved Tickets', val: dashQ.data?.kpis?.resolvedTickets ?? 0, goto: 'sup-resolved' },
              { label: isHindi ? 'बंद टिकट' : 'Closed Tickets', val: dashQ.data?.kpis?.closedTickets ?? 0, goto: 'sup-closed' },
              { label: isHindi ? 'अतिदेय (Overdue)' : 'Overdue Tickets', val: dashQ.data?.kpis?.overdueTickets ?? 0, goto: 'sup-sla' },
              { label: isHindi ? 'सक्रिय विवाद' : 'Total Active Disputes', val: dashQ.data?.kpis?.activeDisputes ?? 0, goto: 'sup-dispute-payment' },
              { label: isHindi ? 'औसत प्रथम प्रतिक्रिया (मि.)' : 'Avg First Response (m)', val: dashQ.data?.kpis?.avgFirstResponseMins ?? 0, goto: 'sup-reports' },
              { label: isHindi ? 'औसत समाधान समय (मि.)' : 'Avg Resolution (m)', val: dashQ.data?.kpis?.avgResolutionMins ?? 0, goto: 'sup-reports' },
            ].map((k, idx) => (
              <button
                key={idx}
                onClick={() => onNavigateTab(k.goto)}
                className="p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 text-left shadow-xs"
              >
                <div className="text-[11px] font-bold text-slate-500">{k.label}</div>
                <div className="text-2xl font-black text-slate-900 mt-1">{k.val}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <Card className="p-4">
              <h3 className="text-xs font-black text-slate-800 mb-3">
                1. {isHindi ? 'टिकट निर्माण, समाधान व एस्केलेशन रुझान' : 'Tickets Created, Resolved & Escalated Over Time'}
              </h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={dashQ.data?.charts?.ticketsOverTime || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip />
                    <Legend />
                    <Area type="monotone" dataKey="created" stroke="#1d4ed8" fill="#dbeafe" name="Created" />
                    <Area type="monotone" dataKey="resolved" stroke="#059669" fill="#d1fae5" name="Resolved" />
                    <Area type="monotone" dataKey="escalated" stroke="#e11d48" fill="#ffe4e6" name="Escalated" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="text-xs font-black text-slate-800 mb-3">
                2. {isHindi ? 'श्रेणी के अनुसार टिकट' : 'Tickets by Category'}
              </h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashQ.data?.charts?.byCategory || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="name" tick={{ fontSize: 10 }} />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="text-xs font-black text-slate-800 mb-3">
                3. {isHindi ? 'उपयोगकर्ता प्रकार (ग्राहक / रिटेलर / थोक)' : 'Customer vs Retailer vs Wholesaler'}
              </h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={dashQ.data?.charts?.byUserType || []} dataKey="count" nameKey="name" cx="50%" cy="50%" outerRadius={70} label>
                      {(dashQ.data?.charts?.byUserType || []).map((_: any, i: number) => (
                        <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip />
                    <Legend />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4">
              <h3 className="text-xs font-black text-slate-800 mb-3">
                4. {isHindi ? 'प्राथमिकता एवं विवाद विभाजन' : 'Disputes by Kind & SLA Staff Workload'}
              </h3>
              <div className="h-56">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashQ.data?.charts?.disputesByKind || []}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="kind" tick={{ fontSize: 11 }} />
                    <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                    <Tooltip />
                    <Bar dataKey="count" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          {/* 6 Live Dashboard Queues */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {[
              { title: isHindi ? 'हाल के टिकट' : 'Recently Created Tickets', items: dashQ.data?.sections?.recentlyCreated || [] },
              { title: isHindi ? 'उच्च प्राथमिकता टिकट' : 'High / Critical Priority Tickets', items: dashQ.data?.sections?.highPriority || [] },
              { title: isHindi ? 'स्टाफ असाइनमेंट प्रतीक्षारत' : 'Tickets Awaiting Assignment', items: dashQ.data?.sections?.awaitingAssignment || [] },
              { title: isHindi ? 'SLA समयसीमा के करीब' : 'Approaching SLA Deadlines', items: dashQ.data?.sections?.approachingSla || [] },
              { title: isHindi ? 'अतिदेय टिकट (Overdue)' : 'Overdue Tickets', items: dashQ.data?.sections?.overdueList || [] },
            ].map((sec, idx) => (
              <Card key={idx} className="p-4 space-y-2">
                <h4 className="text-xs font-black uppercase text-slate-800">{sec.title}</h4>
                {sec.items.length === 0 ? (
                  <p className="text-xs text-slate-400 py-3 text-center">{isHindi ? 'कोई रिकॉर्ड नहीं' : 'Queue is clear'}</p>
                ) : (
                  <div className="divide-y text-xs">
                    {sec.items.map((t: any) => (
                      <div key={t._id} className="py-2 flex items-center justify-between gap-2">
                        <div>
                          <div className="font-bold text-slate-900">
                            {t.ticketNumber} • {t.subject}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {t.ticketType?.toUpperCase()} • {t.department || 'Support'}
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge tone={priorityTone(t.priority)}>{t.priority}</Badge>
                          <Button size="sm" variant="outline" onClick={() => setSelectedTicketId(t._id)}>
                            <Eye className="w-3 h-3" />
                          </Button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            ))}

            <Card className="p-4 space-y-2">
              <h4 className="text-xs font-black uppercase text-slate-800">
                {isHindi ? 'हाल ही में सुलझाए गए विवाद' : 'Recently Resolved Disputes'}
              </h4>
              {(dashQ.data?.sections?.recentlyResolvedDisputes || []).length === 0 ? (
                <p className="text-xs text-slate-400 py-3 text-center">{isHindi ? 'कोई रिकॉर्ड नहीं' : 'No resolved disputes yet'}</p>
              ) : (
                <div className="divide-y text-xs">
                  {(dashQ.data?.sections?.recentlyResolvedDisputes || []).map((d: any) => (
                    <div key={d._id} className="py-2 flex items-center justify-between gap-2">
                      <div>
                        <div className="font-bold">{d.disputeRef} • {d.disputeKind.toUpperCase()}</div>
                        <div className="text-[11px] text-slate-500">{d.resolution?.summary}</div>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setSelectedDisputeId(d._id)}>
                        <Eye className="w-3 h-3" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        </div>
      )}

      {/* 2. TICKET LISTS (Customer, Retailer, Wholesaler, Queues, Staff Assignment) */}
      {isTicketListTab && (
        <div className="space-y-4">
          {tab === 'sup-assignment' && (
            <Card className="p-4">
              <h3 className="text-xs font-black uppercase text-slate-800 mb-3">
                {isHindi ? 'सक्रिय सपोर्ट स्टाफ कार्यभार' : 'Active Support Staff Workload & Departments'}
              </h3>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                {(staffMetaQ.data?.staff || []).map((s: any) => (
                  <div key={s.userId} className="p-3 rounded-xl border bg-slate-50">
                    <div className="font-extrabold text-slate-900">{s.fullName}</div>
                    <div className="text-[11px] text-slate-500">{s.department} ({s.staffRoleCode})</div>
                    <div className="mt-1 font-bold text-blue-700">{s.openTicketCount} open ticket(s)</div>
                  </div>
                ))}
              </div>
            </Card>
          )}

          <Card className="p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap gap-2">
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={isHindi ? 'टिकट #, विषय, ऑर्डर # खोजें...' : 'Search TKT #, Subject, Order #...'}
                  className="h-9 px-3 border rounded-xl text-xs w-64"
                />
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value)}
                  className="h-9 px-3 border rounded-xl text-xs bg-white"
                >
                  <option value="all">{isHindi ? 'सभी प्राथमिकताएँ' : 'All Priorities'}</option>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="critical">Critical</option>
                </select>
                {tab === 'sup-all' && (
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-9 px-3 border rounded-xl text-xs bg-white"
                  >
                    <option value="all">All Statuses</option>
                    <option value="open">Open</option>
                    <option value="assigned">Assigned</option>
                    <option value="in_progress">In Progress</option>
                    <option value="waiting_for_customer">Waiting for Customer</option>
                    <option value="waiting_for_internal">Waiting for Internal</option>
                    <option value="escalated">Escalated</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                  </select>
                )}
              </div>
              <div className="text-xs font-bold text-slate-600">
                {isHindi ? 'कुल:' : 'Total:'} {ticketsQ.data?.total ?? 0}
              </div>
            </div>

            {(ticketsQ.data?.items || []).length === 0 ? (
              <EmptyState title={isHindi ? 'कोई टिकट नहीं मिला' : 'No Tickets Found'} description="Queue has no matching records." />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 border-y text-slate-600">
                    <tr>
                      <th className="p-2.5 text-left">Ticket #</th>
                      <th className="p-2.5 text-left">Subject & Category</th>
                      <th className="p-2.5 text-left">Creator & Order</th>
                      <th className="p-2.5 text-left">Priority</th>
                      <th className="p-2.5 text-left">Assignee & Dept</th>
                      <th className="p-2.5 text-left">Status & SLA</th>
                      <th className="p-2.5 text-right">Manage</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(ticketsQ.data?.items || []).map((t: any) => (
                      <tr key={t._id} className="hover:bg-slate-50/70">
                        <td className="p-2.5 font-mono font-bold text-blue-700">{t.ticketNumber}</td>
                        <td className="p-2.5">
                          <div className="font-bold text-slate-900">{t.subject}</div>
                          <div className="text-[11px] text-slate-500">
                            {t.ticketType?.toUpperCase()} • {t.category}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <div className="font-semibold">{t.creatorName}</div>
                          <div className="text-[11px] text-slate-500">
                            {t.creatorMobileMasked} {t.relatedOrderNumber ? `• ${t.relatedOrderNumber}` : ''}
                          </div>
                        </td>
                        <td className="p-2.5">
                          <Badge tone={priorityTone(t.priority)}>{t.priority || 'medium'}</Badge>
                        </td>
                        <td className="p-2.5">
                          <div className="font-semibold">{t.assignedToName || 'Unassigned'}</div>
                          <div className="text-[11px] text-slate-500">{t.department || 'Customer Support'}</div>
                        </td>
                        <td className="p-2.5 space-y-1">
                          <div>
                            <Badge tone={statusTone(t.status)}>{t.status}</Badge>
                          </div>
                          {t.slaStateComputed && (
                            <div className="text-[10px] font-mono text-slate-500">{t.slaStateComputed}</div>
                          )}
                        </td>
                        <td className="p-2.5 text-right">
                          <Button size="sm" variant="outline" onClick={() => setSelectedTicketId(t._id)}>
                            <Eye className="w-3.5 h-3.5 mr-1" />
                            {isHindi ? 'खोलें' : 'Investigate'}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 3. DISPUTE QUEUES (Payment, Credit Isolated Systems, Order, Refund) */}
      {Boolean(disputeTabKind[tab]) && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Dispute Ref, Txn, Order #..."
                className="h-9 px-3 border rounded-xl text-xs w-64"
              />
              {tab === 'sup-dispute-credit' && (
                <select
                  value={creditSystemFilter}
                  onChange={(e) => setCreditSystemFilter(e.target.value)}
                  className="h-9 px-3 border rounded-xl text-xs bg-white"
                >
                  <option value="all">All 3 Isolated Credit Systems</option>
                  <option value="customer_retailer">System A: Customer–Retailer Khata</option>
                  <option value="retailer_wholesaler">System B: Retailer–Wholesaler Credit</option>
                  <option value="third_party_lender">System C: Third-Party Lender Credit</option>
                </select>
              )}
            </div>
            <div className="text-xs font-bold text-slate-600">Disputes: {disputesQ.data?.total ?? 0}</div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-y text-slate-600">
                <tr>
                  <th className="p-2.5 text-left">Dispute Ref</th>
                  <th className="p-2.5 text-left">Complainant & Reference</th>
                  <th className="p-2.5 text-left">Disputed vs Authoritative Ledger</th>
                  <th className="p-2.5 text-left">Status</th>
                  <th className="p-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(disputesQ.data?.items || []).map((d: any) => (
                  <tr key={d._id}>
                    <td className="p-2.5 font-mono font-bold text-blue-700">{d.disputeRef}</td>
                    <td className="p-2.5">
                      <div className="font-bold">{d.complainantName} ({d.userType})</div>
                      <div className="text-[11px] text-slate-500">
                        {d.subType} {d.creditSystem ? `• ${d.creditSystem}` : ''}{' '}
                        {d.transactionRef || d.orderNumber || d.refundNumber || ''}
                      </div>
                    </td>
                    <td className="p-2.5">
                      <div>Claimed: {formatINR(d.disputedAmountPaise || 0)}</div>
                      <div className="text-[11px] text-emerald-700 font-semibold">
                        Verified: {d.verifiedAmountPaise !== undefined ? formatINR(d.verifiedAmountPaise) : '-'} ({d.verifiedStatusSnapshot})
                      </div>
                    </td>
                    <td className="p-2.5">
                      <Badge tone={statusTone(d.status)}>{d.status}</Badge>
                    </td>
                    <td className="p-2.5 text-right">
                      <Button size="sm" variant="outline" onClick={() => setSelectedDisputeId(d._id)}>
                        <Eye className="w-3.5 h-3.5 mr-1" />
                        Investigate
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 4. CATEGORIES TAB */}
      {tab === 'sup-categories' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <Card className="p-4 space-y-2.5">
            <h3 className="font-black text-sm">Ticket Categories & Auto-Routing</h3>
            {(categoriesQ.data?.items || []).map((c: any) => (
              <div key={c._id} className="p-3 rounded-xl border flex justify-between items-center">
                <div>
                  <div className="font-bold">{c.name} ({c.code})</div>
                  <div className="text-[11px] text-slate-500">
                    Dept: {c.department} • SLA: {c.firstResponseTargetMins}m / {c.resolutionTargetMins}m
                  </div>
                </div>
                <Badge tone={priorityTone(c.defaultPriority)}>{c.defaultPriority}</Badge>
              </div>
            ))}
          </Card>

          {can('support.manage_sla') && (
            <Card className="p-4 space-y-3">
              <h3 className="font-black text-sm">Add / Update Ticket Category</h3>
              <input value={catForm.code} onChange={(e) => setCatForm({ ...catForm, code: e.target.value })} placeholder="Code (e.g. gst_invoice)" className="h-9 px-3 border rounded-xl w-full font-mono" />
              <input value={catForm.name} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} placeholder="Category Name" className="h-9 px-3 border rounded-xl w-full" />
              <input value={catForm.nameHi} onChange={(e) => setCatForm({ ...catForm, nameHi: e.target.value })} placeholder="Hindi Name (Optional)" className="h-9 px-3 border rounded-xl w-full" />
              <div className="grid grid-cols-2 gap-2">
                <input type="number" value={catForm.firstResponseTargetMins} onChange={(e) => setCatForm({ ...catForm, firstResponseTargetMins: Number(e.target.value) })} placeholder="First Resp (mins)" className="h-9 px-3 border rounded-xl" />
                <input type="number" value={catForm.resolutionTargetMins} onChange={(e) => setCatForm({ ...catForm, resolutionTargetMins: Number(e.target.value) })} placeholder="Resolution (mins)" className="h-9 px-3 border rounded-xl" />
              </div>
              <Button
                onClick={() =>
                  runAction(
                    () => api.post('/admin/support-management/categories', catForm),
                    'Ticket category saved cleanly'
                  )
                }
              >
                Save Category
              </Button>
            </Card>
          )}
        </div>
      )}

      {/* 5. SLA & ESCALATIONS / SETTINGS */}
      {(tab === 'sup-sla' || tab === 'sup-settings') && slaDraft && (
        <div className="space-y-4 text-xs">
          <Card className="p-5 space-y-4 max-w-3xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black">SLA Deadlines, Escalation & Dispute Policies</h3>
              {can('support.manage_sla') && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    runAction(
                      () => api.post('/admin/support-management/sla/run-escalations'),
                      'Executed overdue SLA deadline check cleanly'
                    )
                  }
                >
                  Run SLA Escalation Check
                </Button>
              )}
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(['low', 'medium', 'high', 'critical'] as const).map((lvl) => (
                <div key={lvl} className="p-3 rounded-xl border bg-slate-50 space-y-1.5">
                  <div className="font-bold uppercase">{lvl}</div>
                  <label className="block text-[10px] text-slate-500">1st Resp (mins)</label>
                  <input
                    type="number"
                    value={slaDraft.priorityTargets?.[lvl]?.firstResponseMins ?? 60}
                    onChange={(e) =>
                      setSlaDraft({
                        ...slaDraft,
                        priorityTargets: {
                          ...slaDraft.priorityTargets,
                          [lvl]: { ...slaDraft.priorityTargets[lvl], firstResponseMins: Number(e.target.value) },
                        },
                      })
                    }
                    className="h-8 px-2 border rounded-lg w-full bg-white"
                  />
                  <label className="block text-[10px] text-slate-500">Resolution (mins)</label>
                  <input
                    type="number"
                    value={slaDraft.priorityTargets?.[lvl]?.resolutionMins ?? 480}
                    onChange={(e) =>
                      setSlaDraft({
                        ...slaDraft,
                        priorityTargets: {
                          ...slaDraft.priorityTargets,
                          [lvl]: { ...slaDraft.priorityTargets[lvl], resolutionMins: Number(e.target.value) },
                        },
                      })
                    }
                    className="h-8 px-2 border rounded-lg w-full bg-white"
                  />
                </div>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="flex items-center gap-2 p-3 border rounded-xl">
                <input
                  type="checkbox"
                  checked={Boolean(slaDraft.autoEscalateOnOverdue)}
                  onChange={(e) => setSlaDraft({ ...slaDraft, autoEscalateOnOverdue: e.target.checked })}
                />
                <span>Auto-escalate breached SLA tickets</span>
              </label>
              <label className="flex items-center gap-2 p-3 border rounded-xl">
                <input
                  type="checkbox"
                  checked={Boolean(slaDraft.preventSelfApprovalOnDisputes)}
                  onChange={(e) => setSlaDraft({ ...slaDraft, preventSelfApprovalOnDisputes: e.target.checked })}
                />
                <span>Prevent maker self-approval on financial disputes</span>
              </label>
            </div>

            {can('support.manage_sla') && (
              <Button
                onClick={() =>
                  runAction(
                    () => api.put('/admin/support-management/sla', slaDraft),
                    'SLA & Support settings updated cleanly'
                  )
                }
              >
                Save SLA Settings
              </Button>
            )}
          </Card>

          {tab === 'sup-sla' && (
            <Card className="p-4 space-y-2">
              <h4 className="font-black">Recent Escalation Events ({slaQ.data?.escalations?.length || 0})</h4>
              {(slaQ.data?.escalations || []).map((e: any) => (
                <div key={e._id} className="p-2.5 border rounded-xl flex justify-between items-center">
                  <div>
                    <span className="font-mono font-bold text-rose-700">{e.escalationRef}</span> • L{e.level} → {e.toTeam}
                    <div className="text-[11px] text-slate-600">{e.reason}</div>
                  </div>
                  <Badge tone={e.autoTriggered ? 'red' : 'amber'}>{e.autoTriggered ? 'AUTO SLA' : 'MANUAL'}</Badge>
                </div>
              ))}
            </Card>
          )}
        </div>
      )}

      {/* 6. REPORTS & EXPORT */}
      {tab === 'sup-reports' && (
        <Card className="p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black">Live Database Support & Dispute Analytics</h3>
              <p className="text-slate-500">
                SLA Compliance: <strong>{reportsQ.data?.summary?.slaCompliantRatePct ?? 100}%</strong> • Reopened:{' '}
                <strong>{reportsQ.data?.summary?.reopenedCount ?? 0}</strong>
              </p>
            </div>
            {can('support.export') && (
              <div className="flex gap-2">
                {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                  <Button
                    key={fmt}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      downloadProtectedFile(
                        `/admin/support-management/reports/export?format=${fmt}`,
                        `support-dispute-report.${fmt}`,
                        onNotify
                      )
                    }
                  >
                    <Download className="w-3.5 h-3.5 mr-1" />
                    {fmt.toUpperCase()}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </Card>
      )}

      {/* 7. AUDIT LOGS */}
      {tab === 'sup-audit-logs' && (
        <Card className="p-4 space-y-3 text-xs">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter Ticket # or Dispute Ref..."
            className="h-9 px-3 border rounded-xl w-64"
          />
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-y">
                <tr>
                  <th className="p-2 text-left">Audit Ref</th>
                  <th className="p-2 text-left">Record</th>
                  <th className="p-2 text-left">Action</th>
                  <th className="p-2 text-left">Actor</th>
                  <th className="p-2 text-left">Transition / Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(auditsQ.data?.items || []).map((a: any) => (
                  <tr key={a._id}>
                    <td className="p-2 font-mono">{a.auditRef}</td>
                    <td className="p-2 font-mono font-bold text-blue-700">{a.ticketNumber || a.disputeRef || '-'}</td>
                    <td className="p-2 font-bold">{a.action}</td>
                    <td className="p-2">{a.actorName}</td>
                    <td className="p-2 text-[11px]">{a.previousState ? `${a.previousState} → ${a.newState}` : a.reason || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* TICKET INVESTIGATION, PUBLIC REPLY VS PRIVATE INTERNAL NOTES MODAL */}
      {selectedTicketId && ticketDetailQ.data?.ticket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-start justify-between border-b pb-3">
              <div>
                <div className="font-mono font-bold text-blue-700">
                  {ticketDetailQ.data.ticket.ticketNumber} • {ticketDetailQ.data.ticket.ticketType?.toUpperCase()}
                </div>
                <h2 className="text-lg font-black text-slate-900">{ticketDetailQ.data.ticket.subject}</h2>
                <p className="text-slate-500">
                  Creator: {ticketDetailQ.data.ticket.creatorName} ({ticketDetailQ.data.ticket.creatorMobileMasked}) • SLA:{' '}
                  <strong>{ticketDetailQ.data.ticket.slaStateComputed}</strong>
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSelectedTicketId(null)}>
                <X className="w-4 h-4" />
              </Button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {can('support.assign') && (
                <Card className="p-3 space-y-2 bg-slate-50">
                  <div className="font-bold">Assign Staff & Dept</div>
                  <select value={assignStaffId} onChange={(e) => setAssignStaffId(e.target.value)} className="h-8 px-2 border rounded-lg w-full bg-white">
                    <option value="">Unassigned</option>
                    {(staffMetaQ.data?.staff || []).map((s: any) => (
                      <option key={s.userId} value={s.userId}>
                        {s.fullName} ({s.openTicketCount} open)
                      </option>
                    ))}
                  </select>
                  <select value={assignDept} onChange={(e) => setAssignDept(e.target.value)} className="h-8 px-2 border rounded-lg w-full bg-white">
                    {(staffMetaQ.data?.departments || ['Customer Support', 'Payment Support', 'Dispute Resolution']).map((d: string) => (
                      <option key={d} value={d}>{d}</option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    onClick={() =>
                      runAction(
                        () =>
                          api.post(`/admin/support-management/tickets/${selectedTicketId}/assign`, {
                            assignedTo: assignStaffId || undefined,
                            department: assignDept,
                          }),
                        'Assignment updated cleanly'
                      )
                    }
                  >
                    Save Assignment
                  </Button>
                </Card>
              )}

              {can('support.change_priority') && (
                <Card className="p-3 space-y-2 bg-slate-50">
                  <div className="font-bold">Change Priority</div>
                  <select value={newPriority} onChange={(e) => setNewPriority(e.target.value as any)} className="h-8 px-2 border rounded-lg w-full bg-white">
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                  <input value={priorityReason} onChange={(e) => setPriorityReason(e.target.value)} placeholder="Priority reason..." className="h-8 px-2 border rounded-lg w-full bg-white" />
                  <Button
                    size="sm"
                    onClick={() =>
                      runAction(
                        () =>
                          api.post(`/admin/support-management/tickets/${selectedTicketId}/priority`, {
                            priority: newPriority,
                            reason: priorityReason || 'Staff review',
                          }),
                        'Priority updated'
                      )
                    }
                  >
                    Update Priority
                  </Button>
                </Card>
              )}

              {can('support.change_status') && (
                <Card className="p-3 space-y-2 bg-slate-50">
                  <div className="font-bold">Transition Status</div>
                  <select value={nextTicketStatus} onChange={(e) => setNextTicketStatus(e.target.value)} className="h-8 px-2 border rounded-lg w-full bg-white">
                    <option value="open">Open</option>
                    <option value="in_progress">In Progress</option>
                    <option value="waiting_for_customer">Waiting Customer</option>
                    <option value="waiting_for_internal">Waiting Internal</option>
                    <option value="resolved">Resolved</option>
                    <option value="closed">Closed</option>
                    <option value="reopened">Reopened</option>
                  </select>
                  <input value={statusNotes} onChange={(e) => setStatusNotes(e.target.value)} placeholder="Resolution / Status note..." className="h-8 px-2 border rounded-lg w-full bg-white" />
                  <Button
                    size="sm"
                    onClick={() =>
                      runAction(
                        () =>
                          api.post(`/admin/support-management/tickets/${selectedTicketId}/status`, {
                            status: nextTicketStatus,
                            notes: statusNotes,
                            resolutionNotes: nextTicketStatus === 'resolved' ? statusNotes : undefined,
                          }),
                        `Status transitioned to ${nextTicketStatus}`
                      )
                    }
                  >
                    Apply Status
                  </Button>
                </Card>
              )}
            </div>

            {/* Conversation History cleanly distinguishing PUBLIC REPLIES vs PRIVATE INTERNAL NOTES */}
            <div className="space-y-2">
              <div className="font-extrabold">Conversation & Investigation Feed</div>
              <div className="max-h-56 overflow-y-auto space-y-2 p-3 rounded-xl border bg-slate-50">
                {(ticketDetailQ.data.messages || []).map((m: any) => (
                  <div
                    key={m._id}
                    className={`p-2.5 rounded-xl border ${
                      m.isInternal ? 'bg-amber-50 border-amber-300 text-amber-950' : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="flex justify-between items-center text-[10px] font-bold mb-1">
                      <span>
                        {m.isInternal ? '🔒 PRIVATE INTERNAL NOTE' : '💬 PUBLIC REPLY'} • {m.senderName} ({m.senderRole})
                      </span>
                      <span className="text-slate-400">{formatDateIST(m.createdAt)}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{m.body}</p>
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {can('support.reply') && (
                <div className="space-y-1.5">
                  <textarea
                    rows={2}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Public reply visible to user..."
                    className="w-full p-2.5 border rounded-xl"
                  />
                  <Button
                    size="sm"
                    onClick={() =>
                      runAction(async () => {
                        await api.post(`/admin/support-management/tickets/${selectedTicketId}/reply`, {
                          message: replyText,
                        });
                        setReplyText('');
                      }, 'Public reply sent & logged')
                    }
                  >
                    Send Public Reply
                  </Button>
                </div>
              )}

              {can('support.internal_note') && (
                <div className="space-y-1.5">
                  <textarea
                    rows={2}
                    value={internalNoteText}
                    onChange={(e) => setInternalNoteText(e.target.value)}
                    placeholder="Private internal staff note (NEVER exposed to user)..."
                    className="w-full p-2.5 border border-amber-300 bg-amber-50 rounded-xl"
                  />
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      runAction(async () => {
                        await api.post(`/admin/support-management/tickets/${selectedTicketId}/internal-note`, {
                          note: internalNoteText,
                        });
                        setInternalNoteText('');
                      }, 'Private internal note recorded')
                    }
                  >
                    Save Internal Note
                  </Button>
                </div>
              )}
            </div>

            {/* Secure Attachments & Escalation */}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
              <div className="flex flex-wrap gap-1.5">
                {(ticketDetailQ.data.attachments || []).map((att: any) => (
                  <Button
                    key={att._id}
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      downloadProtectedFile(
                        `/admin/support-management/attachments/${att._id}/download`,
                        att.originalName,
                        onNotify
                      )
                    }
                  >
                    <Download className="w-3 h-3 mr-1" />
                    {att.originalName}
                  </Button>
                ))}
              </div>
              {can('support.escalate') && (
                <div className="flex items-center gap-1.5">
                  <input
                    value={escalateReason}
                    onChange={(e) => setEscalateReason(e.target.value)}
                    placeholder="Escalation reason..."
                    className="h-8 px-2 border rounded-lg"
                  />
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() =>
                      runAction(
                        () =>
                          api.post(`/admin/support-management/tickets/${selectedTicketId}/escalate`, {
                            toTeam: escalateTeam,
                            reason: escalateReason || 'Escalated for specialist investigation',
                          }),
                        'Ticket escalated cleanly'
                      )
                    }
                  >
                    Escalate
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* DISPUTE INVESTIGATION & MAKER-CHECKER RESOLUTION MODAL */}
      {selectedDisputeId && disputeDetailQ.data?.dispute && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b pb-2">
              <div>
                <div className="font-mono font-bold text-blue-700">{disputeDetailQ.data.dispute.disputeRef}</div>
                <h3 className="text-base font-black">{disputeDetailQ.data.dispute.disputeKind.toUpperCase()} Dispute</h3>
              </div>
              <Button size="sm" variant="outline" onClick={() => setSelectedDisputeId(null)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-200">
              <div className="font-bold text-blue-900">Authoritative Backend Verification</div>
              <p className="text-blue-800 mt-0.5">{disputeDetailQ.data.dispute.verificationSummary}</p>
            </div>

            {can('disputes.resolve') && !['resolved', 'rejected'].includes(disputeDetailQ.data.dispute.status) && (
              <div className="space-y-2 border-t pt-3">
                <div className="font-bold">Propose Dispute Resolution</div>
                <select value={proposeForm.outcome} onChange={(e) => setProposeForm({ ...proposeForm, outcome: e.target.value })} className="h-9 px-3 border rounded-xl w-full bg-white">
                  <option value="payment_verified">Payment Verified</option>
                  <option value="refund_approved">Refund Approved (via Finance Workflow)</option>
                  <option value="refund_rejected">Refund Rejected</option>
                  <option value="credit_record_corrected">Credit Record Corrected</option>
                  <option value="resolved_customer_favour">Resolved in Customer Favour</option>
                  <option value="resolved_retailer_favour">Resolved in Retailer Favour</option>
                  <option value="resolved_wholesaler_favour">Resolved in Wholesaler Favour</option>
                  <option value="no_error_found">No Error Found</option>
                </select>
                <input
                  value={proposeForm.summary}
                  onChange={(e) => setProposeForm({ ...proposeForm, summary: e.target.value })}
                  placeholder="Resolution summary & linked Finance/Order ref..."
                  className="h-9 px-3 border rounded-xl w-full"
                />
                <Button
                  size="sm"
                  onClick={() =>
                    runAction(
                      () => api.post(`/admin/support-management/disputes/${selectedDisputeId}/propose-resolution`, proposeForm),
                      'Dispute resolution proposed cleanly'
                    )
                  }
                >
                  Propose Resolution
                </Button>
              </div>
            )}

            {can('disputes.approve') && disputeDetailQ.data.dispute.status === 'resolution_proposed' && (
              <div className="flex gap-2 border-t pt-3">
                <Button
                  size="sm"
                  onClick={() =>
                    runAction(
                      () =>
                        api.post(`/admin/support-management/disputes/${selectedDisputeId}/decision`, {
                          decision: 'approved',
                        }),
                      'Dispute approved & resolved'
                    )
                  }
                >
                  Approve & Resolve
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  onClick={() =>
                    runAction(
                      () =>
                        api.post(`/admin/support-management/disputes/${selectedDisputeId}/decision`, {
                          decision: 'rejected',
                          rejectionReason: 'Insufficient verified proof',
                        }),
                      'Dispute rejected'
                    )
                  }
                >
                  Reject Claim
                </Button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* CREATE TICKET MODAL */}
      {showNewTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-base font-black">Create Support Ticket</h3>
              <Button size="sm" variant="outline" onClick={() => setShowNewTicket(false)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={newTicketForm.ticketType} onChange={(e) => setNewTicketForm({ ...newTicketForm, ticketType: e.target.value as any })} className="h-9 px-3 border rounded-xl bg-white">
                <option value="customer">Customer</option>
                <option value="retailer">Retailer</option>
                <option value="wholesaler">Wholesaler</option>
              </select>
              <select value={newTicketForm.priority} onChange={(e) => setNewTicketForm({ ...newTicketForm, priority: e.target.value as any })} className="h-9 px-3 border rounded-xl bg-white">
                <option value="low">Low</option>
                <option value="medium">Medium</option>
                <option value="high">High</option>
                <option value="critical">Critical</option>
              </select>
            </div>
            <input value={newTicketForm.subject} onChange={(e) => setNewTicketForm({ ...newTicketForm, subject: e.target.value })} placeholder="Ticket Subject" className="h-9 px-3 border rounded-xl w-full" />
            <textarea rows={4} value={newTicketForm.description} onChange={(e) => setNewTicketForm({ ...newTicketForm, description: e.target.value })} placeholder="Describe issue..." className="p-3 border rounded-xl w-full" />
            <Button
              onClick={() =>
                runAction(async () => {
                  await api.post('/admin/support-management/tickets', newTicketForm);
                  setShowNewTicket(false);
                }, 'Support ticket created cleanly')
              }
            >
              Create Ticket
            </Button>
          </div>
        </div>
      )}

      {/* OPEN DISPUTE MODAL */}
      {showNewDispute && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-lg w-full p-6 space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-base font-black">Open Verified Dispute Case</h3>
              <Button size="sm" variant="outline" onClick={() => setShowNewDispute(false)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={newDisputeForm.disputeKind} onChange={(e) => setNewDisputeForm({ ...newDisputeForm, disputeKind: e.target.value as any })} className="h-9 px-3 border rounded-xl bg-white">
                <option value="payment">Payment Dispute</option>
                <option value="credit">Credit Dispute</option>
                <option value="order">Order Dispute</option>
                <option value="refund">Refund Dispute</option>
              </select>
              <input value={newDisputeForm.transactionRef} onChange={(e) => setNewDisputeForm({ ...newDisputeForm, transactionRef: e.target.value })} placeholder="Txn / Order / Refund Ref" className="h-9 px-3 border rounded-xl" />
            </div>
            <textarea rows={3} value={newDisputeForm.description} onChange={(e) => setNewDisputeForm({ ...newDisputeForm, description: e.target.value })} placeholder="Dispute details..." className="p-3 border rounded-xl w-full" />
            <Button
              onClick={() =>
                runAction(async () => {
                  await api.post('/admin/support-management/disputes', {
                    ...newDisputeForm,
                    disputedAmountRupees: Number(newDisputeForm.disputedAmountRupees || 0),
                  });
                  setShowNewDispute(false);
                }, 'Dispute created with authoritative backend check')
              }
            >
              Submit Dispute
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
