import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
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
  ArrowUpRight,
  BarChart3,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  KeyRound,
  Lock,
  Package,
  Plus,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  ShoppingBag,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  UserX,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card, StatusPill } from '../../../components/ui/Primitives';
import { ImageUploadInput } from '../../../components/ui/ImageUploadInput';
import { formatDateIST } from '../../../utils/format';

export type StaffSubTab =
  | 'stf_dashboard'
  | 'stf_add'
  | 'stf_all'
  | 'stf_active'
  | 'stf_inactive'
  | 'stf_pending_invites'
  | 'stf_roles'
  | 'stf_create_role'
  | 'stf_role_permissions'
  | 'stf_permissions'
  | 'stf_order_access'
  | 'stf_inventory_access'
  | 'stf_finance_access'
  | 'stf_activity_logs'
  | 'stf_sessions'
  | 'stf_performance'
  | 'stf_suspended'
  | 'stf_notifications'
  | 'stf_settings';

interface Props {
  activeSection: StaffSubTab;
  onNavigateSection: (sub: StaffSubTab) => void;
  isHindi: boolean;
  isOwner: boolean;
  permissions: string[];
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}

const CHART_COLORS = ['#16a34a', '#d97706', '#64748b', '#dc2626', '#2563eb', '#7c3aed'];

