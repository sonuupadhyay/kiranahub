import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Copy,
  Edit3,
  History,
  KeyRound,
  Layers,
  Lock,
  Plus,
  RefreshCcw,
  RotateCcw,
  Save,
  Search,
  Settings,
  Shield,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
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
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { PermissionGuard } from '../../components/PermissionGuard';
import { usePermissions } from '../../utils/rbac';
import { formatDateIST } from '../../utils/format';

export const RBAC_SIDEBAR_TABS = new Set([
  'rbac-dashboard',
  'rbac-staff',
  'rbac-add-staff',
  'rbac-roles',
  'rbac-create-role',
  'rbac-matrix',
  'rbac-activity',
  'rbac-login-history',
  'rbac-access-requests',
  'rbac-security-settings',
  'rbac-role-history',
  'rbac-audit-logs',
]);

const CHART_COLORS = ['#2563eb', '#10b981', '#f59e0b', '#ef4444', '#8b5cf6', '#06b6d4', '#64748b'];

export function AdminRbacManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab: (nextTab: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const { can, isSuperAdmin, user: currentUser, refreshPermissions } = usePermissions();

  // Filters & Pagination
  const [staffSearch, setStaffSearch] = useState('');
  const [staffRoleFilter, setStaffRoleFilter] = useState('all');
  const [staffDeptFilter, setStaffDeptFilter] = useState('all');
  const [staffStatusFilter, setStaffStatusFilter] = useState('all');
  const [staffPage, setStaffPage] = useState(1);

  const [actModule, setActModule] = useState('all');
  const [actPage, setActPage] = useState(1);
  const [loginStatusFilter, setLoginStatusFilter] = useState('all');
  const [loginSearch, setLoginSearch] = useState('');
  const [loginPage, setLoginPage] = useState(1);

  // Add Staff form
  const [addForm, setAddForm] = useState({
    fullName: '',
    email: '',
    mobile: '',
    department: 'Operations',
    designation: 'Operations Executive',
    staffRoleCode: 'operations_manager',
    accountStatus: 'active' as 'active' | 'inactive' | 'pending_activation',
    employeeId: '',
    address: '',
    notes: '',
    password: '',
  });
  const [addingStaff, setAddingStaff] = useState(false);

  // Edit Staff & Overrides modal state
  const [editingStaff, setEditingStaff] = useState<any>(null);
  const [editStaffForm, setEditStaffForm] = useState<any>(null);
  const [overrideStaff, setOverrideStaff] = useState<any>(null);
  const [grantList, setGrantList] = useState<string[]>([]);
  const [denyList, setDenyList] = useState<string[]>([]);
  const [overrideReason, setOverrideReason] = useState('');

  // Status confirmation modal
  const [statusModalStaff, setStatusModalStaff] = useState<any>(null);
  const [statusTarget, setStatusTarget] = useState<'active' | 'deactivated'>('deactivated');
  const [statusReason, setStatusReason] = useState('');

  // Create/Edit Role & Matrix state
  const [newRoleForm, setNewRoleForm] = useState({
    name: '',
    code: '',
    description: '',
    department: 'Operations',
    isActive: true,
    permissions: [] as string[],
  });
  const [selectedMatrixRole, setSelectedMatrixRole] = useState('operations_manager');
  const [compareRoleCode, setCompareRoleCode] = useState('');
  const [matrixDraftPerms, setMatrixDraftPerms] = useState<string[] | null>(null);
  const [matrixReason, setMatrixReason] = useState('');
  const [matrixConfirmOpen, setMatrixConfirmOpen] = useState(false);

  // Access Request state
  const [reqForm, setReqForm] = useState({ moduleKey: 'finance', requestedPermission: 'finance.view', reason: '' });
  const [rejectModalReq, setRejectModalReq] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('');

  // Security Settings state
  const [secDraft, setSecDraft] = useState<any>(null);
  const [savingSec, setSavingSec] = useState(false);

  const catalogQ = useQuery({
    queryKey: ['admin-rbac', 'catalog'],
    queryFn: async () => (await api.get('/admin/rbac-management/permissions/catalog')).data.data,
    staleTime: 60000,
  });

  const dashboardQ = useQuery({
    queryKey: ['admin-rbac', 'dashboard'],
    enabled: tab === 'rbac-dashboard',
    queryFn: async () => (await api.get('/admin/rbac-management/dashboard')).data.data,
  });

  const rolesQ = useQuery({
    queryKey: ['admin-rbac', 'roles'],
    enabled: ['rbac-staff', 'rbac-add-staff', 'rbac-roles', 'rbac-create-role', 'rbac-matrix', 'rbac-role-history'].includes(tab),
    queryFn: async () => (await api.get('/admin/rbac-management/roles')).data.data,
  });

  const staffQ = useQuery({
    queryKey: ['admin-rbac', 'staff', staffSearch, staffRoleFilter, staffDeptFilter, staffStatusFilter, staffPage],
    enabled: tab === 'rbac-staff',
    queryFn: async () =>
      (
        await api.get('/admin/rbac-management/staff', {
          params: {
            search: staffSearch || undefined,
            role: staffRoleFilter,
            department: staffDeptFilter,
            status: staffStatusFilter,
            page: staffPage,
            limit: 15,
          },
        })
      ).data.data,
  });

  const activityQ = useQuery({
    queryKey: ['admin-rbac', 'activity', actModule, actPage],
    enabled: tab === 'rbac-activity',
    queryFn: async () =>
      (
        await api.get('/admin/rbac-management/activity', {
          params: { module: actModule, page: actPage, limit: 25 },
        })
      ).data.data,
  });

  const loginHistQ = useQuery({
    queryKey: ['admin-rbac', 'login-history', loginStatusFilter, loginSearch, loginPage],
    enabled: tab === 'rbac-login-history',
    queryFn: async () =>
      (
        await api.get('/admin/rbac-management/login-history', {
          params: { loginStatus: loginStatusFilter, search: loginSearch || undefined, page: loginPage, limit: 25 },
        })
      ).data.data,
  });

  const roleHistQ = useQuery({
    queryKey: ['admin-rbac', 'role-history'],
    enabled: tab === 'rbac-role-history',
    queryFn: async () => (await api.get('/admin/rbac-management/role-history', { params: { limit: 40 } })).data.data,
  });

  const auditLogsQ = useQuery({
    queryKey: ['admin-rbac', 'audit-logs'],
    enabled: tab === 'rbac-audit-logs',
    queryFn: async () => (await api.get('/admin/rbac-management/audit-logs', { params: { limit: 40 } })).data.data,
  });

  const accessReqsQ = useQuery({
    queryKey: ['admin-rbac', 'access-requests'],
    enabled: tab === 'rbac-access-requests',
    queryFn: async () => (await api.get('/admin/rbac-management/access-requests', { params: { limit: 40 } })).data.data,
  });

  const secSettingsQ = useQuery({
    queryKey: ['admin-rbac', 'security-settings'],
    enabled: tab === 'rbac-security-settings',
    queryFn: async () => {
      const data = (await api.get('/admin/rbac-management/security-settings')).data.data;
      if (!secDraft && data?.settings) setSecDraft(data.settings);
      return data;
    },
  });

  const invalidateRbac = () => {
    qc.invalidateQueries({ queryKey: ['admin-rbac'] });
    qc.invalidateQueries({ queryKey: ['admin-rbac-sidebar-counts'] });
    refreshPermissions();
  };

  const modules = catalogQ.data?.modules || [];
  const actions = catalogQ.data?.actions || [];
  const allRoles = rolesQ.data?.items || [];

  const activeMatrixRoleObj = useMemo(
    () => allRoles.find((r: any) => r.code === selectedMatrixRole) || allRoles[0],
    [allRoles, selectedMatrixRole]
  );

  const compareRoleObj = useMemo(
    () => allRoles.find((r: any) => r.code === compareRoleCode),
    [allRoles, compareRoleCode]
  );

  const currentMatrixPerms = matrixDraftPerms ?? (activeMatrixRoleObj?.permissions || []);

  // 1. RBAC DASHBOARD
  if (tab === 'rbac-dashboard') {
    const dash = dashboardQ.data;
    const k = dash?.kpis;
    const ch = dash?.charts;

    const kpis = k
      ? [
          { label: t('admin:rbac.kpis.totalStaff'), val: k.totalStaff, target: 'rbac-staff', tone: 'text-blue-700 bg-blue-50', icon: <Users className="w-4 h-4 text-blue-600" /> },
          { label: t('admin:rbac.kpis.activeStaff'), val: k.activeStaff, target: 'rbac-staff', tone: 'text-emerald-700 bg-emerald-50', icon: <UserCheck className="w-4 h-4 text-emerald-600" /> },
          { label: t('admin:rbac.kpis.inactiveStaff'), val: k.inactiveStaff, target: 'rbac-staff', tone: 'text-amber-700 bg-amber-50', icon: <Clock className="w-4 h-4 text-amber-600" /> },
          { label: t('admin:rbac.kpis.deactivatedStaff'), val: k.deactivatedStaff, target: 'rbac-staff', tone: 'text-rose-700 bg-rose-50', icon: <Lock className="w-4 h-4 text-rose-600" /> },
          { label: t('admin:rbac.kpis.totalRoles'), val: k.totalRoles, target: 'rbac-roles', tone: 'text-indigo-700 bg-indigo-50', icon: <KeyRound className="w-4 h-4 text-indigo-600" /> },
          { label: t('admin:rbac.kpis.customRoles'), val: k.customRoles, target: 'rbac-roles', tone: 'text-purple-700 bg-purple-50', icon: <Layers className="w-4 h-4 text-purple-600" /> },
          { label: t('admin:rbac.kpis.pendingActivation'), val: k.pendingActivation, target: 'rbac-staff', tone: 'text-amber-700 bg-amber-50', icon: <UserPlus className="w-4 h-4 text-amber-600" /> },
          { label: t('admin:rbac.kpis.recentLogins'), val: k.recentLoginAttempts, target: 'rbac-login-history', tone: 'text-sky-700 bg-sky-50', icon: <Activity className="w-4 h-4 text-sky-600" /> },
          { label: t('admin:rbac.kpis.failedLogins'), val: k.failedLoginAttempts, target: 'rbac-login-history', tone: 'text-rose-700 bg-rose-50', icon: <ShieldAlert className="w-4 h-4 text-rose-600" /> },
          { label: t('admin:rbac.kpis.activeSessions'), val: k.activeSessions, target: 'rbac-login-history', tone: 'text-emerald-700 bg-emerald-50', icon: <ShieldCheck className="w-4 h-4 text-emerald-600" /> },
          { label: t('admin:rbac.kpis.recentPermChanges'), val: k.recentPermissionChanges, target: 'rbac-audit-logs', tone: 'text-violet-700 bg-violet-50', icon: <History className="w-4 h-4 text-violet-600" /> },
        ]
      : [];

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">{t('admin:modules.rbac-dashboard')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.dashboard.subtitle')}</p>
          </div>
          <Button size="sm" variant="outline" onClick={() => dashboardQ.refetch()} className="gap-1.5">
            <RefreshCcw className="w-3.5 h-3.5" />
            {t('admin:rbac.actions.refresh')}
          </Button>
        </div>

        {dashboardQ.isLoading ? (
          <Card className="p-8 text-center text-xs text-slate-500">{t('admin:rbac.labels.loading')}</Card>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {kpis.map((item) => (
                <Card
                  key={item.label}
                  onClick={() => onNavigateTab(item.target)}
                  className="p-4 cursor-pointer hover:border-blue-300 hover:shadow-md transition-all"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold uppercase tracking-wide text-slate-500">{item.label}</span>
                    <span className={`p-1.5 rounded-lg ${item.tone}`}>{item.icon}</span>
                  </div>
                  <p className="text-2xl font-extrabold text-slate-900 mt-2">{item.val}</p>
                </Card>
              ))}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.staffByRole')}</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch?.staffByRole || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="role" tick={{ fontSize: 10 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#2563eb" radius={[4, 4, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.activeVsInactive')}</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie data={ch?.activeVsInactive || []} dataKey="count" nameKey="status" cx="50%" cy="50%" outerRadius={78} label>
                        {(ch?.activeVsInactive || []).map((_: unknown, idx: number) => (
                          <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                        ))}
                      </Pie>
                      <Tooltip />
                      <Legend />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.loginTrend')}</h3>
                <div className="h-60">
                  {ch?.loginActivityTrend?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={ch.loginActivityTrend}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Legend />
                        <Area type="monotone" dataKey="success" stroke="#10b981" fill="#10b98133" />
                        <Area type="monotone" dataKey="failed" stroke="#ef4444" fill="#ef444433" />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.login')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.successVsFailed')}</h3>
                <div className="h-60">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={ch?.successVsFailedLogins || []}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                      <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                      <YAxis tick={{ fontSize: 10 }} />
                      <Tooltip />
                      <Bar dataKey="count" fill="#8b5cf6" radius={[6, 6, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.activityByModule')}</h3>
                <div className="h-60">
                  {ch?.staffActivityByModule?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={ch.staffActivityByModule}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="module" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#06b6d4" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.activity')} />
                  )}
                </div>
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:rbac.charts.permissionChanges')}</h3>
                <div className="h-60">
                  {ch?.permissionChangesOverTime?.length ? (
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={ch.permissionChangesOverTime}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="day" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Area type="monotone" dataKey="count" stroke="#2563eb" fill="#2563eb33" />
                      </AreaChart>
                    </ResponsiveContainer>
                  ) : (
                    <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.audit')} />
                  )}
                </div>
              </Card>
            </div>
          </>
        )}
      </div>
    );
  }

  // 2. STAFF DIRECTORY (+ EDIT + DEACTIVATE/REACTIVATE + STAFF OVERRIDES)
  if (tab === 'rbac-staff') {
    const staffList = staffQ.data?.items || [];

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-staff')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.staff.subtitle')}</p>
          </div>
          <PermissionGuard permission="rbac.create">
            <Button size="sm" variant="primary" onClick={() => onNavigateTab('rbac-add-staff')} className="gap-1.5">
              <UserPlus className="w-3.5 h-3.5" />
              {t('admin:modules.rbac-add-staff')}
            </Button>
          </PermissionGuard>
        </div>

        <Card className="p-4 grid grid-cols-1 md:grid-cols-4 gap-2.5">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
            <input
              value={staffSearch}
              onChange={(e) => {
                setStaffSearch(e.target.value);
                setStaffPage(1);
              }}
              placeholder={t('admin:rbac.staff.searchPlaceholder')}
              className="w-full text-xs border border-slate-200 rounded-lg pl-8 pr-2.5 py-2"
            />
          </div>
          <select
            value={staffRoleFilter}
            onChange={(e) => {
              setStaffRoleFilter(e.target.value);
              setStaffPage(1);
            }}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="all">{t('admin:rbac.filters.allRoles')}</option>
            {allRoles.map((r: any) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
          <select
            value={staffDeptFilter}
            onChange={(e) => {
              setStaffDeptFilter(e.target.value);
              setStaffPage(1);
            }}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="all">{t('admin:rbac.filters.allDepts')}</option>
            {['Executive & Governance', 'Administration', 'Operations', 'Finance', 'Customer Care', 'Retail Network', 'Wholesale Supply', 'Fulfillment', 'Catalog & Inventory', 'Analytics', 'HR & Security'].map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>
          <select
            value={staffStatusFilter}
            onChange={(e) => {
              setStaffStatusFilter(e.target.value);
              setStaffPage(1);
            }}
            className="text-xs border border-slate-200 rounded-lg px-2.5 py-2 bg-white"
          >
            <option value="all">{t('admin:rbac.filters.allStatuses')}</option>
            <option value="active">Active</option>
            <option value="inactive">Inactive</option>
            <option value="deactivated">Deactivated</option>
            <option value="pending_activation">Pending Activation</option>
          </select>
        </Card>

        <Card className="overflow-hidden">
          {staffQ.isLoading ? (
            <div className="p-8 text-center text-xs text-slate-500">{t('admin:rbac.labels.loading')}</div>
          ) : staffList.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.staff')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Staff ID</th>
                    <th className="px-4 py-3">{t('admin:rbac.staff.nameEmail')}</th>
                    <th className="px-4 py-3">Mobile</th>
                    <th className="px-4 py-3">{t('admin:rbac.staff.roleDept')}</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">{t('admin:rbac.staff.lastLogin')}</th>
                    <th className="px-4 py-3">{t('admin:rbac.staff.createdBy')}</th>
                    <th className="px-4 py-3 text-right">{t('admin:rbac.actions.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {staffList.map((s: any) => (
                    <tr key={s._id} className="hover:bg-blue-50/30">
                      <td className="px-4 py-3 font-mono font-bold text-slate-800">{s.staffId}</td>
                      <td className="px-4 py-3">
                        <p className="font-bold text-slate-900">{s.fullName}</p>
                        <p className="text-[11px] text-slate-500">{s.email || '—'}</p>
                      </td>
                      <td className="px-4 py-3 font-medium">{s.mobile}</td>
                      <td className="px-4 py-3">
                        <Badge tone={s.isSuperAdmin ? 'amber' : 'blue'}>{s.staffRoleCode}</Badge>
                        <p className="text-[11px] text-slate-500 mt-0.5">{s.department}</p>
                      </td>
                      <td className="px-4 py-3">
                        <Badge tone={s.accountStatus === 'active' ? 'green' : s.accountStatus === 'deactivated' ? 'red' : 'amber'}>
                          {s.accountStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{s.lastLoginAt ? formatDateIST(s.lastLoginAt) : '—'}</td>
                      <td className="px-4 py-3 text-slate-600">
                        <p>{s.createdByName}</p>
                        <p className="text-[10px] text-slate-400">{formatDateIST(s.createdAt)}</p>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="flex justify-end gap-1.5 flex-wrap">
                          <PermissionGuard permission="rbac.edit">
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setEditingStaff(s);
                                setEditStaffForm({
                                  fullName: s.fullName,
                                  email: s.email || '',
                                  department: s.department,
                                  designation: s.designation,
                                  staffRoleCode: s.staffRoleCode,
                                  reason: '',
                                });
                              }}
                            >
                              <Edit3 className="w-3 h-3 mr-1" /> {t('admin:rbac.actions.edit')}
                            </Button>
                          </PermissionGuard>
                          <PermissionGuard permission="rbac.override_permissions">
                            {!s.isSuperAdmin && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setOverrideStaff(s);
                                  setGrantList(s.customPermissions || []);
                                  setDenyList(s.deniedPermissions || []);
                                  setOverrideReason('');
                                }}
                              >
                                <SlidersHorizontal className="w-3 h-3 mr-1" /> {t('admin:rbac.actions.overrides')}
                              </Button>
                            )}
                          </PermissionGuard>
                          <PermissionGuard permission="rbac.edit">
                            {s.userId !== currentUser?.id && !s.isSuperAdmin && (
                              <Button
                                size="sm"
                                variant={s.accountStatus === 'active' ? 'outline' : 'primary'}
                                onClick={() => {
                                  setStatusModalStaff(s);
                                  setStatusTarget(s.accountStatus === 'active' ? 'deactivated' : 'active');
                                  setStatusReason('');
                                }}
                              >
                                {s.accountStatus === 'active' ? t('admin:rbac.actions.deactivate') : t('admin:rbac.actions.reactivate')}
                              </Button>
                            )}
                          </PermissionGuard>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {/* Edit Staff Modal */}
        {editingStaff && editStaffForm && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-lg p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-extrabold text-slate-900">
                  {t('admin:rbac.staff.editTitle')}: {editingStaff.fullName}
                </h3>
                <button onClick={() => setEditingStaff(null)}>
                  <X className="w-4 h-4 text-slate-500" />
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div>
                  <label className="font-bold text-slate-600">{t('admin:rbac.staff.fullName')}</label>
                  <input
                    value={editStaffForm.fullName}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, fullName: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">Email</label>
                  <input
                    value={editStaffForm.email}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, email: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">{t('admin:rbac.staff.department')}</label>
                  <input
                    value={editStaffForm.department}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, department: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">{t('admin:rbac.staff.designation')}</label>
                  <input
                    value={editStaffForm.designation}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, designation: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-600">{t('admin:rbac.staff.assignedRole')}</label>
                  <select
                    value={editStaffForm.staffRoleCode}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, staffRoleCode: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-3 py-2 bg-white"
                  >
                    {allRoles
                      .filter((r: any) => isSuperAdmin || r.code !== 'super_admin')
                      .map((r: any) => (
                        <option key={r.code} value={r.code}>
                          {r.name} ({r.code})
                        </option>
                      ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="font-bold text-slate-600">{t('admin:rbac.labels.reason')}</label>
                  <input
                    value={editStaffForm.reason}
                    onChange={(e) => setEditStaffForm({ ...editStaffForm, reason: e.target.value })}
                    placeholder={t('admin:rbac.labels.reasonPlaceholder')}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setEditingStaff(null)}>
                  {t('admin:rbac.actions.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.patch(`/admin/rbac-management/staff/${editingStaff._id}`, editStaffForm);
                      setEditingStaff(null);
                      invalidateRbac();
                      onNotify(t('admin:rbac.messages.staffUpdated'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  {t('admin:rbac.actions.save')}
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Staff Overrides Modal */}
        {overrideStaff && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-3xl max-h-[88vh] flex flex-col p-5 space-y-4">
              <div className="flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    {t('admin:rbac.overrides.title')}: {overrideStaff.fullName}
                  </h3>
                  <p className="text-[11px] text-slate-500">{t('admin:rbac.overrides.precedenceNote')}</p>
                </div>
                <button onClick={() => setOverrideStaff(null)}>
                  <X className="w-4 h-4 text-slate-500" />
                </button>
              </div>

              <div className="flex-1 overflow-y-auto space-y-2 pr-1">
                {modules.map((m: any) => (
                  <div key={m.moduleKey} className="p-3 rounded-xl border border-slate-200 space-y-2">
                    <p className="text-xs font-extrabold text-slate-800">{isHindi ? m.nameHi : m.name}</p>
                    <div className="flex flex-wrap gap-2">
                      {Object.entries(m.permissions || {}).map(([actKey, code]: [string, any]) => {
                        const inherited = (overrideStaff.rolePermissions || []).includes(code);
                        const granted = grantList.includes(code);
                        const denied = denyList.includes(code);
                        return (
                          <div key={code} className="px-2.5 py-1.5 rounded-lg border text-[11px] flex items-center gap-2 bg-slate-50">
                            <span className="font-bold uppercase text-slate-700">{actKey}</span>
                            {inherited && !denied && <Badge tone="blue">{t('admin:rbac.overrides.inherited')}</Badge>}
                            {granted && <Badge tone="green">{t('admin:rbac.overrides.granted')}</Badge>}
                            {denied && <Badge tone="red">{t('admin:rbac.overrides.denied')}</Badge>}
                            <div className="flex gap-1">
                              <button
                                onClick={() => {
                                  setDenyList((d) => d.filter((x) => x !== code));
                                  setGrantList((g) => (g.includes(code) ? g.filter((x) => x !== code) : [...g, code]));
                                }}
                                className={`px-1.5 py-0.5 rounded font-semibold ${granted ? 'bg-emerald-600 text-white' : 'bg-white border text-slate-600'}`}
                              >
                                +Grant
                              </button>
                              <button
                                onClick={() => {
                                  setGrantList((g) => g.filter((x) => x !== code));
                                  setDenyList((d) => (d.includes(code) ? d.filter((x) => x !== code) : [...d, code]));
                                }}
                                className={`px-1.5 py-0.5 rounded font-semibold ${denied ? 'bg-rose-600 text-white' : 'bg-white border text-slate-600'}`}
                              >
                                -Deny
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-3 border-t pt-3">
                <input
                  value={overrideReason}
                  onChange={(e) => setOverrideReason(e.target.value)}
                  placeholder={t('admin:rbac.overrides.reasonPlaceholder')}
                  className="w-full text-xs border rounded-lg px-3 py-2"
                />
                <div className="flex justify-between items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={async () => {
                      try {
                        await api.post(`/admin/rbac-management/staff/${overrideStaff._id}/overrides/reset`, {
                          reason: overrideReason || 'Reset to role defaults',
                        });
                        setOverrideStaff(null);
                        invalidateRbac();
                        onNotify(t('admin:rbac.messages.overridesReset'));
                      } catch (err) {
                        onNotify(getApiError(err));
                      }
                    }}
                  >
                    {t('admin:rbac.actions.resetOverrides')}
                  </Button>
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" onClick={() => setOverrideStaff(null)}>
                      {t('admin:rbac.actions.cancel')}
                    </Button>
                    <Button
                      variant="primary"
                      size="sm"
                      disabled={overrideReason.trim().length < 3}
                      onClick={async () => {
                        try {
                          await api.put(`/admin/rbac-management/staff/${overrideStaff._id}/overrides`, {
                            grantPermissions: grantList,
                            denyPermissions: denyList,
                            reason: overrideReason.trim(),
                          });
                          setOverrideStaff(null);
                          invalidateRbac();
                          onNotify(t('admin:rbac.messages.overridesSaved'));
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      {t('admin:rbac.actions.saveOverrides')}
                    </Button>
                  </div>
                </div>
              </div>
            </Card>
          </div>
        )}

        {/* Deactivate / Reactivate Confirmation Modal */}
        {statusModalStaff && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4">
              <h3 className="text-sm font-extrabold text-slate-900">
                {statusTarget === 'deactivated' ? t('admin:rbac.staff.confirmDeactivate') : t('admin:rbac.staff.confirmReactivate')}
              </h3>
              <p className="text-xs text-slate-600">
                {statusModalStaff.fullName} ({statusModalStaff.staffId}) —{' '}
                {statusTarget === 'deactivated' ? t('admin:rbac.staff.deactivateWarning') : t('admin:rbac.staff.reactivateNote')}
              </p>
              <input
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder={t('admin:rbac.labels.reasonPlaceholder')}
                className="w-full text-xs border rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setStatusModalStaff(null)}>
                  {t('admin:rbac.actions.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={statusReason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await api.post(`/admin/rbac-management/staff/${statusModalStaff._id}/status`, {
                        status: statusTarget,
                        reason: statusReason.trim(),
                      });
                      setStatusModalStaff(null);
                      invalidateRbac();
                      onNotify(t('admin:rbac.messages.statusUpdated'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  {t('admin:rbac.actions.confirm')}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // 3. ADD STAFF FORM
  if (tab === 'rbac-add-staff') {
    const handleCreateStaff = async (e: React.FormEvent) => {
      e.preventDefault();
      try {
        setAddingStaff(true);
        await api.post('/admin/rbac-management/staff', addForm);
        setAddForm({
          fullName: '',
          email: '',
          mobile: '',
          department: 'Operations',
          designation: 'Operations Executive',
          staffRoleCode: 'operations_manager',
          accountStatus: 'active',
          employeeId: '',
          address: '',
          notes: '',
          password: '',
        });
        invalidateRbac();
        onNotify(t('admin:rbac.messages.staffCreated'));
        onNavigateTab('rbac-staff');
      } catch (err) {
        onNotify(getApiError(err));
      } finally {
        setAddingStaff(false);
      }
    };

    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-add-staff')}</h2>
          <p className="text-xs text-slate-500">{t('admin:rbac.addStaff.subtitle')}</p>
        </div>

        <PermissionGuard permission="rbac.create" showDeniedCard>
          <Card className="p-5">
            <form onSubmit={handleCreateStaff} className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.fullName')} *</label>
                <input
                  required
                  value={addForm.fullName}
                  onChange={(e) => setAddForm({ ...addForm, fullName: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Email *</label>
                <input
                  required
                  type="email"
                  value={addForm.email}
                  onChange={(e) => setAddForm({ ...addForm, email: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Mobile (10 digits) *</label>
                <input
                  required
                  pattern="[6-9][0-9]{9}"
                  value={addForm.mobile}
                  onChange={(e) => setAddForm({ ...addForm, mobile: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.department')} *</label>
                <input
                  required
                  value={addForm.department}
                  onChange={(e) => setAddForm({ ...addForm, department: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.designation')} *</label>
                <input
                  required
                  value={addForm.designation}
                  onChange={(e) => setAddForm({ ...addForm, designation: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.assignedRole')} *</label>
                <select
                  value={addForm.staffRoleCode}
                  onChange={(e) => setAddForm({ ...addForm, staffRoleCode: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2 bg-white"
                >
                  {allRoles
                    .filter((r: any) => (isSuperAdmin || r.code !== 'super_admin') && r.isActive !== false)
                    .map((r: any) => (
                      <option key={r.code} value={r.code}>
                        {r.name} ({r.code})
                      </option>
                    ))}
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.initialStatus')}</label>
                <select
                  value={addForm.accountStatus}
                  onChange={(e) => setAddForm({ ...addForm, accountStatus: e.target.value as any })}
                  className="w-full mt-1 border rounded-lg px-3 py-2 bg-white"
                >
                  <option value="active">Active</option>
                  <option value="pending_activation">Pending Activation</option>
                  <option value="inactive">Inactive</option>
                </select>
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.addStaff.passwordOptional')}</label>
                <input
                  type="password"
                  minLength={6}
                  value={addForm.password}
                  onChange={(e) => setAddForm({ ...addForm, password: e.target.value })}
                  placeholder={t('admin:rbac.addStaff.inviteHint')}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Employee ID</label>
                <input
                  value={addForm.employeeId}
                  onChange={(e) => setAddForm({ ...addForm, employeeId: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div className="md:col-span-2">
                <label className="font-bold text-slate-700">Address</label>
                <input
                  value={addForm.address}
                  onChange={(e) => setAddForm({ ...addForm, address: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Notes</label>
                <input
                  value={addForm.notes}
                  onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div className="md:col-span-3 flex justify-end gap-2 pt-2">
                <Button type="button" variant="outline" onClick={() => onNavigateTab('rbac-staff')}>
                  {t('admin:rbac.actions.cancel')}
                </Button>
                <Button type="submit" variant="primary" disabled={addingStaff} className="gap-1.5">
                  <UserPlus className="w-3.5 h-3.5" />
                  {t('admin:rbac.addStaff.submit')}
                </Button>
              </div>
            </form>
          </Card>
        </PermissionGuard>
      </div>
    );
  }

  // 4. ROLES MANAGEMENT
  if (tab === 'rbac-roles') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-roles')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.roles.subtitle')}</p>
          </div>
          <PermissionGuard permission="rbac.create">
            <Button size="sm" variant="primary" onClick={() => onNavigateTab('rbac-create-role')} className="gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              {t('admin:modules.rbac-create-role')}
            </Button>
          </PermissionGuard>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {allRoles.map((r: any) => (
            <Card key={r.code} className="p-4 flex flex-col justify-between space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900">{r.name}</h3>
                  <div className="flex gap-1">
                    {r.isSystemRole && <Badge tone="blue">System</Badge>}
                    {r.isProtected && <Badge tone="amber">Protected</Badge>}
                    <Badge tone={r.isActive === false ? 'red' : 'green'}>
                      {r.isActive === false ? 'Inactive' : 'Active'}
                    </Badge>
                  </div>
                </div>
                <p className="text-[11px] font-mono text-slate-500">{r.code} • {r.department || 'General'}</p>
                <p className="text-xs text-slate-600">{r.description}</p>
              </div>

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <div className="flex justify-between text-[11px] text-slate-600 font-semibold">
                  <span>{t('admin:rbac.roles.permissionsCount', { count: r.permissions?.length || 0 })}</span>
                  <span>{t('admin:rbac.roles.staffCount', { count: r.activeStaffCount || 0 })}</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSelectedMatrixRole(r.code);
                      setMatrixDraftPerms(null);
                      onNavigateTab('rbac-matrix');
                    }}
                  >
                    <SlidersHorizontal className="w-3 h-3 mr-1" /> Matrix
                  </Button>
                  <PermissionGuard permission="rbac.create">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setNewRoleForm({
                          name: `${r.name} Copy`,
                          code: `${r.code}_copy`,
                          description: r.description || '',
                          department: r.department || 'Operations',
                          isActive: true,
                          permissions: [...(r.permissions || [])],
                        });
                        onNavigateTab('rbac-create-role');
                      }}
                    >
                      <Copy className="w-3 h-3 mr-1" /> Copy
                    </Button>
                  </PermissionGuard>
                  <PermissionGuard permission="rbac.delete">
                    {!r.isSystemRole && !r.isProtected && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          if (!window.confirm(t('admin:rbac.roles.confirmDelete', { name: r.name }))) return;
                          try {
                            await api.delete(`/admin/rbac-management/roles/${r.code}`);
                            invalidateRbac();
                            onNotify(t('admin:rbac.messages.roleRemoved'));
                          } catch (err) {
                            onNotify(getApiError(err));
                          }
                        }}
                      >
                        <Trash2 className="w-3 h-3 text-rose-600" />
                      </Button>
                    )}
                  </PermissionGuard>
                </div>
              </div>
            </Card>
          ))}
        </div>
      </div>
    );
  }

  // 5. CREATE CUSTOM ROLE
  if (tab === 'rbac-create-role') {
    const toggleCreatePerm = (code: string) => {
      setNewRoleForm((s) => ({
        ...s,
        permissions: s.permissions.includes(code) ? s.permissions.filter((x) => x !== code) : [...s.permissions, code],
      }));
    };

    const submitCreateRole = async (e: React.FormEvent) => {
      e.preventDefault();
      try {
        await api.post('/admin/rbac-management/roles', newRoleForm);
        invalidateRbac();
        onNotify(t('admin:rbac.messages.roleCreated'));
        onNavigateTab('rbac-roles');
      } catch (err) {
        onNotify(getApiError(err));
      }
    };

    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-create-role')}</h2>
          <p className="text-xs text-slate-500">{t('admin:rbac.createRole.subtitle')}</p>
        </div>

        <PermissionGuard permission="rbac.create" showDeniedCard>
          <form onSubmit={submitCreateRole} className="space-y-4">
            <Card className="p-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.roles.roleName')} *</label>
                <input
                  required
                  value={newRoleForm.name}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, name: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.roles.roleCode')} *</label>
                <input
                  required
                  value={newRoleForm.code}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, code: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })}
                  placeholder="regional_auditor"
                  className="w-full mt-1 border rounded-lg px-3 py-2 font-mono"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">{t('admin:rbac.staff.department')}</label>
                <input
                  value={newRoleForm.department}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, department: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Description</label>
                <input
                  value={newRoleForm.description}
                  onChange={(e) => setNewRoleForm({ ...newRoleForm, description: e.target.value })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
            </Card>

            <Card className="overflow-hidden">
              <div className="px-4 py-3 border-b flex items-center justify-between">
                <span className="text-xs font-extrabold text-slate-800">
                  {t('admin:rbac.matrix.selectPermissions')} ({newRoleForm.permissions.length})
                </span>
                <Button type="button" size="sm" variant="outline" onClick={() => setNewRoleForm((s) => ({ ...s, permissions: [] }))}>
                  {t('admin:rbac.actions.clearAll')}
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                      <th className="px-4 py-2.5">Module</th>
                      {actions.map((a: any) => (
                        <th key={a.key} className="px-3 py-2.5 text-center">{isHindi ? a.labelHi : a.label}</th>
                      ))}
                      <th className="px-3 py-2.5 text-right">Row</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {modules.map((m: any) => {
                      const rowCodes = Object.values(m.permissions || {}) as string[];
                      return (
                        <tr key={m.moduleKey} className="hover:bg-slate-50/70">
                          <td className="px-4 py-2.5 font-bold text-slate-800">{isHindi ? m.nameHi : m.name}</td>
                          {actions.map((a: any) => {
                            const code = m.permissions?.[a.key];
                            if (!code) return <td key={a.key} className="px-3 py-2 text-center text-slate-300">—</td>;
                            const disabled = !can(code);
                            return (
                              <td key={a.key} className="px-3 py-2 text-center">
                                <input
                                  type="checkbox"
                                  disabled={disabled}
                                  checked={newRoleForm.permissions.includes(code)}
                                  onChange={() => toggleCreatePerm(code)}
                                  title={code}
                                />
                              </td>
                            );
                          })}
                          <td className="px-3 py-2 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                const assignable = rowCodes.filter((c) => can(c));
                                const allSel = assignable.every((c) => newRoleForm.permissions.includes(c));
                                setNewRoleForm((s) => ({
                                  ...s,
                                  permissions: allSel
                                    ? s.permissions.filter((x) => !assignable.includes(x))
                                    : Array.from(new Set([...s.permissions, ...assignable])),
                                }));
                              }}
                              className="text-[11px] font-bold text-blue-600 hover:underline"
                            >
                              Toggle
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => onNavigateTab('rbac-roles')}>
                {t('admin:rbac.actions.cancel')}
              </Button>
              <Button type="submit" variant="primary" className="gap-1.5">
                <Save className="w-3.5 h-3.5" />
                {t('admin:rbac.roles.saveCustomRole')}
              </Button>
            </div>
          </form>
        </PermissionGuard>
      </div>
    );
  }

  // 6. INTERACTIVE 18x8 PERMISSION MATRIX (+ COMPARE + PREVIEW CHANGES)
  if (tab === 'rbac-matrix') {
    const isProtected = Boolean(activeMatrixRoleObj?.isProtected || activeMatrixRoleObj?.code === 'super_admin');
    const canEditThisRole = can('rbac.edit') && !isProtected;

    const toggleMatrixPerm = (code: string) => {
      if (!canEditThisRole || !can(code)) return;
      const base = [...currentMatrixPerms];
      const next = base.includes(code) ? base.filter((x) => x !== code) : [...base, code];
      setMatrixDraftPerms(next);
    };

    const origSet = new Set(activeMatrixRoleObj?.permissions || []);
    const draftSet = new Set(currentMatrixPerms);
    const addedPerms = currentMatrixPerms.filter((p: string) => !origSet.has(p));
    const removedPerms = (activeMatrixRoleObj?.permissions || []).filter((p: string) => !draftSet.has(p));

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-matrix')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.matrix.subtitle')}</p>
          </div>
          {canEditThisRole && matrixDraftPerms && (
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={() => setMatrixDraftPerms(null)}>
                {t('admin:rbac.actions.discard')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => setMatrixConfirmOpen(true)} className="gap-1.5">
                <Save className="w-3.5 h-3.5" />
                {t('admin:rbac.matrix.reviewSave')} ({addedPerms.length + removedPerms.length})
              </Button>
            </div>
          )}
        </div>

        <Card className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <label className="font-bold text-slate-600 mr-2">{t('admin:rbac.matrix.inspectRole')}:</label>
              <select
                value={selectedMatrixRole}
                onChange={(e) => {
                  setSelectedMatrixRole(e.target.value);
                  setMatrixDraftPerms(null);
                }}
                className="border rounded-lg px-3 py-1.5 bg-white font-semibold"
              >
                {allRoles.map((r: any) => (
                  <option key={r.code} value={r.code}>
                    {r.name} ({r.permissions?.length || 0})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600 mr-2">{t('admin:rbac.matrix.compareWith')}:</label>
              <select
                value={compareRoleCode}
                onChange={(e) => setCompareRoleCode(e.target.value)}
                className="border rounded-lg px-3 py-1.5 bg-white"
              >
                <option value="">{t('admin:rbac.matrix.noCompare')}</option>
                {allRoles
                  .filter((r: any) => r.code !== selectedMatrixRole)
                  .map((r: any) => (
                    <option key={r.code} value={r.code}>
                      {r.name}
                    </option>
                  ))}
              </select>
            </div>
          </div>

          {canEditThisRole && compareRoleObj && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                const permittedCopy = (compareRoleObj.permissions || []).filter((p: string) => can(p));
                setMatrixDraftPerms(permittedCopy);
              }}
              className="gap-1"
            >
              <Copy className="w-3.5 h-3.5" /> {t('admin:rbac.matrix.copyFrom', { name: compareRoleObj.name })}
            </Button>
          )}
        </Card>

        {isProtected && (
          <div className="px-4 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
            {t('admin:rbac.matrix.protectedBanner')}
          </div>
        )}

        <Card className="overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-[11px] uppercase text-slate-600">
                  <th className="px-4 py-3">{t('admin:rbac.matrix.moduleName')}</th>
                  {actions.map((a: any) => (
                    <th key={a.key} className="px-3 py-3 text-center">
                      {isHindi ? a.labelHi : a.label}
                    </th>
                  ))}
                  {canEditThisRole && <th className="px-3 py-3 text-right">Row</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {modules.map((m: any) => {
                  const rowCodes = Object.values(m.permissions || {}) as string[];
                  return (
                    <tr key={m.moduleKey} className="hover:bg-blue-50/30">
                      <td className="px-4 py-2.5">
                        <p className="font-bold text-slate-900">{isHindi ? m.nameHi : m.name}</p>
                        <p className="text-[10px] text-slate-400">{m.section}</p>
                      </td>
                      {actions.map((a: any) => {
                        const code = m.permissions?.[a.key];
                        if (!code) return <td key={a.key} className="px-3 py-2 text-center text-slate-300">—</td>;
                        const activeChecked = currentMatrixPerms.includes(code);
                        const compChecked = compareRoleObj?.permissions?.includes(code);
                        return (
                          <td key={a.key} className="px-3 py-2 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              <input
                                type="checkbox"
                                disabled={!canEditThisRole || !can(code)}
                                checked={activeChecked}
                                onChange={() => toggleMatrixPerm(code)}
                                title={code}
                              />
                              {compareRoleObj && (
                                <span className={`text-[9px] font-bold ${compChecked ? 'text-indigo-600' : 'text-slate-300'}`}>
                                  {compChecked ? 'CMP✓' : '—'}
                                </span>
                              )}
                            </div>
                          </td>
                        );
                      })}
                      {canEditThisRole && (
                        <td className="px-3 py-2 text-right">
                          <button
                            onClick={() => {
                              const eligible = rowCodes.filter((c) => can(c));
                              const allSel = eligible.every((c) => currentMatrixPerms.includes(c));
                              const next = allSel
                                ? currentMatrixPerms.filter((x: string) => !eligible.includes(x))
                                : Array.from(new Set([...currentMatrixPerms, ...eligible]));
                              setMatrixDraftPerms(next);
                            }}
                            className="text-[11px] font-bold text-blue-600 hover:underline"
                          >
                            Select All
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

        {matrixConfirmOpen && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-lg p-5 space-y-4">
              <h3 className="text-sm font-extrabold text-slate-900">
                {t('admin:rbac.matrix.confirmChanges')}: {activeMatrixRoleObj?.name}
              </h3>
              <div className="text-xs space-y-2 max-h-48 overflow-y-auto">
                {addedPerms.length > 0 && (
                  <p className="text-emerald-700 font-semibold">+ Added ({addedPerms.length}): {addedPerms.join(', ')}</p>
                )}
                {removedPerms.length > 0 && (
                  <p className="text-rose-700 font-semibold">- Removed ({removedPerms.length}): {removedPerms.join(', ')}</p>
                )}
              </div>
              <input
                value={matrixReason}
                onChange={(e) => setMatrixReason(e.target.value)}
                placeholder={t('admin:rbac.labels.reasonPlaceholder')}
                className="w-full text-xs border rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setMatrixConfirmOpen(false)}>
                  {t('admin:rbac.actions.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  onClick={async () => {
                    try {
                      const res = await api.patch(`/admin/rbac-management/roles/${selectedMatrixRole}`, {
                        permissions: currentMatrixPerms,
                        reason: matrixReason || 'Matrix permission policy update',
                      });
                      setMatrixConfirmOpen(false);
                      setMatrixDraftPerms(null);
                      setMatrixReason('');
                      invalidateRbac();
                      const count = res.data?.data?.affectedStaff?.length || 0;
                      onNotify(t('admin:rbac.messages.roleUpdated', { count }));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  {t('admin:rbac.actions.confirm')}
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // 7. STAFF ACTIVITY
  if (tab === 'rbac-activity') {
    const items = activityQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-activity')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.activity.subtitle')}</p>
          </div>
          <select
            value={actModule}
            onChange={(e) => {
              setActModule(e.target.value);
              setActPage(1);
            }}
            className="text-xs border rounded-lg px-3 py-1.5 bg-white"
          >
            <option value="all">{t('admin:rbac.filters.allModules')}</option>
            {['User', 'AdminStaffRole', 'AdminStaffAssignment', 'Order', 'Shop', 'Wholesaler', 'CommissionRule', 'JournalEntry'].map((m) => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>
        </div>

        <Card className="overflow-hidden">
          {items.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.activity')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Activity ID</th>
                    <th className="px-4 py-3">Staff</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Module</th>
                    <th className="px-4 py-3">Record ID</th>
                    <th className="px-4 py-3">Result</th>
                    <th className="px-4 py-3">IP</th>
                    <th className="px-4 py-3">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((a: any) => (
                    <tr key={a._id}>
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-800">{a.activityId}</td>
                      <td className="px-4 py-2.5 font-semibold">{a.staffName}</td>
                      <td className="px-4 py-2.5"><Badge tone="blue">{a.role}</Badge></td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{a.action}</td>
                      <td className="px-4 py-2.5">{a.module}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{a.affectedRecordId}</td>
                      <td className="px-4 py-2.5"><Badge tone={a.result === 'denied' ? 'red' : 'green'}>{a.result}</Badge></td>
                      <td className="px-4 py-2.5 text-slate-500">{a.ipAddress}</td>
                      <td className="px-4 py-2.5 text-slate-500">{formatDateIST(a.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // 8. LOGIN HISTORY
  if (tab === 'rbac-login-history') {
    const items = loginHistQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-login-history')}</h2>
            <p className="text-xs text-slate-500">{t('admin:rbac.loginHistory.subtitle')}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              value={loginSearch}
              onChange={(e) => {
                setLoginSearch(e.target.value);
                setLoginPage(1);
              }}
              placeholder={t('admin:rbac.staff.searchPlaceholder')}
              className="text-xs border rounded-lg px-3 py-1.5 bg-white"
            />
            <select
              value={loginStatusFilter}
              onChange={(e) => {
                setLoginStatusFilter(e.target.value);
                setLoginPage(1);
              }}
              className="text-xs border rounded-lg px-3 py-1.5 bg-white"
            >
              <option value="all">{t('admin:rbac.filters.allStatuses')}</option>
              <option value="success">Success</option>
              <option value="failed">Failed</option>
              <option value="deactivated_attempt">Deactivated Attempt</option>
              <option value="locked">Locked</option>
            </select>
          </div>
        </div>

        <Card className="overflow-hidden">
          {items.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.login')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Staff</th>
                    <th className="px-4 py-3">Portal</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Device / Browser / OS</th>
                    <th className="px-4 py-3">IP Address</th>
                    <th className="px-4 py-3">Login Time</th>
                    <th className="px-4 py-3">Logout / Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((l: any) => (
                    <tr key={l._id}>
                      <td className="px-4 py-2.5">
                        <p className="font-bold text-slate-900">{l.fullName}</p>
                        <p className="text-[11px] text-slate-500">{l.staffId || l.mobile} • {l.email || '—'}</p>
                      </td>
                      <td className="px-4 py-2.5 uppercase font-semibold">{l.portal}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={l.loginStatus === 'success' ? 'green' : l.loginStatus === 'failed' ? 'amber' : 'red'}>
                          {l.loginStatus}
                        </Badge>
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{l.device} • {l.browser} • {l.os}</td>
                      <td className="px-4 py-2.5 font-mono text-[11px]">{l.ipAddress || '—'}</td>
                      <td className="px-4 py-2.5 text-slate-600">{formatDateIST(l.createdAt)}</td>
                      <td className="px-4 py-2.5 text-slate-600">
                        {l.failureReason || (l.logoutAt ? formatDateIST(l.logoutAt) : 'Active / Session')}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // 9. ACCESS REQUESTS WORKFLOW
  if (tab === 'rbac-access-requests') {
    const reqs = accessReqsQ.data?.items || [];
    const selectedModuleObj = modules.find((m: any) => m.moduleKey === reqForm.moduleKey) || modules[0];

    return (
      <div className="space-y-5">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-access-requests')}</h2>
          <p className="text-xs text-slate-500">{t('admin:rbac.accessRequests.subtitle')}</p>
        </div>

        <Card className="p-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/admin/rbac-management/access-requests', reqForm);
                setReqForm({ ...reqForm, reason: '' });
                invalidateRbac();
                onNotify(t('admin:rbac.messages.accessReqSubmitted'));
              } catch (err) {
                onNotify(getApiError(err));
              }
            }}
            className="grid grid-cols-1 md:grid-cols-4 gap-3 items-end text-xs"
          >
            <div>
              <label className="font-bold text-slate-600">{t('admin:rbac.matrix.moduleName')}</label>
              <select
                value={reqForm.moduleKey}
                onChange={(e) => {
                  const mk = e.target.value;
                  const mod = modules.find((m: any) => m.moduleKey === mk);
                  const firstPerm = Object.values(mod?.permissions || {})[0] as string;
                  setReqForm({ ...reqForm, moduleKey: mk, requestedPermission: firstPerm || 'reports.view' });
                }}
                className="w-full mt-1 border rounded-lg px-2.5 py-2 bg-white"
              >
                {modules.map((m: any) => (
                  <option key={m.moduleKey} value={m.moduleKey}>
                    {isHindi ? m.nameHi : m.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600">{t('admin:rbac.accessRequests.permission')}</label>
              <select
                value={reqForm.requestedPermission}
                onChange={(e) => setReqForm({ ...reqForm, requestedPermission: e.target.value })}
                className="w-full mt-1 border rounded-lg px-2.5 py-2 bg-white"
              >
                {Object.entries(selectedModuleObj?.permissions || {}).map(([k, code]: [string, any]) => (
                  <option key={code} value={code}>
                    {k.toUpperCase()} ({code})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="font-bold text-slate-600">{t('admin:rbac.accessRequests.businessReason')}</label>
              <input
                required
                minLength={5}
                value={reqForm.reason}
                onChange={(e) => setReqForm({ ...reqForm, reason: e.target.value })}
                placeholder={t('admin:rbac.accessRequests.reasonPlaceholder')}
                className="w-full mt-1 border rounded-lg px-2.5 py-2"
              />
            </div>
            <Button type="submit" variant="primary" size="sm" className="h-9 gap-1.5">
              <Plus className="w-3.5 h-3.5" />
              {t('admin:rbac.accessRequests.submit')}
            </Button>
          </form>
        </Card>

        <Card className="overflow-hidden">
          {reqs.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.accessReqs')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Request ID</th>
                    <th className="px-4 py-3">Staff</th>
                    <th className="px-4 py-3">Module / Permission</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Reviewed By</th>
                    <th className="px-4 py-3 text-right">{t('admin:rbac.actions.actions')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {reqs.map((r: any) => (
                    <tr key={r._id}>
                      <td className="px-4 py-2.5 font-mono font-bold text-slate-800">{r.requestRef}</td>
                      <td className="px-4 py-2.5">
                        <p className="font-bold">{r.staffName}</p>
                        <p className="text-[11px] text-slate-500">{r.currentRoleCode}</p>
                      </td>
                      <td className="px-4 py-2.5">
                        <p className="font-semibold">{r.moduleKey}</p>
                        <code className="text-[11px] text-blue-700">{r.requestedPermission}</code>
                      </td>
                      <td className="px-4 py-2.5 max-w-xs text-slate-600">{r.reason}</td>
                      <td className="px-4 py-2.5">
                        <Badge tone={r.status === 'approved' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}>
                          {r.status}
                        </Badge>
                        {r.rejectionReason && <p className="text-[10px] text-rose-600 mt-0.5">{r.rejectionReason}</p>}
                      </td>
                      <td className="px-4 py-2.5 text-slate-600">{r.reviewedByName || '—'}</td>
                      <td className="px-4 py-2.5 text-right">
                        {r.status === 'pending_review' && r.staffUserId !== currentUser?.id && (
                          <div className="flex justify-end gap-1.5">
                            <PermissionGuard permission="rbac.approve">
                              <Button
                                size="sm"
                                variant="primary"
                                onClick={async () => {
                                  try {
                                    await api.post(`/admin/rbac-management/access-requests/${r._id}/decision`, {
                                      decision: 'approved',
                                    });
                                    invalidateRbac();
                                    onNotify(t('admin:rbac.messages.accessReqApproved'));
                                  } catch (err) {
                                    onNotify(getApiError(err));
                                  }
                                }}
                              >
                                Approve
                              </Button>
                            </PermissionGuard>
                            <PermissionGuard permission="rbac.reject">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => {
                                  setRejectModalReq(r);
                                  setRejectReason('');
                                }}
                              >
                                Reject
                              </Button>
                            </PermissionGuard>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>

        {rejectModalReq && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <h3 className="text-sm font-extrabold text-slate-900">Reject Request {rejectModalReq.requestRef}</h3>
              <input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder={t('admin:rbac.labels.reasonPlaceholder')}
                className="w-full text-xs border rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setRejectModalReq(null)}>
                  {t('admin:rbac.actions.cancel')}
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={!rejectReason.trim()}
                  onClick={async () => {
                    try {
                      await api.post(`/admin/rbac-management/access-requests/${rejectModalReq._id}/decision`, {
                        decision: 'rejected',
                        rejectionReason: rejectReason.trim(),
                      });
                      setRejectModalReq(null);
                      invalidateRbac();
                      onNotify(t('admin:rbac.messages.accessReqRejected'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Confirm Rejection
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // 10. SECURITY SETTINGS
  if (tab === 'rbac-security-settings') {
    const s = secDraft || secSettingsQ.data?.settings;
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-security-settings')}</h2>
          <p className="text-xs text-slate-500">{t('admin:rbac.security.subtitle')}</p>
        </div>

        <PermissionGuard permission="rbac.manage_security" showDeniedCard>
          {s && (
            <Card className="p-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.sessionExpiry')}</label>
                  <input
                    type="number"
                    min={1}
                    max={720}
                    value={s.sessionExpirationHours}
                    onChange={(e) => setSecDraft({ ...s, sessionExpirationHours: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.maxSessions')}</label>
                  <input
                    type="number"
                    min={1}
                    max={25}
                    value={s.maxActiveSessionsPerStaff}
                    onChange={(e) => setSecDraft({ ...s, maxActiveSessionsPerStaff: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.failedMax')}</label>
                  <input
                    type="number"
                    min={3}
                    max={20}
                    value={s.failedLoginMaxAttempts}
                    onChange={(e) => setSecDraft({ ...s, failedLoginMaxAttempts: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.lockoutMins')}</label>
                  <input
                    type="number"
                    min={5}
                    max={1440}
                    value={s.failedLoginLockoutMinutes}
                    onChange={(e) => setSecDraft({ ...s, failedLoginLockoutMinutes: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.inviteHours')}</label>
                  <input
                    type="number"
                    min={4}
                    max={168}
                    value={s.invitationExpiryHours}
                    onChange={(e) => setSecDraft({ ...s, invitationExpiryHours: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">{t('admin:rbac.security.minPassword')}</label>
                  <input
                    type="number"
                    min={6}
                    max={32}
                    value={s.minPasswordLength}
                    onChange={(e) => setSecDraft({ ...s, minPasswordLength: Number(e.target.value) })}
                    className="w-full mt-1 border rounded-lg px-3 py-2"
                  />
                </div>
              </div>

              <div className="flex flex-wrap gap-5 pt-2">
                <label className="flex items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(s.requireMfaForAdmins)}
                    onChange={(e) => setSecDraft({ ...s, requireMfaForAdmins: e.target.checked })}
                  />
                  {t('admin:rbac.security.requireMfa')}
                </label>
                <label className="flex items-center gap-2 font-semibold text-slate-700">
                  <input
                    type="checkbox"
                    checked={Boolean(s.requireReauthForSensitiveActions)}
                    onChange={(e) => setSecDraft({ ...s, requireReauthForSensitiveActions: e.target.checked })}
                  />
                  {t('admin:rbac.security.requireReauth')}
                </label>
              </div>

              <div>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={savingSec}
                  onClick={async () => {
                    try {
                      setSavingSec(true);
                      const res = await api.put('/admin/rbac-management/security-settings', {
                        sessionExpirationHours: Number(s.sessionExpirationHours),
                        maxActiveSessionsPerStaff: Number(s.maxActiveSessionsPerStaff),
                        failedLoginMaxAttempts: Number(s.failedLoginMaxAttempts),
                        failedLoginLockoutMinutes: Number(s.failedLoginLockoutMinutes),
                        autoDeactivateInactiveDays: Number(s.autoDeactivateInactiveDays || 90),
                        invitationExpiryHours: Number(s.invitationExpiryHours),
                        minPasswordLength: Number(s.minPasswordLength),
                        requireMfaForAdmins: Boolean(s.requireMfaForAdmins),
                        requireReauthForSensitiveActions: Boolean(s.requireReauthForSensitiveActions),
                        auditLogRetentionDays: Number(s.auditLogRetentionDays || 365),
                      });
                      setSecDraft(res.data.data.settings);
                      invalidateRbac();
                      onNotify(t('admin:rbac.messages.securitySaved'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    } finally {
                      setSavingSec(false);
                    }
                  }}
                >
                  <Save className="w-3.5 h-3.5 mr-1.5" />
                  {t('admin:rbac.actions.saveSecurity')}
                </Button>
              </div>
            </Card>
          )}
        </PermissionGuard>
      </div>
    );
  }

  // 11. ROLE ASSIGNMENT HISTORY
  if (tab === 'rbac-role-history') {
    const items = roleHistQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div>
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-role-history')}</h2>
          <p className="text-xs text-slate-500">{t('admin:rbac.roleHistory.subtitle')}</p>
        </div>

        <Card className="overflow-hidden">
          {items.length === 0 ? (
            <div className="p-8">
              <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.roleHistory')} />
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                    <th className="px-4 py-3">Staff</th>
                    <th className="px-4 py-3">Previous Role</th>
                    <th className="px-4 py-3">New Role</th>
                    <th className="px-4 py-3">Changed By</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Permissions (Before → After)</th>
                    <th className="px-4 py-3">Date</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((h: any) => (
                    <tr key={h._id}>
                      <td className="px-4 py-2.5 font-bold text-slate-900">{h.staffName} ({h.staffMobile})</td>
                      <td className="px-4 py-2.5"><Badge tone="slate">{h.previousRoleCode || 'None'}</Badge></td>
                      <td className="px-4 py-2.5"><Badge tone="blue">{h.newRoleCode}</Badge></td>
                      <td className="px-4 py-2.5">{h.changedByName}</td>
                      <td className="px-4 py-2.5 text-slate-600">{h.reason}</td>
                      <td className="px-4 py-2.5 font-semibold">{h.permissionsBefore?.length || 0} → {h.permissionsAfter?.length || 0}</td>
                      <td className="px-4 py-2.5 text-slate-500">{formatDateIST(h.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      </div>
    );
  }

  // 12. PERMISSION AUDIT LOGS
  const auditItems = auditLogsQ.data?.items || [];
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.rbac-audit-logs')}</h2>
        <p className="text-xs text-slate-500">{t('admin:rbac.audit.subtitle')}</p>
      </div>

      <Card className="overflow-hidden">
        {auditItems.length === 0 ? (
          <div className="p-8">
            <EmptyState title={t('admin:rbac.empty.title')} description={t('admin:rbac.empty.audit')} />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                  <th className="px-4 py-3">Audit Ref</th>
                  <th className="px-4 py-3">Actor</th>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Result</th>
                  <th className="px-4 py-3">Summary</th>
                  <th className="px-4 py-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {auditItems.map((a: any) => (
                  <tr key={a._id}>
                    <td className="px-4 py-2.5 font-mono font-bold text-slate-800">{a.auditRef}</td>
                    <td className="px-4 py-2.5">
                      <p className="font-semibold">{a.actorName}</p>
                      <p className="text-[10px] text-slate-400">{a.actorRole}</p>
                    </td>
                    <td className="px-4 py-2.5 font-mono text-[11px]">{a.action}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={a.result === 'success' ? 'green' : 'red'}>{a.result}</Badge>
                    </td>
                    <td className="px-4 py-2.5 text-slate-700">{a.summary}</td>
                    <td className="px-4 py-2.5 text-slate-500">{formatDateIST(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
