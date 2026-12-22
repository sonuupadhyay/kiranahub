import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  Bell,
  Building2,
  CheckCircle2,
  Coins,
  CreditCard,
  DatabaseBackup,
  Globe,
  KeyRound,
  Lock,
  MapPin,
  Palette,
  Percent,
  PlugZap,
  RefreshCcw,
  Save,
  Settings,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { usePermissions } from '../../utils/rbac';
import { formatDateIST } from '../../utils/format';

export const SYSTEM_SETTINGS_TABS = new Set([
  'sys-profile',
  'sys-general',
  'sys-branding',
  'sys-currency',
  'sys-tax',
  'sys-payment-gateways',
  'sys-api-integrations',
  'sys-pincodes',
  'sys-cities',
  'sys-security',
  'sys-audit-logs',
  'sys-backup',
  'sys-notifications',
]);

const TAB_TO_CONFIG_SECTION: Record<string, string> = {
  'sys-general': 'general',
  'sys-branding': 'branding',
  'sys-currency': 'currency',
  'sys-tax': 'tax',
  'sys-payment-gateways': 'payment_gateways',
  'sys-api-integrations': 'api_integrations',
  'sys-security': 'security',
  'sys-backup': 'backup',
  'sys-notifications': 'notifications',
};

export function AdminSystemSettings({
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

  const [profileForm, setProfileForm] = useState({ fullName: '', email: '', preferredLanguage: 'en' as 'en' | 'hi' });
  const [pwdForm, setPwdForm] = useState({ currentPassword: '', newPassword: '' });
  const [sectionDraft, setSectionDraft] = useState<Record<string, any>>({});
  const [auditSearch, setAuditSearch] = useState('');
  const [locSearch, setLocSearch] = useState('');
  const [diagResult, setDiagResult] = useState<any | null>(null);

  const configSection = TAB_TO_CONFIG_SECTION[tab];

  const profileQ = useQuery({
    queryKey: ['admin-sys-settings', 'profile'],
    enabled: tab === 'sys-profile',
    queryFn: async () => (await api.get('/admin/system-settings/profile')).data.data,
  });

  useEffect(() => {
    const p = profileQ.data?.profile;
    if (p) {
      setProfileForm({
        fullName: p.fullName || '',
        email: p.email || '',
        preferredLanguage: p.preferredLanguage === 'hi' ? 'hi' : 'en',
      });
    }
  }, [profileQ.data]);

  const configQ = useQuery({
    queryKey: ['admin-sys-settings', 'config', configSection],
    enabled: Boolean(configSection),
    queryFn: async () => (await api.get(`/admin/system-settings/config/${configSection}`)).data.data,
  });

  useEffect(() => {
    if (configQ.data?.config) {
      setSectionDraft(configQ.data.config);
    }
  }, [configQ.data]);

  const allConfigQ = useQuery({
    queryKey: ['admin-sys-settings', 'all-config'],
    enabled: tab === 'sys-backup',
    queryFn: async () => (await api.get('/admin/system-settings/config/all')).data.data,
  });

  const pincodesQ = useQuery({
    queryKey: ['admin-sys-settings', 'pincodes', locSearch],
    enabled: tab === 'sys-pincodes',
    queryFn: async () =>
      (await api.get('/admin/locations/pincodes', { params: { search: locSearch.trim() || undefined, limit: 50 } })).data.data,
  });

  const citiesQ = useQuery({
    queryKey: ['admin-sys-settings', 'cities', locSearch],
    enabled: tab === 'sys-cities',
    queryFn: async () =>
      (await api.get('/admin/locations/cities', { params: { search: locSearch.trim() || undefined } })).data.data,
  });

  const auditQ = useQuery({
    queryKey: ['admin-sys-settings', 'audit-logs', auditSearch],
    enabled: tab === 'sys-audit-logs',
    queryFn: async () =>
      (
        await api.get('/admin/system-settings/audit-logs', {
          params: { action: auditSearch.trim() || undefined, limit: 80 },
        })
      ).data.data,
  });

  const saveConfig = async () => {
    if (!configSection) return;
    try {
      await api.put(`/admin/system-settings/config/${configSection}`, sectionDraft);
      await qc.invalidateQueries({ queryKey: ['admin-sys-settings'] });
      onNotify(isHindi ? 'सिस्टम सेटिंग्स सफलतापूर्वक सहेजी गईं' : 'System configuration saved cleanly');
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const tabMeta: Record<string, { en: string; hi: string }> = {
    'sys-profile': { en: 'Admin Profile & Password', hi: 'एडमिन प्रोफ़ाइल व पासवर्ड' },
    'sys-general': { en: 'General Platform Settings', hi: 'सामान्य प्लेटफ़ॉर्म सेटिंग्स' },
    'sys-branding': { en: 'Branding & Visual Identity', hi: 'ब्रांडिंग और लोगो' },
    'sys-currency': { en: 'Currency & Formatting', hi: 'मुद्रा और प्रारूपण' },
    'sys-tax': { en: 'GST & Tax Configuration', hi: 'GST और कर सेटिंग्स' },
    'sys-payment-gateways': { en: 'Payment Gateways & Modes', hi: 'पेमेंट गेटवे सेटिंग्स' },
    'sys-api-integrations': { en: 'External API Integrations', hi: 'API एकीकरण' },
    'sys-pincodes': { en: 'Serviceable PIN Codes', hi: 'पिनकोड प्रबंधन' },
    'sys-cities': { en: 'Operational Cities', hi: 'शहर प्रबंधन' },
    'sys-security': { en: 'Authentication & Security Policies', hi: 'सुरक्षा और प्रमाणीकरण' },
    'sys-audit-logs': { en: 'System-Wide Audit Logs', hi: 'सिस्टम ऑडिट लॉग' },
    'sys-backup': { en: 'Backup & Snapshot Policies', hi: 'बैकअप सेटिंग्स' },
    'sys-notifications': { en: 'Global Notification Channels', hi: 'सूचना चैनल सेटिंग्स' },
  };
  const header = tabMeta[tab] || { en: 'System Settings', hi: 'सिस्टम सेटिंग्स' };

  return (
    <div className="space-y-5">
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-0 shadow-md">
        <div>
          <div className="flex items-center gap-2 text-blue-200 text-xs font-bold uppercase tracking-wider">
            <Settings className="w-4 h-4 text-amber-400" />
            {isHindi ? 'मॉड्यूल 22 • केंद्रीकृत सिस्टम कॉन्फ़िगरेशन' : 'Module 22 • Centralized System Control'}
          </div>
          <h1 className="text-xl font-black mt-1">{isHindi ? header.hi : header.en}</h1>
          <p className="text-xs text-blue-100/80 mt-0.5">
            {isHindi
              ? 'केंद्रीकृत डेटाबेस से जुड़ा, एन्क्रिप्टेड कुंजी भंडारण और रियल-टाइम ऑडिट लॉगिंग'
              : 'Database-backed configuration with AES-256-GCM secret masking, RBAC guards & audit trail.'}
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="bg-white/10 border-white/25 text-white hover:bg-white/20"
          onClick={() => qc.invalidateQueries({ queryKey: ['admin-sys-settings'] })}
        >
          <RefreshCcw className="w-3.5 h-3.5 mr-1" />
          {isHindi ? 'रीफ़्रेश' : 'Refresh'}
        </Button>
      </Card>

      {/* 1. ADMIN PROFILE */}
      {tab === 'sys-profile' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
          <Card className="p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-black">Admin Profile Details</h3>
              <Badge tone="blue">{profileQ.data?.staffRole || 'admin'}</Badge>
            </div>
            <p className="text-slate-500">
              Mobile: <strong>+91 {profileQ.data?.profile?.mobile}</strong> • Granted Permissions:{' '}
              <strong>{profileQ.data?.permissionsCount ?? 0}</strong>
            </p>
            <input
              value={profileForm.fullName}
              onChange={(e) => setProfileForm({ ...profileForm, fullName: e.target.value })}
              placeholder="Full Name"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <input
              value={profileForm.email}
              onChange={(e) => setProfileForm({ ...profileForm, email: e.target.value })}
              placeholder="Official Email"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <select
              value={profileForm.preferredLanguage}
              onChange={(e) => setProfileForm({ ...profileForm, preferredLanguage: e.target.value as 'en' | 'hi' })}
              className="h-9 px-3 border rounded-xl w-full bg-white"
            >
              <option value="en">English (EN)</option>
              <option value="hi">हिंदी (HI)</option>
            </select>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.patch('/admin/system-settings/profile', profileForm);
                  await qc.invalidateQueries({ queryKey: ['admin-sys-settings', 'profile'] });
                  onNotify('Admin profile updated cleanly.');
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              <Save className="w-3.5 h-3.5 mr-1" />
              Save Profile
            </Button>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-1.5">
              <Lock className="w-4 h-4 text-blue-600" /> Change Admin Password
            </h3>
            <input
              type="password"
              value={pwdForm.currentPassword}
              onChange={(e) => setPwdForm({ ...pwdForm, currentPassword: e.target.value })}
              placeholder="Current Password"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <input
              type="password"
              value={pwdForm.newPassword}
              onChange={(e) => setPwdForm({ ...pwdForm, newPassword: e.target.value })}
              placeholder="New Password (min 8 chars)"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <Button
              size="sm"
              variant="outline"
              onClick={async () => {
                try {
                  await api.post('/auth/change-password', pwdForm);
                  setPwdForm({ currentPassword: '', newPassword: '' });
                  onNotify('Password changed cleanly.');
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              Update Password
            </Button>
          </Card>
        </div>
      )}

      {/* 2..7, 10, 12, 13. CONFIG SECTIONS */}
      {Boolean(configSection) && (
        <Card className="p-5 space-y-4 text-xs max-w-4xl">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {Object.entries(sectionDraft)
              .filter(([k]) => !k.endsWith('Configured'))
              .map(([key, val]) => {
                const isSecret = key.toLowerCase().includes('secret') || key.toLowerCase().includes('pass') || key.toLowerCase().includes('apikey');
                if (typeof val === 'boolean') {
                  return (
                    <label key={key} className="flex items-center gap-2 p-3 border rounded-xl bg-slate-50">
                      <input
                        type="checkbox"
                        checked={Boolean(val)}
                        onChange={(e) => setSectionDraft({ ...sectionDraft, [key]: e.target.checked })}
                      />
                      <span className="font-bold text-slate-800">{key}</span>
                    </label>
                  );
                }
                return (
                  <div key={key}>
                    <label className="font-bold text-slate-700 block mb-1">
                      {key}{' '}
                      {isSecret && sectionDraft[`${key}Configured`] && (
                        <Badge tone="green">Encrypted & Stored</Badge>
                      )}
                    </label>
                    <input
                      type={typeof val === 'number' ? 'number' : isSecret ? 'password' : 'text'}
                      value={String(val ?? '')}
                      onChange={(e) =>
                        setSectionDraft({
                          ...sectionDraft,
                          [key]: typeof val === 'number' ? Number(e.target.value) : e.target.value,
                        })
                      }
                      className="h-9 px-3 border rounded-xl w-full"
                    />
                  </div>
                );
              })}
          </div>

          <div className="flex flex-wrap gap-2 pt-2 border-t">
            {can('settings.manage') && (
              <Button size="sm" onClick={saveConfig}>
                <Save className="w-3.5 h-3.5 mr-1" />
                {isHindi ? 'परिवर्तन सहेजें' : 'Save Configuration'}
              </Button>
            )}
            {tab === 'sys-api-integrations' && can('settings.manage') && (
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    const res = await api.post('/admin/system-settings/integrations/ping');
                    setDiagResult(res.data.data);
                    onNotify('Live integration diagnostics completed');
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                <PlugZap className="w-3.5 h-3.5 mr-1" />
                Test Integration Connectivity
              </Button>
            )}
            {tab === 'sys-backup' && can('settings.manage') && (
              <Button
                size="sm"
                variant="accent"
                onClick={async () => {
                  try {
                    await api.post('/admin/system-settings/backup/trigger');
                    await qc.invalidateQueries({ queryKey: ['admin-sys-settings', 'all-config'] });
                    onNotify('Verified live backup metadata snapshot cleanly.');
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                <DatabaseBackup className="w-3.5 h-3.5 mr-1" />
                Record Verified Snapshot
              </Button>
            )}
          </div>

          {diagResult && tab === 'sys-api-integrations' && (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
              DB: <strong>{diagResult.database}</strong> • Cloudinary Configured:{' '}
              <strong>{String(diagResult.cloudinary?.configured)}</strong> (OK: {String(diagResult.cloudinary?.ok)}) • Checked:{' '}
              {diagResult.checkedAt}
            </div>
          )}

          {tab === 'sys-backup' && Array.isArray(allConfigQ.data?.backupHistory) && (
            <div className="space-y-1.5 pt-2">
              <div className="font-black">Snapshot History ({allConfigQ.data.backupHistory.length})</div>
              {allConfigQ.data.backupHistory.map((b: any) => (
                <div key={b.backupRef} className="p-2.5 border rounded-xl bg-slate-50 flex justify-between">
                  <span>
                    <strong className="font-mono text-blue-700">{b.backupRef}</strong> • {b.triggeredBy}
                  </span>
                  <span className="text-slate-500">
                    Users: {b.counts?.users ?? 0}, B2C: {b.counts?.b2cOrders ?? 0}, B2B: {b.counts?.b2bOrders ?? 0} •{' '}
                    {formatDateIST(b.triggeredAt)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* 8. PIN CODES */}
      {tab === 'sys-pincodes' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={locSearch}
              onChange={(e) => setLocSearch(e.target.value)}
              placeholder="Search PIN Code..."
              className="h-9 px-3 border rounded-xl w-60"
            />
            <Button size="sm" variant="outline" onClick={() => onNavigateTab('loc-pincodes')}>
              Open Full Location Management PIN Module
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-y">
                <tr>
                  <th className="p-2 text-left">PIN Code</th>
                  <th className="p-2 text-left">Area / City</th>
                  <th className="p-2 text-left">State</th>
                  <th className="p-2 text-left">Active</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(pincodesQ.data?.items || []).map((p: any) => (
                  <tr key={p._id}>
                    <td className="p-2 font-mono font-bold text-blue-700">{p.pincode}</td>
                    <td className="p-2">{p.areaName || p.city}</td>
                    <td className="p-2">{p.state}</td>
                    <td className="p-2">
                      <Badge tone={p.isActive !== false ? 'green' : 'red'}>
                        {p.isActive !== false ? 'Serviceable' : 'Inactive'}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 9. CITIES */}
      {tab === 'sys-cities' && (
        <Card className="p-4 space-y-3 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <input
              value={locSearch}
              onChange={(e) => setLocSearch(e.target.value)}
              placeholder="Search City..."
              className="h-9 px-3 border rounded-xl w-60"
            />
            <Button size="sm" variant="outline" onClick={() => onNavigateTab('loc-cities')}>
              Open Full City Management Module
            </Button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {(citiesQ.data?.items || citiesQ.data || []).map((c: any) => (
              <div key={c._id} className="p-3 rounded-xl border bg-slate-50">
                <div className="font-bold text-slate-900">{c.name}</div>
                <div className="text-[11px] text-slate-500">{c.stateName || c.parentName || c.code}</div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 11. AUDIT LOGS */}
      {tab === 'sys-audit-logs' && (
        <Card className="p-4 space-y-3 text-xs">
          <input
            value={auditSearch}
            onChange={(e) => setAuditSearch(e.target.value)}
            placeholder="Filter by action (e.g. CONFIG, ORDER, LOGIN)..."
            className="h-9 px-3 border rounded-xl w-72"
          />
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-slate-50 border-y">
                <tr>
                  <th className="p-2 text-left">Action</th>
                  <th className="p-2 text-left">Actor</th>
                  <th className="p-2 text-left">Resource</th>
                  <th className="p-2 text-left">Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(auditQ.data?.items || []).map((a: any) => (
                  <tr key={a._id}>
                    <td className="p-2 font-bold text-blue-700">{a.action}</td>
                    <td className="p-2">{a.actorId?.fullName || a.actorRole || 'System'}</td>
                    <td className="p-2 font-mono text-[11px]">{a.resourceType} ({a.resourceId || '-'})</td>
                    <td className="p-2">{formatDateIST(a.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </div>
  );
}
