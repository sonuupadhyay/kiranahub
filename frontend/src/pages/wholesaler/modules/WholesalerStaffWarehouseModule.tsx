import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  ArrowRightLeft,
  Boxes,
  Building2,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  KeyRound,
  Lock,
  Plus,
  RefreshCw,
  Shield,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
  Warehouse,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { useLanguage } from '../../../hooks/useLanguage';

export type StaffWarehouseSubmenuMode =
  | 'staff_add'
  | 'staff_roles'
  | 'staff_permissions'
  | 'staff_warehouses'
  | 'staff_warehouse_inventory'
  | 'staff_warehouse_transfers'
  | 'staff_activity'
  | 'staff_access_control';

const SUBMENU_TABS: Array<{ id: StaffWarehouseSubmenuMode; en: string; hi: string }> = [
  { id: 'staff_add', en: 'Add & Manage Staff', hi: 'स्टाफ़ जोड़ें व प्रबंधन' },
  { id: 'staff_roles', en: 'Assign Roles', hi: 'भूमिकाएँ असाइन करें' },
  { id: 'staff_permissions', en: 'Manage Permissions', hi: 'अनुमतियाँ प्रबंधन' },
  { id: 'staff_warehouses', en: 'Multiple Warehouses', hi: 'मल्टी-गोदाम प्रबंधन' },
  { id: 'staff_warehouse_inventory', en: 'Warehouse Inventory', hi: 'गोदाम इन्वेंट्री' },
  { id: 'staff_warehouse_transfers', en: 'Warehouse Transfers', hi: 'गोदाम ट्रांसफ़र' },
  { id: 'staff_activity', en: 'Staff Activity', hi: 'स्टाफ़ गतिविधि' },
  { id: 'staff_access_control', en: 'Access Control', hi: 'एक्सेस नियंत्रण' },
];

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function fmtDate(d?: string | Date | null): string {
  if (!d) return '—';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime())
    ? '—'
    : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function WholesalerStaffWarehouseModule({
  mode,
  onNavigateTab,
  notify,
}: {
  mode: StaffWarehouseSubmenuMode;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [staffForm, setStaffForm] = useState({
    fullName: '',
    mobile: '',
    email: '',
    password: '',
    roleId: '',
    roleName: 'Operations Manager',
    permissions: ['view', 'manage_orders'] as string[],
    assignedWarehouseIds: [] as string[],
    restrictToAssignedWarehouses: false,
  });

  const [roleForm, setRoleForm] = useState({
    id: '',
    name: '',
    roleCode: '',
    description: '',
    permissions: ['view', 'create', 'edit'] as string[],
    restrictToAssignedWarehouses: false,
  });

  const [whForm, setWhForm] = useState({
    code: '',
    name: '',
    address: '',
    city: 'Bhopal',
    state: 'Madhya Pradesh',
    pincode: '462001',
    managerName: '',
    managerMobile: '',
    capacityUnits: '15000',
    isPrimary: false,
  });

  const [invFilter, setInvFilter] = useState({ warehouseId: 'all', search: '' });
  const [trfForm, setTrfForm] = useState({
    productId: '',
    sourceWarehouseId: '',
    destinationWarehouseId: '',
    requestedQty: '10',
    reason: '',
    immediateDispatch: true,
  });
  const [receiveDraft, setReceiveDraft] = useState<Record<string, string>>({});
  const [actFilter, setActFilter] = useState({ userId: '', search: '' });

  const { data: dashData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'dashboard'],
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/dashboard')).data.data,
  });

  const { data: staffData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'staff'],
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/staff')).data.data,
  });

  const { data: rolesData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'roles'],
    enabled: mode === 'staff_roles' || mode === 'staff_add' || mode === 'staff_permissions',
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/roles')).data.data,
  });

  const { data: warehouses = [] } = useQuery({
    queryKey: ['ws-staff-warehouse', 'warehouses'],
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/warehouses')).data.data,
  });

  const { data: whInvData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'inventory', invFilter.warehouseId, invFilter.search],
    enabled: mode === 'staff_warehouse_inventory' || mode === 'staff_warehouses',
    queryFn: async () => {
      const qs = new URLSearchParams({
        warehouseId: invFilter.warehouseId,
        search: invFilter.search,
      }).toString();
      return (await api.get(`/wholesalers/staff-warehouse/warehouse-inventory?${qs}`)).data.data;
    },
  });

  const { data: products = [] } = useQuery({
    queryKey: ['ws-erp-products'],
    enabled: mode === 'staff_warehouse_transfers',
    queryFn: async () => (await api.get('/wholesalers/erp/products')).data.data,
  });

  const { data: transfers = [] } = useQuery({
    queryKey: ['ws-staff-warehouse', 'transfers'],
    enabled: mode === 'staff_warehouse_transfers',
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/transfers')).data.data,
  });

  const { data: activityData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'activity', actFilter.userId, actFilter.search],
    enabled: mode === 'staff_activity',
    queryFn: async () => {
      const qs = new URLSearchParams({
        ...(actFilter.userId ? { userId: actFilter.userId } : {}),
        ...(actFilter.search ? { search: actFilter.search } : {}),
      }).toString();
      return (await api.get(`/wholesalers/staff-warehouse/activity?${qs}`)).data.data;
    },
  });

  const { data: accessData } = useQuery({
    queryKey: ['ws-staff-warehouse', 'access-control'],
    enabled: mode === 'staff_access_control' || mode === 'staff_permissions',
    queryFn: async () => (await api.get('/wholesalers/staff-warehouse/access-control')).data.data,
  });

  const allPerms: string[] = rolesData?.availablePermissions || staffData?.availablePermissions || [];
  const staffList = staffData?.staff || [];
  const rolesList = rolesData?.roles || [];
  const kpis = dashData?.kpis || {};

  const downloadBlob = async (urlPath: string, filename: string) => {
    try {
      const res = await fetch(`${api.defaults.baseURL}${urlPath}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error(`Export failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Live Summary KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { l: isHindi ? 'सक्रिय स्टाफ़' : 'Active Staff', v: `${kpis.activeStaff ?? 0} / ${kpis.totalStaff ?? 0}` },
          { l: isHindi ? 'कस्टम भूमिकाएँ' : 'Defined Roles', v: kpis.totalRoles ?? 0 },
          { l: isHindi ? 'सक्रिय गोदाम' : 'Active Warehouses', v: `${kpis.activeWarehouses ?? 0} / ${kpis.totalWarehouses ?? 0}` },
          { l: isHindi ? 'गोदाम स्टॉक इकाइयाँ' : 'Warehouse Stock Units', v: kpis.totalAllocatedUnits ?? 0 },
          { l: isHindi ? 'प्रक्रियाधीन ट्रांसफ़र' : 'Pending Transfers', v: kpis.pendingTransfers ?? 0 },
          { l: isHindi ? 'सक्रिय सेशन' : 'Active Team Sessions', v: kpis.activeSessions ?? 0 },
        ].map((card) => (
          <div key={card.l} className="p-3.5 rounded-2xl bg-white border border-slate-200/80 shadow-xs">
            <div className="text-[11px] font-bold text-slate-500 truncate">{card.l}</div>
            <div className="text-base font-black text-slate-900 mt-1">{card.v}</div>
          </div>
        ))}
      </div>

      {/* Submenu Navigation Strip */}
      <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs p-2.5 flex flex-wrap gap-1.5">
        {SUBMENU_TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => onNavigateTab(t.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
              mode === t.id
                ? 'bg-gradient-to-r from-blue-600 to-indigo-700 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {isHindi ? t.hi : t.en}
          </button>
        ))}
      </div>

      {/* ==================== 1. ADD & MANAGE STAFF ==================== */}
      {mode === 'staff_add' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/staff-warehouse/staff', staffForm);
                setStaffForm({
                  fullName: '',
                  mobile: '',
                  email: '',
                  password: '',
                  roleId: '',
                  roleName: 'Operations Manager',
                  permissions: ['view', 'manage_orders'],
                  assignedWarehouseIds: [],
                  restrictToAssignedWarehouses: false,
                });
                await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                notify(isHindi ? 'स्टाफ़ सदस्य जोड़ा व भूमिका असाइन की गई' : 'Staff member created and role assigned');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-4 text-xs"
          >
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <UserPlus className="w-5 h-5 text-blue-600" />
              {isHindi ? '+ नया स्टाफ़ सदस्य जोड़ें व गोदाम सौंपें' : '+ Add Team Member, Role & Warehouse Scope'}
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <input
                required
                placeholder={isHindi ? 'पूरा नाम *' : 'Full Name *'}
                value={staffForm.fullName}
                onChange={(e) => setStaffForm({ ...staffForm, fullName: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <input
                required
                maxLength={10}
                placeholder={isHindi ? '10-अंकीय मोबाइल *' : '10-Digit Mobile *'}
                value={staffForm.mobile}
                onChange={(e) => setStaffForm({ ...staffForm, mobile: e.target.value.replace(/\D/g, '') })}
                className="h-9 px-3 border rounded-xl font-mono"
              />
              <input
                type="email"
                placeholder={isHindi ? 'ईमेल (वैकल्पिक)' : 'Email (optional)'}
                value={staffForm.email}
                onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <input
                type="password"
                placeholder={isHindi ? 'प्रारंभिक पासवर्ड' : 'Initial Password (min 6)'}
                value={staffForm.password}
                onChange={(e) => setStaffForm({ ...staffForm, password: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <select
                value={staffForm.roleId}
                onChange={(e) => {
                  const chosen = rolesList.find((r: { _id: string }) => r._id === e.target.value);
                  setStaffForm({
                    ...staffForm,
                    roleId: e.target.value,
                    roleName: chosen?.name || 'Operations Manager',
                    permissions: chosen?.permissions || staffForm.permissions,
                    restrictToAssignedWarehouses: chosen?.restrictToAssignedWarehouses ?? staffForm.restrictToAssignedWarehouses,
                  });
                }}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="">{isHindi ? 'कस्टम / डिफ़ॉल्ट भूमिका चुनें' : 'Select Role Template'}</option>
                {rolesList.map((r: { _id: string; name: string }) => (
                  <option key={r._id} value={r._id}>{r.name}</option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <div className="font-bold text-slate-600">{isHindi ? 'अनुमतियाँ:' : 'Granular Permissions:'}</div>
              <div className="flex flex-wrap gap-2">
                {allPerms.map((p) => {
                  const active = staffForm.permissions.includes(p);
                  return (
                    <label key={p} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border cursor-pointer font-semibold">
                      <input
                        type="checkbox"
                        checked={active}
                        onChange={() =>
                          setStaffForm({
                            ...staffForm,
                            permissions: active ? staffForm.permissions.filter((x) => x !== p) : [...staffForm.permissions, p],
                          })
                        }
                      />
                      {p}
                    </label>
                  );
                })}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border space-y-2">
              <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={staffForm.restrictToAssignedWarehouses}
                  onChange={(e) => setStaffForm({ ...staffForm, restrictToAssignedWarehouses: e.target.checked })}
                />
                {isHindi ? 'केवल चयनित गोदामों तक पहुँच सीमित करें (Warehouse Access Control)' : 'Restrict access strictly to assigned warehouse(s)'}
              </label>
              {staffForm.restrictToAssignedWarehouses && (
                <div className="flex flex-wrap gap-2">
                  {warehouses.map((w: { _id: string; code: string; name: string }) => {
                    const checked = staffForm.assignedWarehouseIds.includes(w._id);
                    return (
                      <label key={w._id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setStaffForm({
                              ...staffForm,
                              assignedWarehouseIds: checked
                                ? staffForm.assignedWarehouseIds.filter((id) => id !== w._id)
                                : [...staffForm.assignedWarehouseIds, w._id],
                            })
                          }
                        />
                        <b>{w.code}</b> · {w.name}
                      </label>
                    );
                  })}
                </div>
              )}
            </div>

            <button type="submit" className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold inline-flex items-center gap-1.5">
              <Plus className="w-4 h-4" /> {isHindi ? 'स्टाफ़ सहेजें' : 'Add Staff Member'}
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-2.5 text-xs">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <Users className="w-4 h-4 text-blue-600" />
              {isHindi ? 'टीम सदस्य निर्देशिका' : 'Staff Directory'} ({staffList.length})
            </h3>
            {staffList.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'अभी तक कोई स्टाफ़ सदस्य नहीं जोड़ा गया।' : 'No staff members added yet.'}</p>
            ) : (
              staffList.map((s: { _id: string; staffCode?: string; fullName: string; mobile: string; roleName: string; permissions: string[]; restrictToAssignedWarehouses?: boolean; assignedWarehouseIds?: string[]; isActive: boolean }) => (
                <div key={s._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <span className="font-mono font-bold text-blue-700 mr-1.5">{s.staffCode || 'STAFF'}</span>
                    <b>{s.fullName}</b> (+91 {s.mobile}) ·{' '}
                    <span className="px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 font-bold border border-indigo-200">
                      {s.roleName}
                    </span>
                    {s.restrictToAssignedWarehouses && (
                      <span className="ml-2 px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-bold border border-amber-200">
                        Scoped ({(s.assignedWarehouseIds || []).length} WH)
                      </span>
                    )}
                    <div className="text-[11px] text-slate-500 mt-1">{(s.permissions || []).join(', ')}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, { isActive: !s.isActive });
                          await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                          notify(s.isActive ? 'Staff deactivated & sessions revoked' : 'Staff reactivated');
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                      className={`px-3 py-1 rounded-lg font-bold border ${
                        s.isActive ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      }`}
                    >
                      {s.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : isHindi ? 'सक्रिय करें' : 'Activate'}
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== 2. ASSIGN & MANAGE ROLES ==================== */}
      {mode === 'staff_roles' && (
        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                if (roleForm.id) {
                  await api.patch(`/wholesalers/staff-warehouse/roles/${roleForm.id}`, {
                    name: roleForm.name,
                    description: roleForm.description,
                    permissions: roleForm.permissions,
                    restrictToAssignedWarehouses: roleForm.restrictToAssignedWarehouses,
                    syncAssignedStaff: true,
                  });
                  notify(isHindi ? 'भूमिका अपडेट व सिंक की गई' : 'Role updated and synced across assigned staff');
                } else {
                  await api.post('/wholesalers/staff-warehouse/roles', roleForm);
                  notify(isHindi ? 'नई भूमिका बनाई गई' : 'Custom role created');
                }
                setRoleForm({ id: '', name: '', roleCode: '', description: '', permissions: ['view'], restrictToAssignedWarehouses: false });
                await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3"
          >
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Shield className="w-5 h-5 text-blue-600" />
              {isHindi ? 'भूमिकाएँ बनाएँ व संपादित करें (RBAC Roles)' : 'Create & Configure Wholesaler Staff Roles'}
            </h2>
            <div className="grid sm:grid-cols-3 gap-3">
              <input
                required
                placeholder={isHindi ? 'भूमिका नाम *' : 'Role Name *'}
                value={roleForm.name}
                onChange={(e) => setRoleForm({ ...roleForm, name: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              {!roleForm.id && (
                <input
                  placeholder={isHindi ? 'रोल कोड (वैकल्पिक)' : 'Role Code (optional)'}
                  value={roleForm.roleCode}
                  onChange={(e) => setRoleForm({ ...roleForm, roleCode: e.target.value.toUpperCase() })}
                  className="h-9 px-3 border rounded-xl font-mono uppercase"
                />
              )}
              <input
                placeholder={isHindi ? 'विवरण' : 'Description'}
                value={roleForm.description}
                onChange={(e) => setRoleForm({ ...roleForm, description: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {allPerms.map((p) => {
                const checked = roleForm.permissions.includes(p);
                return (
                  <label key={p} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border cursor-pointer font-semibold">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() =>
                        setRoleForm({
                          ...roleForm,
                          permissions: checked ? roleForm.permissions.filter((x) => x !== p) : [...roleForm.permissions, p],
                        })
                      }
                    />
                    {p}
                  </label>
                );
              })}
            </div>
            <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={roleForm.restrictToAssignedWarehouses}
                onChange={(e) => setRoleForm({ ...roleForm, restrictToAssignedWarehouses: e.target.checked })}
              />
              {isHindi ? 'इस भूमिका के लिए गोदाम-स्तरीय सीमा लागू करें' : 'Enforce warehouse-level scoping for staff in this role'}
            </label>
            <div className="flex gap-2">
              <button type="submit" className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold">
                {roleForm.id ? (isHindi ? 'भूमिका अपडेट करें' : 'Update & Sync Role') : isHindi ? '+ भूमिका बनाएँ' : '+ Create Role'}
              </button>
              {roleForm.id && (
                <button
                  type="button"
                  onClick={() => setRoleForm({ id: '', name: '', roleCode: '', description: '', permissions: ['view'], restrictToAssignedWarehouses: false })}
                  className="h-9 px-3 rounded-xl border font-bold"
                >
                  {isHindi ? 'रद्द करें' : 'Cancel Edit'}
                </button>
              )}
            </div>
          </form>

          <div className="grid sm:grid-cols-2 gap-3">
            {rolesList.map((r: { _id: string; roleCode: string; name: string; description?: string; permissions: string[]; isSystemPreset: boolean; restrictToAssignedWarehouses: boolean; staffCount?: number }) => (
              <div key={r._id} className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700 text-[11px]">{r.roleCode}</span>
                    <h3 className="text-sm font-black text-slate-900">{r.name}</h3>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-slate-100 font-bold text-[11px]">
                    {r.staffCount ?? 0} {isHindi ? 'सदस्य' : 'Staff'}
                  </span>
                </div>
                {r.description && <p className="text-slate-500">{r.description}</p>}
                <div className="flex flex-wrap gap-1">
                  {r.permissions.map((p) => (
                    <span key={p} className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-semibold border border-blue-100">
                      {p}
                    </span>
                  ))}
                </div>
                <div className="flex gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() =>
                      setRoleForm({
                        id: r._id,
                        name: r.name,
                        roleCode: r.roleCode,
                        description: r.description || '',
                        permissions: r.permissions,
                        restrictToAssignedWarehouses: Boolean(r.restrictToAssignedWarehouses),
                      })
                    }
                    className="px-2.5 py-1 rounded-lg border font-bold"
                  >
                    {isHindi ? 'संपादित करें' : 'Edit'}
                  </button>
                  {!r.isSystemPreset && (
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await api.delete(`/wholesalers/staff-warehouse/roles/${r._id}`);
                          await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                          notify('Role deleted');
                        } catch (err) {
                          notify(getApiError(err));
                        }
                      }}
                      className="px-2.5 py-1 rounded-lg border border-rose-200 text-rose-600 font-bold inline-flex items-center gap-1"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> {isHindi ? 'हटाएँ' : 'Delete'}
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== 3. MANAGE PERMISSIONS MATRIX ==================== */}
      {mode === 'staff_permissions' && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3 text-xs">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <KeyRound className="w-5 h-5 text-blue-600" />
            {isHindi ? 'स्टाफ़ अनुमति मैट्रिक्स (लाइव टॉगल)' : 'Granular Staff Permissions Matrix'}
          </h2>
          {staffList.length === 0 ? (
            <p className="text-slate-500">{isHindi ? 'अनुमतियाँ प्रबंधित करने के लिए पहले स्टाफ़ जोड़ें।' : 'Add a team member first to configure matrix permissions.'}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b text-[10px] uppercase font-black text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">{isHindi ? 'स्टाफ़ सदस्य' : 'Staff Member'}</th>
                    <th className="px-3 py-2.5">{isHindi ? 'भूमिका' : 'Role'}</th>
                    {allPerms.map((p) => (
                      <th key={p} className="px-2 py-2.5 text-center">{p}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {staffList.map((s: { _id: string; fullName: string; roleName: string; permissions: string[] }) => (
                    <tr key={s._id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-bold text-slate-900">{s.fullName}</td>
                      <td className="px-3 py-2.5">
                        <select
                          value=""
                          onChange={async (e) => {
                            if (!e.target.value) return;
                            try {
                              await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, { roleId: e.target.value });
                              await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                              notify(`Assigned new role to ${s.fullName}`);
                            } catch (err) {
                              notify(getApiError(err));
                            }
                          }}
                          className="h-7 px-2 border rounded-lg bg-white text-[11px]"
                        >
                          <option value="">{s.roleName}</option>
                          {rolesList.map((r: { _id: string; name: string }) => (
                            <option key={r._id} value={r._id}>{r.name}</option>
                          ))}
                        </select>
                      </td>
                      {allPerms.map((p) => {
                        const has = (s.permissions || []).includes(p);
                        return (
                          <td key={p} className="px-2 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={has}
                              onChange={async () => {
                                const next = has
                                  ? s.permissions.filter((x) => x !== p)
                                  : [...(s.permissions || []), p];
                                if (next.length === 0) {
                                  notify('At least one permission is required');
                                  return;
                                }
                                try {
                                  await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, { permissions: next });
                                  await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                                } catch (err) {
                                  notify(getApiError(err));
                                }
                              }}
                            />
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* ==================== 4. MULTIPLE WAREHOUSES ==================== */}
      {mode === 'staff_warehouses' && (
        <div className="space-y-4">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/staff-warehouse/warehouses', {
                  ...whForm,
                  capacityUnits: Number(whForm.capacityUnits || 10000),
                });
                setWhForm({ code: '', name: '', address: '', city: 'Bhopal', state: 'Madhya Pradesh', pincode: '462001', managerName: '', managerMobile: '', capacityUnits: '15000', isPrimary: false });
                await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                notify(isHindi ? 'गोदाम जोड़ा गया' : 'Warehouse location saved');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3 text-xs"
          >
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Warehouse className="w-5 h-5 text-blue-600" />
              {isHindi ? '+ नया गोदाम / डिपो जोड़ें' : '+ Add New Warehouse / Distribution Center'}
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <input required placeholder={isHindi ? 'गोदाम कोड (उदा. BPL-02)' : 'Code (e.g. BPL-02)'} value={whForm.code} onChange={(e) => setWhForm({ ...whForm, code: e.target.value })} className="h-9 px-3 border rounded-xl font-mono uppercase" />
              <input required placeholder={isHindi ? 'गोदाम नाम' : 'Warehouse Name *'} value={whForm.name} onChange={(e) => setWhForm({ ...whForm, name: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required placeholder={isHindi ? 'पूरा पता *' : 'Full Street Address *'} value={whForm.address} onChange={(e) => setWhForm({ ...whForm, address: e.target.value })} className="h-9 px-3 border rounded-xl sm:col-span-2" />
              <input required placeholder={isHindi ? 'शहर' : 'City'} value={whForm.city} onChange={(e) => setWhForm({ ...whForm, city: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input required maxLength={6} placeholder="PIN Code *" value={whForm.pincode} onChange={(e) => setWhForm({ ...whForm, pincode: e.target.value.replace(/\D/g, '') })} className="h-9 px-3 border rounded-xl font-mono" />
              <input placeholder={isHindi ? 'गोदाम प्रबंधक' : 'Manager Name'} value={whForm.managerName} onChange={(e) => setWhForm({ ...whForm, managerName: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input type="number" placeholder={isHindi ? 'क्षमता (इकाइयाँ)' : 'Capacity Units'} value={whForm.capacityUnits} onChange={(e) => setWhForm({ ...whForm, capacityUnits: e.target.value })} className="h-9 px-3 border rounded-xl" />
            </div>
            <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
              <input type="checkbox" checked={whForm.isPrimary} onChange={(e) => setWhForm({ ...whForm, isPrimary: e.target.checked })} />
              {isHindi ? 'प्राथमिक गोदाम के रूप में सेट करें' : 'Set as Primary Warehouse'}
            </label>
            <button type="submit" className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold">
              {isHindi ? '+ गोदाम सहेजें' : '+ Save Warehouse'}
            </button>
          </form>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4 text-xs">
            {(whInvData?.warehouses || warehouses).map((w: { _id: string; code: string; name: string; address: string; city: string; pincode: string; managerName?: string; capacityUnits: number; utilizedUnits?: number; utilizationPct?: number; isPrimary: boolean; isActive: boolean }) => (
              <div key={w._id} className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs space-y-2.5">
                <div className="flex justify-between items-center gap-2">
                  <span className="px-2.5 py-0.5 rounded-lg bg-blue-50 text-blue-700 font-mono font-bold border border-blue-200">{w.code}</span>
                  <div className="flex gap-1.5">
                    {w.isPrimary && <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-bold border border-amber-200">{isHindi ? 'मुख्य' : 'Primary'}</span>}
                    <span className={`px-2 py-0.5 rounded-full font-bold border ${w.isActive ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600'}`}>
                      {w.isActive ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
                <h3 className="text-sm font-black text-slate-900">{w.name}</h3>
                <p className="text-slate-600">{w.address}, {w.city} - {w.pincode}</p>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-bold">
                    <span>{isHindi ? 'उपयोग:' : 'Utilization:'} {w.utilizedUnits ?? 0} / {w.capacityUnits}</span>
                    <span>{w.utilizationPct ?? 0}%</span>
                  </div>
                  <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                    <div className="h-full bg-blue-600" style={{ width: `${Math.min(100, w.utilizationPct ?? 0)}%` }} />
                  </div>
                </div>
                <div className="flex gap-2 pt-1">
                  {!w.isPrimary && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.patch(`/wholesalers/staff-warehouse/warehouses/${w._id}`, { isPrimary: true });
                        await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                      }}
                      className="px-2.5 py-1 rounded-lg border font-bold"
                    >
                      {isHindi ? 'मुख्य बनाएँ' : 'Make Primary'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={async () => {
                      await api.patch(`/wholesalers/staff-warehouse/warehouses/${w._id}`, { isActive: !w.isActive });
                      await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                    }}
                    className="px-2.5 py-1 rounded-lg border font-bold"
                  >
                    {w.isActive ? (isHindi ? 'निष्क्रिय करें' : 'Deactivate') : isHindi ? 'सक्रिय करें' : 'Activate'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== 5. WAREHOUSE INVENTORY ==================== */}
      {mode === 'staff_warehouse_inventory' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs flex flex-wrap justify-between items-center gap-3">
            <div className="flex flex-wrap gap-2 items-center">
              <Boxes className="w-5 h-5 text-blue-600" />
              <select
                value={invFilter.warehouseId}
                onChange={(e) => setInvFilter({ ...invFilter, warehouseId: e.target.value })}
                className="h-9 px-3 border rounded-xl bg-white font-bold"
              >
                <option value="all">{isHindi ? 'सभी गोदाम' : 'All Assigned Warehouses'}</option>
                {warehouses.map((w: { _id: string; code: string; name: string }) => (
                  <option key={w._id} value={w._id}>{w.code} — {w.name}</option>
                ))}
              </select>
              <input
                placeholder={isHindi ? 'उत्पाद या SKU खोजें...' : 'Search SKU or product...'}
                value={invFilter.search}
                onChange={(e) => setInvFilter({ ...invFilter, search: e.target.value })}
                className="h-9 px-3 border rounded-xl w-52"
              />
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => downloadBlob(`/wholesalers/staff-warehouse/warehouse-inventory?warehouseId=${invFilter.warehouseId}&export=csv`, 'warehouse-inventory.csv')}
                className="h-9 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold inline-flex items-center gap-1"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
              <button
                type="button"
                onClick={() => downloadBlob(`/wholesalers/staff-warehouse/warehouse-inventory?warehouseId=${invFilter.warehouseId}&export=xlsx`, 'warehouse-inventory.xlsx')}
                className="h-9 px-3 rounded-xl bg-blue-50 border border-blue-200 text-blue-700 font-bold inline-flex items-center gap-1"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
              </button>
            </div>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs overflow-x-auto">
            {!(whInvData?.items || []).length ? (
              <div className="p-8 text-center font-bold text-slate-500">{isHindi ? 'चयनित गोदाम में कोई स्टॉक रिकॉर्ड नहीं।' : 'No warehouse stock entries found.'}</div>
            ) : (
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b text-[10px] uppercase font-black text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5">{isHindi ? 'गोदाम' : 'Warehouse'}</th>
                    <th className="px-3 py-2.5">{isHindi ? 'उत्पाद' : 'Product'}</th>
                    <th className="px-3 py-2.5">SKU</th>
                    <th className="px-3 py-2.5">{isHindi ? 'मात्रा' : 'Stock Qty'}</th>
                    <th className="px-3 py-2.5">{isHindi ? 'बैच' : 'Batches'}</th>
                    <th className="px-3 py-2.5">{isHindi ? 'मूल्य' : 'Valuation'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(whInvData.items as Array<{ warehouseCode: string; warehouseName: string; productName: string; sku: string; unit: string; qty: number; batchCount: number; stockValuePaise: number; isLowStock: boolean }>).map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-bold">{row.warehouseCode} · {row.warehouseName}</td>
                      <td className="px-3 py-2.5 font-semibold">{row.productName}</td>
                      <td className="px-3 py-2.5 font-mono text-slate-600">{row.sku}</td>
                      <td className="px-3 py-2.5 font-black">
                        {row.qty} {row.unit}
                        {row.isLowStock && <span className="ml-1.5 text-[10px] text-rose-600">(LOW)</span>}
                      </td>
                      <td className="px-3 py-2.5">{row.batchCount}</td>
                      <td className="px-3 py-2.5 font-bold text-blue-700">{fmtInr(row.stockValuePaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* ==================== 6. WAREHOUSE TRANSFERS ==================== */}
      {mode === 'staff_warehouse_transfers' && (
        <div className="space-y-4 text-xs">
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.post('/wholesalers/staff-warehouse/transfers', {
                  productId: trfForm.productId || products[0]?._id,
                  sourceWarehouseId: trfForm.sourceWarehouseId || warehouses[0]?._id,
                  destinationWarehouseId: trfForm.destinationWarehouseId || warehouses[1]?._id || warehouses[0]?._id,
                  requestedQty: Number(trfForm.requestedQty || 1),
                  reason: trfForm.reason || undefined,
                  immediateDispatch: trfForm.immediateDispatch,
                });
                await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                notify(isHindi ? 'गोदाम स्टॉक ट्रांसफ़र दर्ज किया गया' : 'Warehouse stock transfer created');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3"
          >
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-blue-600" />
              {isHindi ? 'अंतर-गोदाम स्टॉक ट्रांसफ़र (ऑडिट सहित)' : 'Create Inter-Warehouse Stock Transfer'}
            </h2>
            <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <select
                value={trfForm.productId || products[0]?._id || ''}
                onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                {products.map((p: { _id: string; name: string; sku: string }) => (
                  <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
                ))}
              </select>
              <select
                value={trfForm.sourceWarehouseId || warehouses[0]?._id || ''}
                onChange={(e) => setTrfForm({ ...trfForm, sourceWarehouseId: e.target.value })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                {warehouses.map((w: { _id: string; code: string; name: string }) => (
                  <option key={w._id} value={w._id}>From: {w.code} — {w.name}</option>
                ))}
              </select>
              <select
                value={trfForm.destinationWarehouseId || warehouses[1]?._id || warehouses[0]?._id || ''}
                onChange={(e) => setTrfForm({ ...trfForm, destinationWarehouseId: e.target.value })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                {warehouses.map((w: { _id: string; code: string; name: string }) => (
                  <option key={w._id} value={w._id}>To: {w.code} — {w.name}</option>
                ))}
              </select>
              <input
                required
                type="number"
                min={1}
                value={trfForm.requestedQty}
                onChange={(e) => setTrfForm({ ...trfForm, requestedQty: e.target.value })}
                className="h-9 px-3 border rounded-xl"
                placeholder="Qty"
              />
              <input
                placeholder={isHindi ? 'कारण / टिप्पणी' : 'Transfer Reason'}
                value={trfForm.reason}
                onChange={(e) => setTrfForm({ ...trfForm, reason: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
            </div>
            <label className="flex items-center gap-2 font-bold text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={trfForm.immediateDispatch}
                onChange={(e) => setTrfForm({ ...trfForm, immediateDispatch: e.target.checked })}
              />
              {isHindi ? 'बनाते ही स्रोत गोदाम से डिस्पैच करें' : 'Dispatch immediately from source warehouse'}
            </label>
            <button type="submit" className="h-9 px-4 rounded-xl bg-blue-600 text-white font-bold">
              {isHindi ? 'ट्रांसफ़र शुरू करें' : 'Initiate Transfer'}
            </button>
          </form>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-2.5">
            {transfers.length === 0 ? (
              <p className="text-slate-500">{isHindi ? 'कोई गोदाम ट्रांसफ़र नहीं मिला।' : 'No warehouse transfers recorded yet.'}</p>
            ) : (
              transfers.map((trf: { _id: string; transferId: string; status: string; requestedQty: number; dispatchedQty?: number; receivedQty?: number; productId?: { name?: string }; sourceWarehouseId?: { name?: string; code?: string }; destinationWarehouseId?: { name?: string; code?: string } }) => (
                <div key={trf._id} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-3">
                  <div>
                    <span className="font-mono font-bold text-blue-700 mr-1.5">{trf.transferId}</span>
                    <b>{trf.productId?.name || 'SKU'}</b> · {trf.sourceWarehouseId?.code || 'SRC'} → {trf.destinationWarehouseId?.code || 'DST'} ·{' '}
                    Qty: <b>{trf.requestedQty}</b> · Status: <b className="uppercase">{trf.status}</b>
                  </div>
                  <div className="flex flex-wrap gap-2 items-center">
                    {trf.status === 'approved' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await api.post(`/wholesalers/staff-warehouse/transfers/${trf._id}/dispatch`);
                          await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                          notify(`Dispatched ${trf.transferId}`);
                        }}
                        className="px-3 py-1 rounded-lg bg-amber-600 text-white font-bold"
                      >
                        {isHindi ? 'डिस्पैच करें' : 'Dispatch'}
                      </button>
                    )}
                    {(trf.status === 'dispatched' || trf.status === 'in_transit') && (
                      <>
                        <input
                          type="number"
                          min={0}
                          placeholder="Recv Qty"
                          value={receiveDraft[trf._id] ?? String(trf.dispatchedQty || trf.requestedQty)}
                          onChange={(e) => setReceiveDraft({ ...receiveDraft, [trf._id]: e.target.value })}
                          className="h-8 w-20 px-2 border rounded-lg"
                        />
                        <button
                          type="button"
                          onClick={async () => {
                            await api.post(`/wholesalers/staff-warehouse/transfers/${trf._id}/receive`, {
                              receivedQty: Number(receiveDraft[trf._id] ?? trf.dispatchedQty ?? trf.requestedQty),
                            });
                            await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                            notify(`Received ${trf.transferId}`);
                          }}
                          className="px-3 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                        >
                          {isHindi ? 'प्राप्ति दर्ज करें' : 'Confirm Receipt'}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== 7. STAFF ACTIVITY LOGS ==================== */}
      {mode === 'staff_activity' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 shadow-xs flex flex-wrap justify-between items-center gap-2">
            <div className="flex flex-wrap gap-2 items-center">
              <Activity className="w-5 h-5 text-blue-600" />
              <select
                value={actFilter.userId}
                onChange={(e) => setActFilter({ ...actFilter, userId: e.target.value })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="">{isHindi ? 'सभी टीम सदस्य' : 'All Team Members'}</option>
                {(activityData?.teamMembers || staffList).map((m: { userId: string; fullName: string }) => (
                  <option key={m.userId} value={m.userId}>{m.fullName}</option>
                ))}
              </select>
              <input
                placeholder={isHindi ? 'गतिविधि या संसाधन खोजें...' : 'Filter action, actor, or resource...'}
                value={actFilter.search}
                onChange={(e) => setActFilter({ ...actFilter, search: e.target.value })}
                className="h-9 px-3 border rounded-xl w-56"
              />
            </div>
            <button
              type="button"
              onClick={() => downloadBlob(`/wholesalers/staff-warehouse/activity?export=csv`, 'wholesaler-staff-activity.csv')}
              className="h-9 px-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 font-bold inline-flex items-center gap-1"
            >
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-2">
            {!(activityData?.events || []).length ? (
              <p className="text-slate-500">{isHindi ? 'कोई गतिविधि लॉग नहीं मिला।' : 'No matching staff activity events found.'}</p>
            ) : (
              (activityData.events as Array<{ _id: string; source: string; actorName: string; action: string; resource: string; summary: string; timestamp: string }>).map((ev) => (
                <div key={ev._id} className="p-2.5 rounded-xl bg-slate-50 border flex flex-wrap justify-between items-center gap-2">
                  <div>
                    <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-mono text-[10px] font-bold uppercase mr-2">
                      {ev.source}
                    </span>
                    <b>{ev.actorName}</b> · <span className="font-bold text-slate-900">{ev.action}</span>{' '}
                    {ev.resource && <span className="text-slate-600">({ev.resource})</span>}
                    <div className="text-[11px] text-slate-500 mt-0.5">{ev.summary}</div>
                  </div>
                  <span className="text-slate-400">{fmtDate(ev.timestamp)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ==================== 8. ACCESS CONTROL & SESSION SECURITY ==================== */}
      {mode === 'staff_access_control' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-3">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Lock className="w-5 h-5 text-blue-600" />
              {isHindi ? 'गोदाम-वार एक्सेस नियंत्रण और टीम स्थिति' : 'Warehouse Access Restrictions & Account Control'}
            </h2>
            {!(accessData?.staff || staffList).length ? (
              <p className="text-slate-500">{isHindi ? 'कोई स्टाफ़ सदस्य कॉन्फ़िगर नहीं है।' : 'No team accounts to manage.'}</p>
            ) : (
              (accessData?.staff || staffList).map((s: { _id: string; fullName: string; roleName: string; isActive: boolean; restrictToAssignedWarehouses?: boolean; assignedWarehouseIds?: string[] }) => (
                <div key={s._id} className="p-3 rounded-xl border space-y-2">
                  <div className="flex flex-wrap justify-between items-center gap-2">
                    <div>
                      <b>{s.fullName}</b> · <span className="text-indigo-700 font-bold">{s.roleName}</span> ·{' '}
                      <span className={s.isActive ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                        {s.isActive ? 'ACTIVE' : 'REVOKED'}
                      </span>
                    </div>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, {
                            restrictToAssignedWarehouses: !s.restrictToAssignedWarehouses,
                          });
                          await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                        }}
                        className="px-2.5 py-1 rounded-lg border font-bold"
                      >
                        {s.restrictToAssignedWarehouses
                          ? (isHindi ? 'सभी गोदाम खोलें' : 'Unlock All Warehouses')
                          : isHindi ? 'चयनित गोदामों तक सीमित करें' : 'Scope to Selected Warehouses'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, { isActive: !s.isActive });
                          await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                          notify(s.isActive ? 'Account suspended & tokens revoked' : 'Account reactivated');
                        }}
                        className={`px-2.5 py-1 rounded-lg font-bold border ${
                          s.isActive ? 'border-rose-200 text-rose-700 bg-rose-50' : 'border-emerald-200 text-emerald-700 bg-emerald-50'
                        }`}
                      >
                        {s.isActive ? (isHindi ? 'एक्सेस रद्द करें' : 'Revoke Access') : isHindi ? 'पुनः सक्रिय करें' : 'Restore Access'}
                      </button>
                    </div>
                  </div>
                  {s.restrictToAssignedWarehouses && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      {warehouses.map((w: { _id: string; code: string; name: string }) => {
                        const assigned = (s.assignedWarehouseIds || []).map(String).includes(w._id);
                        return (
                          <label key={w._id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-slate-50 border cursor-pointer">
                            <input
                              type="checkbox"
                              checked={assigned}
                              onChange={async () => {
                                const nextIds = assigned
                                  ? (s.assignedWarehouseIds || []).map(String).filter((id) => id !== w._id)
                                  : [...(s.assignedWarehouseIds || []).map(String), w._id];
                                await api.patch(`/wholesalers/staff-warehouse/staff/${s._id}`, { assignedWarehouseIds: nextIds });
                                await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse'] });
                              }}
                            />
                            <Building2 className="w-3 h-3 text-slate-500" /> {w.code}
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="bg-white rounded-2xl border border-slate-200/80 p-5 shadow-xs space-y-2.5">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 text-amber-600" />
                {isHindi ? 'सक्रिय टीम लॉगिन सेशन (इंस्टेंट रिवोकेशन)' : 'Live Team Login Sessions & Instant Revocation'}
              </h3>
              <button
                type="button"
                onClick={() => qc.invalidateQueries({ queryKey: ['ws-staff-warehouse', 'access-control'] })}
                className="px-2.5 py-1 rounded-lg border font-bold inline-flex items-center gap-1"
              >
                <RefreshCw className="w-3.5 h-3.5" /> {isHindi ? 'रीफ़्रेश' : 'Refresh'}
              </button>
            </div>
            {(accessData?.sessions || []).map((sess: { _id: string; userId?: { fullName?: string; mobile?: string }; ipAddress?: string; deviceLabel?: string; revokedAt?: string; createdAt: string }) => (
              <div key={sess._id} className="p-2.5 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <b>{sess.userId?.fullName || 'Member'}</b> (+91 {sess.userId?.mobile || '—'}) ·{' '}
                  <span className="text-slate-500">{sess.deviceLabel || 'Browser'} · IP {sess.ipAddress || 'unknown'}</span>
                  <div className="text-[11px] text-slate-400">Started: {fmtDate(sess.createdAt)}</div>
                </div>
                {sess.revokedAt ? (
                  <span className="inline-flex items-center gap-1 text-slate-500 font-bold">
                    <CheckCircle2 className="w-3.5 h-3.5 text-slate-400" /> Revoked {fmtDate(sess.revokedAt)}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.post(`/wholesalers/staff-warehouse/access-control/sessions/${sess._id}/revoke`);
                      await qc.invalidateQueries({ queryKey: ['ws-staff-warehouse', 'access-control'] });
                      notify('Session terminated immediately');
                    }}
                    className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-bold"
                  >
                    {isHindi ? 'सेशन समाप्त करें' : 'Force Logout'}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