export function RetailerStaffModule({
  activeSection,
  onNavigateSection,
  isHindi,
  isOwner,
  permissions,
  onNotifySuccess,
  onNotifyError,
}: Props) {
  const qc = useQueryClient();
  const tr = (en: string, hi: string) => (isHindi ? hi : en);

  const can = (perm: string) => {
    if (isOwner) return true;
    if (permissions.includes(perm) || permissions.includes('*')) return true;
    if (perm.startsWith('staff.') && permissions.includes('staff.manage')) return true;
    return false;
  };

  // List & filter state
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [deptFilter, setDeptFilter] = useState('all');
  const [sortBy, setSortBy] = useState<'createdAt' | 'fullName' | 'joiningDate' | 'lastLoginAt'>('createdAt');
  const [page, setPage] = useState(1);

  // Add Staff Form
  const [addForm, setAddForm] = useState({
    staffCode: '',
    fullName: '',
    mobile: '',
    email: '',
    avatarUrl: '',
    address: '',
    designation: '',
    department: 'Store Operations',
    joiningDate: new Date().toISOString().slice(0, 10),
    employmentStatus: 'full_time',
    roleCode: 'store_manager',
    status: 'active' as 'active' | 'inactive',
    activationMode: 'invitation' as 'direct_password' | 'invitation',
    deliveryChannel: 'sms' as 'email' | 'sms' | 'in_app',
    password: '',
  });
  const [editMemberDraft, setEditMemberDraft] = useState<Record<string, unknown> | null>(null);
  const [inviteFeedback, setInviteFeedback] = useState<{ providerMessage?: string; providerDelivered?: boolean } | null>(null);

  // Role Form & Editing
  const [roleForm, setRoleForm] = useState({ name: '', nameHi: '', description: '', permissions: ['dashboard.view'] as string[] });
  const [selectedRoleId, setSelectedRoleId] = useState('');
  const [selectedMemberId, setSelectedMemberId] = useState('');
  const [profileMember, setProfileMember] = useState<Record<string, unknown> | null>(null);
  const [memberCustomDraft, setMemberCustomDraft] = useState<string[]>([]);
  const [memberDeniedDraft, setMemberDeniedDraft] = useState<string[]>([]);
  const [reassignRoleCode, setReassignRoleCode] = useState('');

  // Activity Logs Filters
  const [logSearch, setLogSearch] = useState('');
  const [logModule, setLogModule] = useState('all');
  const [logStaffId, setLogStaffId] = useState('all');
  const [logOutcome, setLogOutcome] = useState<'all' | 'success' | 'failure'>('all');
  const [logStart, setLogStart] = useState('');
  const [logEnd, setLogEnd] = useState('');
  const [logPage, setLogPage] = useState(1);
  const [selectedLog, setSelectedLog] = useState<Record<string, unknown> | null>(null);

  // Performance Filters
  const [perfStart, setPerfStart] = useState('');
  const [perfEnd, setPerfEnd] = useState('');

  // Settings Draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown>>({});

  useEffect(() => {
    setPage(1);
  }, [activeSection]);

  useEffect(() => {
    const handler = () => {
      qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-stf-') });
    };
    window.addEventListener('rh:retailer-staff-event', handler);
    return () => window.removeEventListener('rh:retailer-staff-event', handler);
  }, [qc]);

  const statusForSection =
    activeSection === 'stf_active'
      ? 'active'
      : activeSection === 'stf_inactive'
      ? 'inactive'
      : activeSection === 'stf_suspended'
      ? 'suspended'
      : 'all';

  const dashQuery = useQuery({
    queryKey: ['retailer-stf-dashboard'],
    queryFn: async () => (await api.get('/retailer/staff/dashboard')).data.data,
    enabled: activeSection === 'stf_dashboard',
  });

  const catalogQuery = useQuery({
    queryKey: ['retailer-stf-catalog'],
    queryFn: async () => (await api.get('/retailer/staff/permissions/catalog')).data.data,
  });

  const rolesQuery = useQuery({
    queryKey: ['retailer-stf-roles'],
    queryFn: async () => (await api.get('/retailer/staff/roles')).data.data,
  });

  const membersQuery = useQuery({
    queryKey: ['retailer-stf-members', statusForSection, search, roleFilter, deptFilter, sortBy, page],
    queryFn: async () =>
      (
        await api.get('/retailer/staff/members', {
          params: {
            status: statusForSection,
            search,
            roleCode: roleFilter,
            department: deptFilter,
            sortBy,
            page,
            limit: 15,
          },
        })
      ).data.data,
  });

  const invitesQuery = useQuery({
    queryKey: ['retailer-stf-invites'],
    queryFn: async () => (await api.get('/retailer/staff/invitations')).data.data,
    enabled: activeSection === 'stf_pending_invites',
  });

  const logsQuery = useQuery({
    queryKey: ['retailer-stf-logs', logSearch, logModule, logStaffId, logOutcome, logStart, logEnd, logPage],
    queryFn: async () =>
      (
        await api.get('/retailer/staff/activity-logs', {
          params: {
            search: logSearch,
            module: logModule,
            staffId: logStaffId,
            outcome: logOutcome,
            startDate: logStart || undefined,
            endDate: logEnd || undefined,
            page: logPage,
            limit: 20,
          },
        })
      ).data.data,
    enabled: activeSection === 'stf_activity_logs',
  });

  const sessionsQuery = useQuery({
    queryKey: ['retailer-stf-sessions'],
    queryFn: async () => (await api.get('/retailer/staff/sessions')).data.data,
    enabled: activeSection === 'stf_sessions',
  });

  const perfQuery = useQuery({
    queryKey: ['retailer-stf-perf', perfStart, perfEnd],
    queryFn: async () =>
      (
        await api.get('/retailer/staff/performance', {
          params: { startDate: perfStart || undefined, endDate: perfEnd || undefined },
        })
      ).data.data,
    enabled: activeSection === 'stf_performance',
  });

  const notifQuery = useQuery({
    queryKey: ['retailer-stf-notifs'],
    queryFn: async () => (await api.get('/retailer/staff/notifications')).data.data,
    enabled: activeSection === 'stf_notifications',
  });

  const settingsQuery = useQuery({
    queryKey: ['retailer-stf-settings'],
    queryFn: async () => (await api.get('/retailer/staff/settings')).data.data,
    enabled: activeSection === 'stf_settings',
  });

  useEffect(() => {
    if (settingsQuery.data?.settings) setSettingsDraft(settingsQuery.data.settings);
  }, [settingsQuery.data]);

  const rolesList = (rolesQuery.data?.roles || []) as Array<Record<string, unknown>>;
  const membersList = (membersQuery.data?.rows || []) as Array<Record<string, unknown>>;
  const permGroups = (catalogQuery.data?.groups || []) as Array<{
    code: string;
    labelEn: string;
    labelHi: string;
    permissions: Array<{ key: string; labelEn: string; labelHi: string }>;
  }>;

  useEffect(() => {
    if (!selectedRoleId && rolesList.length > 0) {
      setSelectedRoleId(String(rolesList[0]._id));
    }
  }, [rolesList, selectedRoleId]);

  useEffect(() => {
    if (!selectedMemberId && membersList.length > 0) {
      setSelectedMemberId(String(membersList[0]._id));
    }
  }, [membersList, selectedMemberId]);

  useEffect(() => {
    const m = membersList.find((x) => String(x._id) === selectedMemberId);
    if (m) {
      setMemberCustomDraft(Array.isArray(m.customPermissions) ? (m.customPermissions as string[]) : []);
      setMemberDeniedDraft(Array.isArray(m.deniedPermissions) ? (m.deniedPermissions as string[]) : []);
    }
  }, [selectedMemberId, membersQuery.data]);

  const refreshAll = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-stf-') });
  };

  const handleStatusAction = async (memberId: string, action: 'activate' | 'deactivate' | 'suspend' | 'reactivate' | 'remove') => {
    try {
      let reason = '';
      if (action === 'suspend') {
        const promptVal = window.prompt(tr('Enter suspension reason (optional):', 'निलंबन का कारण लिखें (वैकल्पिक):')) || '';
        reason = promptVal;
      } else if (action === 'remove') {
        if (!window.confirm(tr('Revoke staff access permanently for this store?', 'क्या आप इस स्टाफ की पहुंच हटाना चाहते हैं?'))) return;
      }
      await api.post(`/retailer/staff/members/${memberId}/status`, { action, reason });
      refreshAll();
      onNotifySuccess(tr(`Staff status updated (${action})`, `स्टाफ स्थिति अपडेट हो गई`));
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const handleExportLogs = async (format: 'csv' | 'xlsx' | 'pdf') => {
    try {
      const res = await api.post(
        '/retailer/staff/activity-logs/export',
        {
          format,
          filters: { search: logSearch, module: logModule, staffId: logStaffId, outcome: logOutcome, startDate: logStart, endDate: logEnd },
        },
        { responseType: 'blob' }
      );
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement('a');
      a.href = url;
      a.download = `staff_activity_logs.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
      onNotifySuccess(tr('Audit log exported', 'ऑडिट लॉग एक्सपोर्ट हो गया'));
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  const selectedMemberObj = membersList.find((x) => String(x._id) === selectedMemberId) || null;
  const selectedRoleObj = rolesList.find((x) => String(x._id) === selectedRoleId) || null;

  const renderMemberGroupMatrix = (groupCodes: string[], titleEn: string, titleHi: string) => {
    const groups = permGroups.filter((g) => groupCodes.includes(g.code));
    const roleDoc = selectedMemberObj ? rolesList.find((r) => r.roleCode === selectedMemberObj.roleCode) : null;
    const rolePerms = new Set<string>(Array.isArray(roleDoc?.permissions) ? (roleDoc!.permissions as string[]) : []);

    return (
      <Card className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-black text-slate-900">{tr(titleEn, titleHi)}</h3>
            <p className="text-xs text-slate-500">
              {tr('Granular backend-enforced permissions per staff member. Changes invalidate old JWT sessions immediately.', 'स्टाफ अनुसार सूक्ष्म बैकएंड अनुमतियां। बदलाव के बाद पुराना सेशन तुरंत रद्द होता है।')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              value={selectedMemberId}
              onChange={(e) => setSelectedMemberId(e.target.value)}
              className="border rounded-lg px-3 py-1.5 text-xs bg-white"
            >
              {membersList.map((m) => (
                <option key={String(m._id)} value={String(m._id)}>
                  {`${m.fullName} (${m.roleName})`}
                </option>
              ))}
            </select>
            {can('staff.permissions.manage') && selectedMemberObj && (
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.patch(`/retailer/staff/members/${selectedMemberId}`, {
                      customPermissions: memberCustomDraft,
                      deniedPermissions: memberDeniedDraft,
                    });
                    refreshAll();
                    onNotifySuccess(tr('Member permissions updated', 'अनुमतियां अपडेट की गईं'));
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                <ShieldCheck className="w-3.5 h-3.5 mr-1" />
                {tr('Save Permissions', 'अनुमतियां सहेजें')}
              </Button>
            )}
          </div>
        </div>

        {!selectedMemberObj ? (
          <p className="text-xs text-slate-500">{tr('Add or select a staff member to configure permissions.', 'अनुमतियों के लिए स्टाफ सदस्य चुनें।')}</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {groups.map((grp) => (
              <div key={grp.code} className="border rounded-xl p-3.5 space-y-2 bg-slate-50/60">
                <h4 className="text-xs font-bold text-slate-800">{isHindi ? grp.labelHi : grp.labelEn}</h4>
                <div className="space-y-1.5">
                  {grp.permissions.map((p) => {
                    const fromRole = rolePerms.has(p.key);
                    const isDenied = memberDeniedDraft.includes(p.key);
                    const isGranted = !isDenied && (fromRole || memberCustomDraft.includes(p.key));
                    return (
                      <label key={p.key} className="flex items-center justify-between gap-2 text-xs py-1 px-2 rounded bg-white border">
                        <div>
                          <span className="font-medium text-slate-800">{isHindi ? p.labelHi : p.labelEn}</span>
                          <span className="ml-1.5 text-[10px] text-slate-400 font-mono">({p.key})</span>
                        </div>
                        <input
                          type="checkbox"
                          disabled={!can('staff.permissions.manage')}
                          checked={isGranted}
                          onChange={(e) => {
                            const check = e.target.checked;
                            if (check) {
                              setMemberDeniedDraft((prev) => prev.filter((x) => x !== p.key));
                              if (!fromRole) setMemberCustomDraft((prev) => Array.from(new Set([...prev, p.key])));
                            } else {
                              setMemberCustomDraft((prev) => prev.filter((x) => x !== p.key));
                              if (fromRole) setMemberDeniedDraft((prev) => Array.from(new Set([...prev, p.key])));
                            }
                          }}
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>
    );
  };

  return (
    <div className="space-y-5">
      {/* Enterprise Hero Banner */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F2A6B] via-[#1D4ED8] to-[#0284C7] p-5 sm:p-6 text-white shadow-xl">
        <div className="pointer-events-none absolute -right-12 -top-12 h-48 w-48 rounded-full bg-white/10 blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 left-1/3 h-40 w-40 rounded-full bg-sky-300/15 blur-2xl" />

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-[11px] font-bold uppercase tracking-wider text-sky-100 backdrop-blur-xs">
                <ShieldCheck className="w-3.5 h-3.5" />
                {tr('MODULE 16 • ENTERPRISE RBAC', 'मॉड्यूल 16 • स्टाफ व RBAC प्रबंधन')}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-400/20 border border-emerald-300/30 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-100">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-300 animate-pulse" />
                {tr('Session & Audit Synchronized', 'सेशन व ऑडिट सिंक')}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-black tracking-tight text-white mt-2">
              {tr('Retailer Staff, Roles & Granular Access Control', 'रिटेलर स्टाफ, भूमिकाएं और सूक्ष्म अनुमति नियंत्रण')}
            </h2>
            <p className="text-xs sm:text-sm text-sky-100/85 mt-1">
              {tr(
                'Invite Store Team, Assign Custom Roles, Enforce Granular Permissions & Track Live Sessions',
                'स्टोर टीम जोड़ें, कस्टम भूमिकाएं तय करें, सूक्ष्म अनुमतियां लागू करें व लाइव सत्र देखें'
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {can('staff.create') && (
              <button
                type="button"
                onClick={() => onNavigateSection('stf_add')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-white hover:bg-sky-50 px-3.5 py-2 text-xs font-extrabold text-blue-900 shadow-sm transition-all cursor-pointer"
              >
                <UserPlus className="w-3.5 h-3.5" /> {tr('Add Staff', 'स्टाफ जोड़ें')}
              </button>
            )}
            <button
              type="button"
              onClick={refreshAll}
              className="inline-flex items-center gap-1.5 rounded-xl bg-white/15 hover:bg-white/25 px-3.5 py-2 text-xs font-bold text-white border border-white/25 backdrop-blur-xs transition-all cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {tr('Refresh', 'रीफ्रेश')}
            </button>
          </div>
        </div>
      </div>

      {/* 1. STAFF DASHBOARD */}
      {activeSection === 'stf_dashboard' && dashQuery.data && (
        <div className="space-y-5">
          {(() => {
            const k = dashQuery.data.kpis;
            const cards = [
              { label: tr('Total Staff', 'कुल स्टाफ'), val: k.totalStaff, go: 'stf_all' as StaffSubTab, bar: 'from-blue-600 to-sky-400', iconBg: 'bg-blue-50 text-blue-600', Icon: Users },
              { label: tr('Active Staff', 'सक्रिय स्टाफ'), val: k.activeStaff, go: 'stf_active' as StaffSubTab, bar: 'from-emerald-600 to-teal-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: UserCheck },
              { label: tr('Inactive Staff', 'निष्क्रिय स्टाफ'), val: k.inactiveStaff, go: 'stf_inactive' as StaffSubTab, bar: 'from-slate-500 to-slate-400', iconBg: 'bg-slate-100 text-slate-600', Icon: Users },
              { label: tr('Pending Invites', 'लंबित आमंत्रण'), val: k.pendingInvitations, go: 'stf_pending_invites' as StaffSubTab, bar: 'from-amber-500 to-yellow-400', iconBg: 'bg-amber-50 text-amber-600', Icon: Clock },
              { label: tr('Suspended Staff', 'निलंबित स्टाफ'), val: k.suspendedStaff, go: 'stf_suspended' as StaffSubTab, bar: 'from-rose-600 to-orange-400', iconBg: 'bg-rose-50 text-rose-600', Icon: UserX },
              { label: tr('Custom Roles', 'कस्टम भूमिकाएं'), val: k.customRolesCount, go: 'stf_roles' as StaffSubTab, bar: 'from-violet-600 to-indigo-400', iconBg: 'bg-violet-50 text-violet-600', Icon: ShieldCheck },
              { label: tr('Online Now', 'अभी ऑनलाइन'), val: k.onlineCount, go: 'stf_sessions' as StaffSubTab, bar: 'from-emerald-600 to-green-400', iconBg: 'bg-emerald-50 text-emerald-600', Icon: CheckCircle2 },
              { label: tr('Offline Staff', 'ऑफ़लाइन स्टाफ'), val: k.offlineCount, go: 'stf_sessions' as StaffSubTab, bar: 'from-slate-500 to-sky-400', iconBg: 'bg-slate-100 text-slate-600', Icon: Users },
              { label: tr('Finance Access', 'वित्त पहुंच वाले'), val: k.staffWithFinanceAccess, go: 'stf_finance_access' as StaffSubTab, bar: 'from-indigo-600 to-blue-400', iconBg: 'bg-indigo-50 text-indigo-600', Icon: Wallet },
              { label: tr('Order Access', 'ऑर्डर पहुंच वाले'), val: k.staffWithOrderAccess, go: 'stf_order_access' as StaffSubTab, bar: 'from-cyan-600 to-sky-400', iconBg: 'bg-cyan-50 text-cyan-600', Icon: ShoppingBag },
              { label: tr('Inventory Access', 'इन्वेंटरी पहुंच वाले'), val: k.staffWithInventoryAccess, go: 'stf_inventory_access' as StaffSubTab, bar: 'from-amber-600 to-orange-400', iconBg: 'bg-amber-50 text-amber-600', Icon: Package },
            ];
            return (
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-3">
                {cards.map((c) => {
                  const Icon = c.Icon;
                  return (
                    <button
                      key={c.label}
                      type="button"
                      onClick={() => onNavigateSection(c.go)}
                      className="group relative overflow-hidden text-left p-3.5 rounded-2xl bg-gradient-to-br from-white via-white to-sky-50/35 border border-sky-100/90 shadow-card hover:shadow-hover hover:-translate-y-0.5 hover:border-blue-300/80 transition-all duration-200 cursor-pointer"
                    >
                      <div className={`h-[3px] w-full bg-gradient-to-r ${c.bar} rounded-full mb-2.5 opacity-85 group-hover:opacity-100`} />
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wide leading-tight">{c.label}</span>
                        <span className={`shrink-0 inline-flex items-center justify-center w-6 h-6 rounded-lg ${c.iconBg}`}>
                          <Icon className="w-3.5 h-3.5" />
                        </span>
                      </div>
                      <div className="flex items-end justify-between mt-2">
                        <p className="text-2xl font-black text-slate-900 tabular-nums leading-none">{c.val}</p>
                        <ArrowUpRight className="w-3.5 h-3.5 text-slate-300 group-hover:text-blue-600 transition-colors" />
                      </div>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3 flex items-center gap-2">
                <BarChart3 className="w-3.5 h-3.5 text-blue-600" />
                {tr('Staff Status Distribution', 'स्टाफ स्थिति वितरण')}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie data={dashQuery.data.charts.statusDistribution} dataKey="count" nameKey="label" innerRadius={38} outerRadius={70} paddingAngle={2} label>
                      {(dashQuery.data.charts.statusDistribution || []).map((_: unknown, idx: number) => (
                        <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                      ))}
                    </Pie>
                    <Tooltip contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.95)', border: 'none', borderRadius: '10px', color: '#fff', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                  </PieChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3 flex items-center gap-2">
                <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
                {tr('Staff Role Distribution', 'भूमिका वितरण')}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashQuery.data.charts.roleDistribution || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="roleName" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.95)', border: 'none', borderRadius: '10px', color: '#fff', fontSize: '12px' }} />
                    <Bar dataKey="count" name={tr('Staff', 'स्टाफ')} fill="#2563eb" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3 flex items-center gap-2">
                <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                {tr('Staff Login Activity', 'लॉगिन गतिविधि')}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashQuery.data.charts.loginActivity || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.95)', border: 'none', borderRadius: '10px', color: '#fff', fontSize: '12px' }} />
                    <Legend wrapperStyle={{ fontSize: '11px' }} />
                    <Bar dataKey="success" name="Success" fill="#16a34a" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="failed" name="Failed/Blocked" fill="#dc2626" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3 flex items-center gap-2">
                <BarChart3 className="w-3.5 h-3.5 text-violet-600" />
                {tr('Activity Overview by Module', 'मॉड्यूल अनुसार गतिविधि')}
              </h4>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={dashQuery.data.charts.activityOverview || []}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="module" tick={{ fontSize: 10, fill: '#64748b' }} />
                    <YAxis tick={{ fontSize: 10, fill: '#64748b' }} />
                    <Tooltip contentStyle={{ backgroundColor: 'rgba(15, 23, 42, 0.95)', border: 'none', borderRadius: '10px', color: '#fff', fontSize: '12px' }} />
                    <Bar dataKey="count" name={tr('Events', 'गतिविधियां')} fill="#7c3aed" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3">{tr('Recent Staff Activities', 'हालिया स्टाफ गतिविधियां')}</h4>
              <div className="space-y-1.5 text-xs max-h-60 overflow-y-auto">
                {(dashQuery.data.recentActivities || []).length === 0 ? (
                  <p className="text-slate-400 text-center py-6">{tr('No recent staff activity logged yet', 'अभी कोई स्टाफ गतिविधि दर्ज नहीं')}</p>
                ) : (
                  (dashQuery.data.recentActivities || []).map((a: Record<string, unknown>) => (
                    <div key={String(a._id)} className="flex justify-between items-center py-2 px-2 rounded-lg hover:bg-slate-50 border-b border-slate-100 last:border-0">
                      <div>
                        <span className="font-bold text-slate-800">{String(a.actorName)}</span> — <span className="text-slate-600">{String(a.description || a.action)}</span>
                      </div>
                      <Badge tone="slate">{String(a.module)}</Badge>
                    </div>
                  ))
                )}
              </div>
            </Card>

            <Card className="p-4 sm:p-5">
              <h4 className="text-xs font-extrabold uppercase tracking-wide text-slate-700 mb-3">{tr('Recent Login Attempts', 'हालिया लॉगिन प्रयास')}</h4>
              <div className="space-y-1.5 text-xs max-h-60 overflow-y-auto">
                {(dashQuery.data.recentLoginAttempts || []).length === 0 ? (
                  <p className="text-slate-400 text-center py-6">{tr('No login attempts recorded yet', 'अभी कोई लॉगिन प्रयास दर्ज नहीं')}</p>
                ) : (
                  (dashQuery.data.recentLoginAttempts || []).map((l: Record<string, unknown>) => (
                    <div key={String(l._id)} className="flex justify-between items-center py-2 px-2 rounded-lg hover:bg-slate-50 border-b border-slate-100 last:border-0">
                      <div>
                        <span className="font-bold text-slate-800">{String(l.fullName)}</span> <span className="text-slate-500">({String(l.mobile)})</span>
                      </div>
                      <StatusPill status={String(l.loginStatus)} />
                    </div>
                  ))
                )}
              </div>
            </Card>
          </div>
        </div>
      )}

      {/* 2. ADD STAFF */}
      {activeSection === 'stf_add' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900">{tr('Register / Invite New Store Staff', 'नए स्टोर स्टाफ का पंजीकरण / आमंत्रण')}</h3>
          {inviteFeedback && (
            <div className={`p-3 rounded-lg border text-xs flex items-center gap-2 ${inviteFeedback.providerDelivered ? 'bg-emerald-50 border-emerald-200 text-emerald-900' : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{inviteFeedback.providerMessage}</span>
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
            <input value={addForm.fullName} onChange={(e) => setAddForm({ ...addForm, fullName: e.target.value })} placeholder={tr('Full Name *', 'पूरा नाम *')} className="border rounded-lg px-3 py-2" />
            <input value={addForm.mobile} onChange={(e) => setAddForm({ ...addForm, mobile: e.target.value })} placeholder={tr('Mobile (10 digits) *', 'मोबाइल (10 अंक) *')} className="border rounded-lg px-3 py-2" />
            <input value={addForm.email} onChange={(e) => setAddForm({ ...addForm, email: e.target.value })} placeholder={tr('Email Address', 'ईमेल पता')} className="border rounded-lg px-3 py-2" />
            <input value={addForm.staffCode} onChange={(e) => setAddForm({ ...addForm, staffCode: e.target.value.toUpperCase() })} placeholder={tr('Staff ID (optional auto-generated)', 'स्टाफ आईडी (वैकल्पिक)')} className="border rounded-lg px-3 py-2 font-mono" />
            <input value={addForm.designation} onChange={(e) => setAddForm({ ...addForm, designation: e.target.value })} placeholder={tr('Job Designation', 'पदनाम')} className="border rounded-lg px-3 py-2" />
            <input value={addForm.department} onChange={(e) => setAddForm({ ...addForm, department: e.target.value })} placeholder={tr('Department', 'विभाग')} className="border rounded-lg px-3 py-2" />
            <select value={addForm.roleCode} onChange={(e) => setAddForm({ ...addForm, roleCode: e.target.value })} className="border rounded-lg px-3 py-2">
              {rolesList.filter((r) => r.isActive !== false).map((r) => (
                <option key={String(r.roleCode)} value={String(r.roleCode)}>{String(r.name)}</option>
              ))}
            </select>
            <input type="date" value={addForm.joiningDate} onChange={(e) => setAddForm({ ...addForm, joiningDate: e.target.value })} className="border rounded-lg px-3 py-2" />
            <select value={addForm.employmentStatus} onChange={(e) => setAddForm({ ...addForm, employmentStatus: e.target.value })} className="border rounded-lg px-3 py-2">
              <option value="full_time">Full Time</option>
              <option value="part_time">Part Time</option>
              <option value="contract">Contract</option>
              <option value="probation">Probation</option>
            </select>
            <input value={addForm.address} onChange={(e) => setAddForm({ ...addForm, address: e.target.value })} placeholder={tr('Residential Address', 'पता')} className="border rounded-lg px-3 py-2" />
            <select value={addForm.activationMode} onChange={(e) => setAddForm({ ...addForm, activationMode: e.target.value as 'invitation' })} className="border rounded-lg px-3 py-2">
              <option value="invitation">{tr('Send Expiring Activation Invitation', 'आमंत्रण लिंक भेजें')}</option>
              <option value="direct_password">{tr('Create Direct Password Account', 'सीधा पासवर्ड खाता बनाएं')}</option>
            </select>
            {addForm.activationMode === 'invitation' ? (
              <select value={addForm.deliveryChannel} onChange={(e) => setAddForm({ ...addForm, deliveryChannel: e.target.value as 'sms' })} className="border rounded-lg px-3 py-2">
                <option value="sms">SMS Provider</option>
                <option value="email">Email (SMTP)</option>
                <option value="in_app">In-App Link Only</option>
              </select>
            ) : (
              <>
                <input type="password" value={addForm.password} onChange={(e) => setAddForm({ ...addForm, password: e.target.value })} placeholder={tr('Initial Password (min 6 chars) *', 'प्रारंभिक पासवर्ड *')} className="border rounded-lg px-3 py-2" />
                <select value={addForm.status} onChange={(e) => setAddForm({ ...addForm, status: e.target.value as 'active' | 'inactive' })} className="border rounded-lg px-3 py-2">
                  <option value="active">{tr('Account Status: Active', 'स्थिति: सक्रिय')}</option>
                  <option value="inactive">{tr('Account Status: Inactive', 'स्थिति: निष्क्रिय')}</option>
                </select>
              </>
            )}
            <div className="md:col-span-3 flex flex-wrap items-center gap-3 pt-1">
              <ImageUploadInput
                folder="kiranasetu/staff"
                value={addForm.avatarUrl}
                onUploaded={(url) => setAddForm((prev) => ({ ...prev, avatarUrl: url }))}
                label={tr('Upload Profile Photo', 'प्रोफ़ाइल फ़ोटो अपलोड करें')}
              />
              {addForm.avatarUrl && (
                <img src={addForm.avatarUrl} alt="Staff" className="w-9 h-9 rounded-full object-cover border border-slate-200" />
              )}
            </div>
          </div>
          {can('staff.create') && (
            <Button
              size="sm"
              onClick={async () => {
                try {
                  setInviteFeedback(null);
                  const payload = { ...addForm, ...(addForm.staffCode.trim() ? { staffCode: addForm.staffCode.trim() } : { staffCode: undefined }) };
                  const res = await api.post('/retailer/staff/members', payload);
                  const data = res.data.data;
                  refreshAll();
                  if (addForm.activationMode === 'invitation') {
                    setInviteFeedback({
                      providerDelivered: data.providerDelivered,
                      providerMessage: data.providerMessage,
                    });
                    if (data.providerDelivered) {
                      onNotifySuccess(tr('Invitation dispatched via provider', 'आमंत्रण सफलतापूर्वक भेजा गया'));
                    } else {
                      onNotifyError(data.providerMessage || tr('Provider not configured', 'प्रदाता कॉन्फ़िगर नहीं है'));
                    }
                  } else {
                    onNotifySuccess(tr('Staff member created successfully', 'स्टाफ सदस्य बनाया गया'));
                  }
                } catch (err) {
                  onNotifyError(getApiError(err));
                }
              }}
            >
              <UserPlus className="w-3.5 h-3.5 mr-1" /> {addForm.activationMode === 'invitation' ? tr('Send Invitation', 'आमंत्रण भेजें') : tr('Register Staff', 'स्टाफ पंजीकृत करें')}
            </Button>
          )}
        </Card>
      )}

      {/* 3, 4, 5, 17. STAFF DIRECTORY VIEWS */}
      {['stf_all', 'stf_active', 'stf_inactive', 'stf_suspended'].includes(activeSection) && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 absolute left-3 top-2.5 text-slate-400" />
              <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={tr('Search name, ID, email, mobile...', 'नाम, स्टाफ आईडी, ईमेल, मोबाइल...')} className="w-full pl-8 pr-3 py-1.5 border rounded-lg text-xs" />
            </div>
            <select value={roleFilter} onChange={(e) => { setRoleFilter(e.target.value); setPage(1); }} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="all">{tr('All Roles', 'सभी भूमिकाएं')}</option>
              {rolesList.map((r) => <option key={String(r.roleCode)} value={String(r.roleCode)}>{String(r.name)}</option>)}
            </select>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as 'createdAt')} className="border rounded-lg px-2.5 py-1.5 text-xs">
              <option value="createdAt">{tr('Sort: Recently Added', 'नवीनतम')}</option>
              <option value="fullName">{tr('Sort: Name', 'नाम अनुसार')}</option>
              <option value="joiningDate">{tr('Sort: Joining Date', 'जॉइनिंग तिथि')}</option>
              <option value="lastLoginAt">{tr('Sort: Last Login', 'अंतिम लॉगिन')}</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">{tr('Staff ID / Name', 'स्टाफ आईडी / नाम')}</th>
                  <th className="py-2 pr-3">{tr('Contact', 'संपर्क')}</th>
                  <th className="py-2 pr-3">{tr('Role & Dept', 'भूमिका व विभाग')}</th>
                  <th className="py-2 pr-3">{tr('Permissions', 'अनुमतियां')}</th>
                  <th className="py-2 pr-3">{tr('Status', 'स्थिति')}</th>
                  <th className="py-2 text-right">{tr('Actions', 'कार्रवाई')}</th>
                </tr>
              </thead>
              <tbody>
                {membersList.map((m) => (
                  <tr key={String(m._id)} className="border-b">
                    <td className="py-2.5 pr-3">
                      <div className="font-bold text-slate-900">{String(m.fullName)}</div>
                      <div className="text-[11px] font-mono text-slate-500">{String(m.staffCode)} {m.isOnline ? '• 🟢 Online' : ''}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{String(m.mobile)}</div>
                      <div className="text-[11px] text-slate-500">{String(m.email || '—')}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="font-semibold">{String(m.roleName)}</div>
                      <div className="text-[11px] text-slate-500">{String(m.department || 'Store')}</div>
                    </td>
                    <td className="py-2.5 pr-3"><Badge tone="blue">{`${m.permissionsCount || 0} perms`}</Badge></td>
                    <td className="py-2.5 pr-3"><StatusPill status={String(m.status)} /></td>
                    <td className="py-2.5 text-right flex flex-wrap justify-end gap-1.5">
                      <Button size="sm" variant="outline" onClick={() => setProfileMember(m)}><Eye className="w-3 h-3" /></Button>
                      {can('staff.edit') && (
                        <Button size="sm" variant="outline" onClick={() => setEditMemberDraft({ ...m })}>
                          <Settings className="w-3 h-3" />
                        </Button>
                      )}
                      {can('staff.permissions.manage') && (
                        <Button size="sm" variant="outline" onClick={() => { setSelectedMemberId(String(m._id)); onNavigateSection('stf_permissions'); }}>
                          <ShieldCheck className="w-3 h-3" />
                        </Button>
                      )}
                      {can('staff.sessions.manage') && Boolean(m.userId) && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await api.post(`/retailer/staff/members/${m._id}/revoke-sessions`);
                            refreshAll();
                            onNotifySuccess(tr('Sessions revoked', 'सेशन रद्द किए गए'));
                          }}
                        >
                          <KeyRound className="w-3 h-3" />
                        </Button>
                      )}
                      {can('staff.suspend') && (
                        <>
                          {m.status === 'active' ? (
                            <Button size="sm" variant="outline" onClick={() => handleStatusAction(String(m._id), 'suspend')}><Lock className="w-3 h-3 text-amber-600" /></Button>
                          ) : (
                            <Button size="sm" variant="outline" onClick={() => handleStatusAction(String(m._id), 'reactivate')}><UserCheck className="w-3 h-3 text-emerald-600" /></Button>
                          )}
                          <Button size="sm" variant="outline" onClick={() => handleStatusAction(String(m._id), 'remove')}><UserX className="w-3 h-3 text-rose-600" /></Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {editMemberDraft && (
            <div className="p-4 rounded-xl bg-blue-50/70 border border-blue-200 space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h4 className="font-black text-slate-900">{tr('Edit Staff Member:', 'स्टाफ संपादित करें:')} {String(editMemberDraft.fullName)}</h4>
                <button type="button" onClick={() => setEditMemberDraft(null)} className="text-slate-500 font-bold">✕</button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
                <input value={String(editMemberDraft.fullName || '')} onChange={(e) => setEditMemberDraft((p) => (p ? { ...p, fullName: e.target.value } : p))} placeholder={tr('Full Name', 'पूरा नाम')} className="border rounded-lg px-3 py-1.5 bg-white" />
                <input value={String(editMemberDraft.designation || '')} onChange={(e) => setEditMemberDraft((p) => (p ? { ...p, designation: e.target.value } : p))} placeholder={tr('Designation', 'पदनाम')} className="border rounded-lg px-3 py-1.5 bg-white" />
                <select value={String(editMemberDraft.roleCode || '')} onChange={(e) => setEditMemberDraft((p) => (p ? { ...p, roleCode: e.target.value } : p))} className="border rounded-lg px-3 py-1.5 bg-white">
                  {rolesList.filter((r) => r.isActive !== false && r.roleCode !== 'shop_owner').map((r) => (
                    <option key={String(r.roleCode)} value={String(r.roleCode)}>{String(r.name)}</option>
                  ))}
                </select>
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.patch(`/retailer/staff/members/${editMemberDraft._id}`, {
                      fullName: String(editMemberDraft.fullName || ''),
                      designation: String(editMemberDraft.designation || ''),
                      roleCode: String(editMemberDraft.roleCode || ''),
                    });
                    setEditMemberDraft(null);
                    refreshAll();
                    onNotifySuccess(tr('Staff details & role updated', 'स्टाफ विवरण अपडेट किया गया'));
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {tr('Save Changes', 'परिवर्तन सहेजें')}
              </Button>
            </div>
          )}

          {profileMember && (
            <div className="p-4 rounded-xl bg-slate-50 border space-y-2 text-xs">
              <div className="flex justify-between items-center">
                <h4 className="font-black text-slate-900">{String(profileMember.fullName)} — {String(profileMember.staffCode)}</h4>
                <button type="button" onClick={() => setProfileMember(null)} className="text-slate-500 font-bold">✕</button>
              </div>
              <p>{tr('Designation:', 'पद:')} {String(profileMember.designation || '—')} • {tr('Department:', 'विभाग:')} {String(profileMember.department || '—')}</p>
              <p>{tr('Last Login:', 'अंतिम लॉगिन:')} {profileMember.lastLoginAt ? formatDateIST(String(profileMember.lastLoginAt)) : 'Never'}</p>
              <div className="flex flex-wrap gap-1">
                {((profileMember.effectivePermissions as string[]) || []).map((p) => (
                  <Badge key={p} tone="slate">{p}</Badge>
                ))}
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 6. PENDING INVITATIONS */}
      {activeSection === 'stf_pending_invites' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-black">{tr('Staff Invitations & Provider Status', 'स्टाफ आमंत्रण और प्रदाता स्थिति')}</h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Ref</th><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Channel / Provider</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Actions</th></tr></thead>
              <tbody>
                {(invitesQuery.data?.invitations || []).map((inv: Record<string, unknown>) => (
                  <tr key={String(inv._id)} className="border-b">
                    <td className="py-2 pr-3 font-mono">{String(inv.inviteRef)}</td>
                    <td className="py-2 pr-3 font-semibold">{String(inv.fullName)} ({String(inv.mobile)})</td>
                    <td className="py-2 pr-3">{`${inv.deliveryChannel} • ${inv.providerStatus}`}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(inv.status)} /></td>
                    <td className="py-2 text-right flex justify-end gap-2">
                      {can('staff.create') && inv.status === 'pending' && (
                        <>
                          <Button size="sm" variant="outline" onClick={async () => { await api.post(`/retailer/staff/invitations/${inv._id}/resend`); refreshAll(); onNotifySuccess('Resent'); }}>Resend</Button>
                          <Button size="sm" variant="outline" onClick={async () => { await api.post(`/retailer/staff/invitations/${inv._id}/revoke`); refreshAll(); onNotifySuccess('Revoked'); }}>Revoke</Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 7 & 8. STAFF ROLES & CREATE CUSTOM ROLE */}
      {(activeSection === 'stf_roles' || activeSection === 'stf_create_role') && (
        <div className="space-y-4">
          {can('staff.roles.manage') && (
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-black">{tr('Create Custom Staff Role', 'नई कस्टम भूमिका बनाएं')}</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                <input value={roleForm.name} onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })} placeholder={tr('Role Name *', 'भूमिका नाम *')} className="border rounded-lg px-3 py-2" />
                <input value={roleForm.nameHi} onChange={(e) => setRoleForm({ ...roleForm, nameHi: e.target.value })} placeholder={tr('Hindi Name', 'हिंदी नाम')} className="border rounded-lg px-3 py-2" />
                <input value={roleForm.description} onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })} placeholder={tr('Description', 'विवरण')} className="border rounded-lg px-3 py-2" />
              </div>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/retailer/staff/roles', roleForm);
                    setRoleForm({ name: '', nameHi: '', description: '', permissions: ['dashboard.view'] });
                    refreshAll();
                    onNotifySuccess(tr('Custom role created', 'कस्टम भूमिका बनाई गई'));
                  } catch (err) { onNotifyError(getApiError(err)); }
                }}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> {tr('Create Role', 'भूमिका बनाएं')}
              </Button>
            </Card>
          )}

          <Card className="p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black">{tr('Store Roles Directory', 'स्टोर भूमिका सूची')}</h3>
              <select value={reassignRoleCode} onChange={(e) => setReassignRoleCode(e.target.value)} className="border rounded-lg px-2.5 py-1.5 text-xs">
                <option value="">{tr('Optional: Reassign Role on Retire/Delete', 'हटाने पर स्टाफ हस्तांतरण भूमिका')}</option>
                {rolesList.map((r) => <option key={String(r.roleCode)} value={String(r.roleCode)}>{String(r.name)}</option>)}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Role Name</th><th className="py-2 pr-3">Type</th><th className="py-2 pr-3">Assigned Staff</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Actions</th></tr></thead>
                <tbody>
                  {rolesList.map((r) => (
                    <tr key={String(r._id)} className="border-b">
                      <td className="py-2 pr-3 font-bold">{String(r.name)}</td>
                      <td className="py-2 pr-3"><Badge tone={r.isProtectedSystemRole ? 'red' : r.isSystemPreset ? 'slate' : 'blue'}>{r.isProtectedSystemRole ? 'Protected' : r.isSystemPreset ? 'Preset' : 'Custom'}</Badge></td>
                      <td className="py-2 pr-3">{String(r.assignedCount || 0)}</td>
                      <td className="py-2 pr-3"><StatusPill status={r.isActive === false ? 'inactive' : 'active'} /></td>
                      <td className="py-2 text-right flex justify-end gap-1.5">
                        {can('staff.roles.manage') && (
                          <Button size="sm" variant="outline" onClick={async () => { await api.post(`/retailer/staff/roles/${r._id}/duplicate`, {}); refreshAll(); onNotifySuccess('Duplicated'); }}>
                            <Copy className="w-3 h-3" />
                          </Button>
                        )}
                        {can('staff.roles.manage') && !r.isSystemPreset && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              try {
                                await api.delete(`/retailer/staff/roles/${r._id}`, { params: reassignRoleCode ? { reassignToRoleCode: reassignRoleCode } : {} });
                                refreshAll();
                                onNotifySuccess('Role deleted');
                              } catch (err) { onNotifyError(getApiError(err)); }
                            }}
                          >
                            <Trash2 className="w-3 h-3 text-rose-600" />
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

      {/* 9. ROLE PERMISSIONS */}
      {activeSection === 'stf_role_permissions' && selectedRoleObj && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h3 className="text-sm font-black">{tr('Role Permission Matrix', 'भूमिका अनुमति मैट्रिक्स')}</h3>
            <select value={selectedRoleId} onChange={(e) => setSelectedRoleId(e.target.value)} className="border rounded-lg px-3 py-1.5 text-xs">
              {rolesList.map((r) => <option key={String(r._id)} value={String(r._id)}>{String(r.name)}</option>)}
            </select>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {permGroups.map((grp) => (
              <div key={grp.code} className="border rounded-xl p-3 bg-slate-50 space-y-1.5">
                <h4 className="text-xs font-bold">{isHindi ? grp.labelHi : grp.labelEn}</h4>
                {grp.permissions.map((p) => {
                  const has = Array.isArray(selectedRoleObj.permissions) && (selectedRoleObj.permissions as string[]).includes(p.key);
                  return (
                    <label key={p.key} className="flex items-center justify-between text-xs py-1 px-2 bg-white border rounded">
                      <span>{isHindi ? p.labelHi : p.labelEn}</span>
                      <input
                        type="checkbox"
                        disabled={!can('staff.permissions.manage') || Boolean(selectedRoleObj.isProtectedSystemRole)}
                        checked={has}
                        onChange={async (e) => {
                          const cur = new Set<string>((selectedRoleObj.permissions as string[]) || []);
                          if (e.target.checked) cur.add(p.key);
                          else cur.delete(p.key);
                          try {
                            await api.patch(`/retailer/staff/roles/${selectedRoleId}`, { permissions: Array.from(cur) });
                            refreshAll();
                            onNotifySuccess(tr('Role permission updated', 'भूमिका अनुमति अपडेट'));
                          } catch (err) { onNotifyError(getApiError(err)); }
                        }}
                      />
                    </label>
                  );
                })}
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 10. GRANULAR MEMBER PERMISSIONS + DEDICATED ORDER / INVENTORY / FINANCE SCREENS */}
      {activeSection === 'stf_permissions' &&
        renderMemberGroupMatrix(permGroups.map((g) => g.code), 'Granular Member Permissions (All Modules)', 'सभी मॉड्यूल की सूक्ष्म अनुमतियां')}

      {activeSection === 'stf_order_access' &&
        renderMemberGroupMatrix(['orders', 'delivery'], 'Order Management Access Configuration', 'ऑर्डर प्रबंधन पहुंच नियंत्रण')}

      {activeSection === 'stf_inventory_access' &&
        renderMemberGroupMatrix(['inventory', 'catalogue'], 'Inventory Access Configuration', 'इन्वेंटरी पहुंच नियंत्रण')}

      {activeSection === 'stf_finance_access' &&
        renderMemberGroupMatrix(['finance', 'khata', 'reports'], 'Finance & Settlement Access Configuration (Restricted)', 'वित्त एवं सेटलमेंट पहुंच (प्रतिबंधित)')}

      {/* 14. STAFF ACTIVITY LOGS (IMMUTABLE) */}
      {activeSection === 'stf_activity_logs' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="amber">{tr('Immutable Append-Only Audit Trail — Staff cannot edit or delete', 'अपरिवर्तनीय ऑडिट लॉग — संपादन/हटाना प्रतिबंधित')}</Badge>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => handleExportLogs('csv')}><Download className="w-3 h-3 mr-1" /> CSV</Button>
              <Button size="sm" variant="outline" onClick={() => handleExportLogs('xlsx')}>Excel</Button>
              <Button size="sm" variant="outline" onClick={() => handleExportLogs('pdf')}>PDF</Button>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <input value={logSearch} onChange={(e) => { setLogSearch(e.target.value); setLogPage(1); }} placeholder={tr('Search logs...', 'लॉग खोजें...')} className="border rounded-lg px-3 py-1.5 flex-1 min-w-[180px]" />
            <select value={logModule} onChange={(e) => { setLogModule(e.target.value); setLogPage(1); }} className="border rounded-lg px-2 py-1.5">
              <option value="all">{tr('All Modules', 'सभी मॉड्यूल')}</option>
              <option value="staff">Staff</option>
              <option value="auth">Auth/Login</option>
              <option value="orders">Orders</option>
              <option value="inventory">Inventory</option>
              <option value="finance">Finance</option>
            </select>
            <select value={logOutcome} onChange={(e) => { setLogOutcome(e.target.value as 'all'); setLogPage(1); }} className="border rounded-lg px-2 py-1.5">
              <option value="all">{tr('All Outcomes', 'सभी परिणाम')}</option>
              <option value="success">Success</option>
              <option value="failure">Failure</option>
            </select>
            <input type="date" value={logStart} onChange={(e) => setLogStart(e.target.value)} className="border rounded-lg px-2 py-1.5" />
            <input type="date" value={logEnd} onChange={(e) => setLogEnd(e.target.value)} className="border rounded-lg px-2 py-1.5" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Actor</th><th className="py-2 pr-3">Module / Action</th><th className="py-2 pr-3">Description</th><th className="py-2 pr-3">Outcome</th><th className="py-2 text-right">Time</th></tr></thead>
              <tbody>
                {(logsQuery.data?.rows || []).map((l: Record<string, unknown>) => (
                  <tr key={String(l._id)} onClick={() => setSelectedLog(l)} className="border-b hover:bg-slate-50 cursor-pointer">
                    <td className="py-2 pr-3 font-semibold">{String(l.actorName)} ({String(l.roleCode)})</td>
                    <td className="py-2 pr-3"><Badge tone="slate">{String(l.module)}</Badge> <span className="font-mono text-[11px]">{String(l.action)}</span></td>
                    <td className="py-2 pr-3">{String(l.description || '—')}</td>
                    <td className="py-2 pr-3"><StatusPill status={String(l.outcome || 'success')} /></td>
                    <td className="py-2 text-right text-slate-500">{l.createdAt ? formatDateIST(String(l.createdAt)) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {selectedLog && (
            <div className="p-3 bg-slate-50 rounded-lg border text-xs">
              <div className="flex justify-between font-bold"><span>{String(selectedLog.action)}</span><button type="button" onClick={() => setSelectedLog(null)}>✕</button></div>
              <pre className="mt-1 text-[11px] overflow-x-auto">{JSON.stringify(selectedLog.details || {}, null, 2)}</pre>
            </div>
          )}
        </Card>
      )}

      {/* 15. LOGIN & SESSION HISTORY */}
      {activeSection === 'stf_sessions' && sessionsQuery.data && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-black">{tr('Active Staff Sessions', 'सक्रिय स्टाफ सेशन')}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Device</th><th className="py-2 pr-3">IP</th><th className="py-2 pr-3">Expires</th><th className="py-2 text-right">Revoke</th></tr></thead>
                <tbody>
                  {(sessionsQuery.data.activeSessions || []).map((s: Record<string, unknown>) => (
                    <tr key={String(s._id)} className="border-b">
                      <td className="py-2 pr-3 font-semibold">{String(s.staffName)} ({String(s.roleName)})</td>
                      <td className="py-2 pr-3">{String(s.deviceLabel || s.userAgent || 'Browser')}</td>
                      <td className="py-2 pr-3 font-mono">{String(s.ipAddress || '—')}</td>
                      <td className="py-2 pr-3">{s.expiresAt ? formatDateIST(String(s.expiresAt)) : '—'}</td>
                      <td className="py-2 text-right">
                        {can('staff.sessions.manage') && (
                          <Button size="sm" variant="outline" onClick={async () => { await api.post(`/retailer/staff/sessions/${s._id}/revoke`); refreshAll(); onNotifySuccess('Session revoked'); }}>
                            Revoke
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-black">{tr('Login History', 'लॉगिन इतिहास')}</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Device / Browser</th><th className="py-2 pr-3">Status</th><th className="py-2 text-right">Timestamp</th></tr></thead>
                <tbody>
                  {(sessionsQuery.data.loginHistory || []).map((lh: Record<string, unknown>) => (
                    <tr key={String(lh._id)} className="border-b">
                      <td className="py-2 pr-3 font-semibold">{String(lh.staffName || lh.fullName)}</td>
                      <td className="py-2 pr-3">{`${lh.device || 'Web'} • ${lh.browser || 'Client'}`}</td>
                      <td className="py-2 pr-3"><StatusPill status={String(lh.loginStatus)} /></td>
                      <td className="py-2 text-right">{lh.createdAt ? formatDateIST(String(lh.createdAt)) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 16. STAFF PERFORMANCE */}
      {activeSection === 'stf_performance' && perfQuery.data && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge tone="blue">{perfQuery.data.disclaimer}</Badge>
            <div className="flex gap-2 text-xs">
              <input type="date" value={perfStart} onChange={(e) => setPerfStart(e.target.value)} className="border rounded-lg px-2 py-1" />
              <input type="date" value={perfEnd} onChange={(e) => setPerfEnd(e.target.value)} className="border rounded-lg px-2 py-1" />
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="border-b text-left text-slate-500"><th className="py-2 pr-3">Staff</th><th className="py-2 pr-3">Orders Accepted / Rejected</th><th className="py-2 pr-3">Inventory Updates</th><th className="py-2 pr-3">Delivery / Reports</th><th className="py-2 text-right">Total Logged Actions</th></tr></thead>
              <tbody>
                {(perfQuery.data.members || []).map((p: Record<string, unknown>) => (
                  <tr key={String(p.memberId)} className="border-b">
                    <td className="py-2 pr-3 font-semibold">{String(p.fullName)} ({String(p.roleName)})</td>
                    <td className="py-2 pr-3">{`${p.ordersAccepted} / ${p.ordersRejected}`}</td>
                    <td className="py-2 pr-3">{String(p.inventoryUpdates)}</td>
                    <td className="py-2 pr-3">{`${p.deliveryAssignments} / ${p.reportsGenerated}`}</td>
                    <td className="py-2 text-right font-bold">{String(p.totalActions)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 18. STAFF NOTIFICATIONS */}
      {activeSection === 'stf_notifications' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-black">{tr('Staff & Security Notifications', 'स्टाफ और सुरक्षा सूचनाएं')}</h3>
          <div className="space-y-2 text-xs">
            {(notifQuery.data?.notifications || []).map((n: Record<string, unknown>) => (
              <div key={String(n._id)} className="p-3 rounded-lg bg-slate-50 border flex justify-between items-start gap-2">
                <div>
                  <p className="font-bold text-slate-900">{String(n.title)}</p>
                  <p className="text-slate-600">{String(n.message)}</p>
                </div>
                <span className="text-[11px] text-slate-400">{n.createdAt ? formatDateIST(String(n.createdAt)) : ''}</span>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 19. STAFF SETTINGS */}
      {activeSection === 'stf_settings' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black flex items-center gap-2"><Settings className="w-4 h-4" /> {tr('Staff Security & Invitation Policy', 'स्टाफ सुरक्षा और आमंत्रण नीति')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
            <label className="space-y-1">
              <span className="font-semibold">{tr('Invitation Token Expiry (Hours)', 'आमंत्रण समाप्ति समय (घंटे)')}</span>
              <input type="number" min={1} max={720} value={Number(settingsDraft.defaultInvitationExpiryHours || 72)} onChange={(e) => setSettingsDraft((s) => ({ ...s, defaultInvitationExpiryHours: Number(e.target.value) }))} className="w-full border rounded-lg px-3 py-2" />
            </label>
            <label className="space-y-1">
              <span className="font-semibold">{tr('Max Active Sessions per Staff', 'प्रति स्टाफ अधिकतम सक्रिय सेशन')}</span>
              <input type="number" min={1} max={20} value={Number(settingsDraft.maxActiveSessionsPerStaff || 3)} onChange={(e) => setSettingsDraft((s) => ({ ...s, maxActiveSessionsPerStaff: Number(e.target.value) }))} className="w-full border rounded-lg px-3 py-2" />
            </label>
          </div>
          <div className="flex flex-wrap gap-6 text-xs">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={Boolean(settingsDraft.autoRevokeSessionsOnSuspend ?? true)} onChange={(e) => setSettingsDraft((s) => ({ ...s, autoRevokeSessionsOnSuspend: e.target.checked }))} />
              {tr('Auto-revoke active sessions upon suspension', 'निलंबन पर सक्रिय सेशन स्वतः रद्द करें')}
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={Boolean(settingsDraft.notifyStaffOnRoleChange ?? true)} onChange={(e) => setSettingsDraft((s) => ({ ...s, notifyStaffOnRoleChange: e.target.checked }))} />
              {tr('Notify staff on role or permission changes', 'भूमिका बदलने पर स्टाफ को सूचित करें')}
            </label>
          </div>
          {can('staff.manage') && (
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.put('/retailer/staff/settings', {
                    defaultInvitationExpiryHours: Number(settingsDraft.defaultInvitationExpiryHours || 72),
                    maxActiveSessionsPerStaff: Number(settingsDraft.maxActiveSessionsPerStaff || 3),
                    autoRevokeSessionsOnSuspend: Boolean(settingsDraft.autoRevokeSessionsOnSuspend),
                    notifyStaffOnRoleChange: Boolean(settingsDraft.notifyStaffOnRoleChange),
                  });
                  refreshAll();
                  onNotifySuccess(tr('Staff settings saved', 'स्टाफ सेटिंग्स सहेजी गईं'));
                } catch (err) { onNotifyError(getApiError(err)); }
              }}
            >
              <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {tr('Save Staff Settings', 'सेटिंग्स सहेजें')}
            </Button>
          )}
        </Card>
      )}
    </div>
  );
}
