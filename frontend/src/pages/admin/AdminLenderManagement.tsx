import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileCheck2,
  FileSpreadsheet,
  KeyRound,
  Landmark,
  Lock,
  Plus,
  Radar,
  RefreshCcw,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Webhook,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const LENDER_SIDEBAR_TABS = new Set([
  'lnd-dashboard',
  'lnd-onboarding',
  'lnd-directory',
  'lnd-profiles',
  'lnd-api-config',
  'lnd-credentials',
  'lnd-sandbox',
  'lnd-production',
  'lnd-webhooks',
  'lnd-api-logs',
  'lnd-health',
  'lnd-products',
  'lnd-agreements',
  'lnd-events',
  'lnd-reports',
  'lnd-settings',
  'lnd-apps',
  'lnd-kyc',
  'lnd-facilities',
  'lnd-rejected',
  'lnd-utilization',
  'lnd-repayments',
  'lnd-refunds',
]);

function tone(s?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (['active', 'approved', 'healthy', 'passed', 'processed', 'verified'].includes(s || '')) return 'green';
  if (['submitted', 'under_review', 'configured', 'uploaded'].includes(s || '')) return 'blue';
  if (['draft', 'additional_info_required', 'pending_approval', 'degraded', 'expiring', 'unknown', 'not_configured'].includes(s || '')) return 'amber';
  if (['rejected', 'suspended', 'failed', 'unavailable', 'auth_error', 'config_error', 'emergency_disabled', 'deactivated', 'expired', 'revoked', 'connection_error'].includes(s || ''))
    return 'red';
  return 'slate';
}

function downloadFile(url: string, filename: string) {
  api
    .get(url, { responseType: 'blob' })
    .then((res) => {
      const blob = new Blob([res.data]);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = filename;
      a.click();
      URL.revokeObjectURL(a.href);
    })
    .catch(() => {});
}

export function AdminLenderManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab?: (tabId: string) => void;
}) {
  const { t } = useLanguage();
  const qc = useQueryClient();
  const l = (k: string, dv?: string) => t(`admin:lenderMgmt.${k}`, { defaultValue: dv || k });
  const st = (s?: string) => (s ? t(`admin:lenderMgmt.statuses.${s}`, { defaultValue: s.replace(/_/g, ' ') }) : '—');

  const [selectedLenderCode, setSelectedLenderCode] = useState('');
  const [search, setSearch] = useState('');
  const [instFilter, setInstFilter] = useState('all');
  const [onbFilter, setOnbFilter] = useState('all');
  const [envFilter, setEnvFilter] = useState<'sandbox' | 'production'>('sandbox');
  const [page, setPage] = useState(1);
  const [busy, setBusy] = useState(false);

  // Onboarding form
  const [onbOpen, setOnbOpen] = useState(false);
  const [fCode, setFCode] = useState('');
  const [fName, setFName] = useState('');
  const [fBizName, setFBizName] = useState('');
  const [fInstType, setFInstType] = useState('nbfc');
  const [fRegNo, setFRegNo] = useState('');
  const [fEmail, setFEmail] = useState('');
  const [fPhone, setFPhone] = useState('');

  // Onboarding decision modal
  const [onbDecide, setOnbDecide] = useState<any>(null);
  const [onbNextStatus, setOnbNextStatus] = useState('approved');
  const [onbReason, setOnbReason] = useState('');

  // API config modal
  const [apiOpen, setApiOpen] = useState(false);
  const [apiBaseUrl, setApiBaseUrl] = useState('');
  const [apiVer, setApiVer] = useState('v1');
  const [apiAuthType, setApiAuthType] = useState('api_key');

  // Credential Vault modal (write-only secrets)
  const [credOpen, setCredOpen] = useState(false);
  const [credApiKey, setCredApiKey] = useState('');
  const [credClientId, setCredClientId] = useState('');
  const [credClientSecret, setCredClientSecret] = useState('');
  const [credWebhookSecret, setCredWebhookSecret] = useState('');
  const [credReason, setCredReason] = useState('Initial encrypted vault configuration');

  // Sandbox test form
  const [testType, setTestType] = useState('health');
  const [lastSandboxResult, setLastSandboxResult] = useState<any>(null);

  // Production activation confirmation dialog
  const [prodModal, setProdModal] = useState<{ item: any; action: string } | null>(null);
  const [prodReason, setProdReason] = useState('');

  // Agreement upload modal
  const [agrOpen, setAgrOpen] = useState(false);
  const [agrTitle, setAgrTitle] = useState('');
  const [agrNo, setAgrNo] = useState('');
  const [agrStart, setAgrStart] = useState('');
  const [agrEnd, setAgrEnd] = useState('');

  const invalidateAll = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('admin-lnd') });
  };

  // Queries
  const dashboardQ = useQuery({
    queryKey: ['admin-lnd-dashboard'],
    enabled: tab === 'lnd-dashboard',
    queryFn: async () => (await api.get('/admin/lender-management/dashboard')).data.data,
  });

  const directoryQ = useQuery({
    queryKey: ['admin-lnd-directory', search, instFilter, onbFilter, page],
    enabled: ['lnd-directory', 'lnd-onboarding', 'lnd-profiles', 'lnd-api-config', 'lnd-credentials', 'lnd-sandbox', 'lnd-products', 'lnd-agreements'].includes(tab),
    queryFn: async () =>
      (await api.get('/admin/lender-management/directory', { params: { search: search || undefined, institutionType: instFilter, onboardingStatus: onbFilter, page, limit: 25 } })).data,
  });

  const directoryRows: any[] = directoryQ.data?.data || [];
  const activeCode = selectedLenderCode || directoryRows[0]?.lenderCode || '';

  const profileDetailQ = useQuery({
    queryKey: ['admin-lnd-profile-detail', activeCode],
    enabled: tab === 'lnd-profiles' && Boolean(activeCode),
    queryFn: async () => (await api.get(`/admin/lender-management/profiles/${activeCode}`)).data.data,
  });

  const apiConfigsQ = useQuery({
    queryKey: ['admin-lnd-apiconfigs'],
    enabled: tab === 'lnd-api-config',
    queryFn: async () => (await api.get('/admin/lender-management/api-configs')).data.data,
  });

  const credentialsQ = useQuery({
    queryKey: ['admin-lnd-credentials'],
    enabled: tab === 'lnd-credentials',
    queryFn: async () => (await api.get('/admin/lender-management/credentials')).data.data,
  });

  const sandboxTestsQ = useQuery({
    queryKey: ['admin-lnd-sandbox-tests'],
    enabled: tab === 'lnd-sandbox',
    queryFn: async () => (await api.get('/admin/lender-management/sandbox-tests')).data.data,
  });

  const productionQ = useQuery({
    queryKey: ['admin-lnd-production'],
    enabled: tab === 'lnd-production',
    queryFn: async () => (await api.get('/admin/lender-management/production')).data.data,
  });

  const webhooksQ = useQuery({
    queryKey: ['admin-lnd-webhooks'],
    enabled: tab === 'lnd-webhooks',
    queryFn: async () => (await api.get('/admin/lender-management/webhooks')).data.data,
  });

  const webhookEventsQ = useQuery({
    queryKey: ['admin-lnd-webhook-events'],
    enabled: tab === 'lnd-webhooks',
    queryFn: async () => (await api.get('/admin/lender-management/webhook-events')).data.data,
  });

  const apiLogsQ = useQuery({
    queryKey: ['admin-lnd-apilogs', page],
    enabled: tab === 'lnd-api-logs',
    queryFn: async () => (await api.get('/admin/lender-management/api-logs', { params: { page, limit: 25 } })).data,
  });

  const healthQ = useQuery({
    queryKey: ['admin-lnd-health'],
    enabled: tab === 'lnd-health',
    queryFn: async () => (await api.get('/admin/lender-management/health')).data.data,
  });

  const productsQ = useQuery({
    queryKey: ['admin-lnd-products'],
    enabled: tab === 'lnd-products',
    queryFn: async () => (await api.get('/admin/lender-management/products')).data.data,
  });

  const agreementsQ = useQuery({
    queryKey: ['admin-lnd-agreements'],
    enabled: tab === 'lnd-agreements',
    queryFn: async () => (await api.get('/admin/lender-management/agreements')).data.data,
  });

  const eventsQ = useQuery({
    queryKey: ['admin-lnd-events', page],
    enabled: tab === 'lnd-events',
    queryFn: async () => (await api.get('/admin/lender-management/events', { params: { page, limit: 25 } })).data,
  });

  const reportsQ = useQuery({
    queryKey: ['admin-lnd-reports'],
    enabled: tab === 'lnd-reports',
    queryFn: async () => (await api.get('/admin/lender-management/reports')).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-lnd-settings'],
    enabled: tab === 'lnd-settings',
    queryFn: async () => (await api.get('/admin/lender-management/settings')).data.data,
  });

  const appsMonitorQ = useQuery({
    queryKey: ['admin-lnd-apps-mon', tab],
    enabled: tab === 'lnd-apps' || tab === 'lnd-rejected',
    queryFn: async () =>
      (await api.get('/admin/lender-management/applications', {
        params: tab === 'lnd-rejected' ? { status: 'rejected' } : undefined,
      })).data.data || [],
  });

  const kycMonitorQ = useQuery({
    queryKey: ['admin-lnd-kyc-mon'],
    enabled: tab === 'lnd-kyc',
    queryFn: async () => (await api.get('/admin/lender-management/kyc-monitoring')).data.data || [],
  });

  const facilitiesMonitorQ = useQuery({
    queryKey: ['admin-lnd-fac-mon'],
    enabled: tab === 'lnd-facilities',
    queryFn: async () => (await api.get('/admin/lender-management/facilities')).data.data || [],
  });

  const utilizationsMonitorQ = useQuery({
    queryKey: ['admin-lnd-utl-mon', tab],
    enabled: tab === 'lnd-utilization' || tab === 'lnd-refunds',
    queryFn: async () =>
      (await api.get('/admin/lender-management/utilizations', {
        params: tab === 'lnd-refunds' ? { refundOnly: 'true' } : undefined,
      })).data.data || [],
  });

  const repaymentsMonitorQ = useQuery({
    queryKey: ['admin-lnd-rep-mon'],
    enabled: tab === 'lnd-repayments',
    queryFn: async () => (await api.get('/admin/lender-management/repayments')).data.data || [],
  });
  const [settingsDraft, setSettingsDraft] = useState<any>(null);
  const currentSettings = settingsDraft || settingsQ.data;

  // Actions
  const handleSubmitOnboarding = async () => {
    setBusy(true);
    try {
      await api.post('/admin/lender-management/onboarding', {
        lenderCode: fCode,
        lenderName: fName,
        registeredBusinessName: fBizName,
        institutionType: fInstType,
        registrationNumber: fRegNo,
        officialEmail: fEmail,
        officialPhone: fPhone,
        submitImmediately: true,
      });
      setOnbOpen(false);
      setFCode('');
      setFName('');
      setFBizName('');
      setFRegNo('');
      setFEmail('');
      setFPhone('');
      onNotify(l('onboardingSavedToast', 'Lender onboarding submitted (remains inactive until approved)'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Onboarding submission failed'));
    } finally {
      setBusy(false);
    }
  };

  const handleTransitionOnboarding = async () => {
    if (!onbDecide || !onbReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/lender-management/onboarding/${onbDecide.lenderCode}/transition`, {
        status: onbNextStatus,
        reason: onbReason.trim(),
      });
      setOnbDecide(null);
      setOnbReason('');
      onNotify(l('onboardingUpdatedToast', 'Onboarding status updated'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to transition onboarding'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveApiConfig = async () => {
    if (!activeCode) return;
    setBusy(true);
    try {
      await api.put('/admin/lender-management/api-configs', {
        lenderCode: activeCode,
        environment: envFilter,
        integrationName: `${activeCode} ${envFilter.toUpperCase()} API`,
        baseUrl: apiBaseUrl,
        apiVersion: apiVer,
        authType: apiAuthType,
      });
      setApiOpen(false);
      onNotify(l('apiConfigSavedToast', 'Lender API configuration saved'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save API configuration'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCredentials = async () => {
    if (!activeCode) return;
    setBusy(true);
    try {
      await api.post('/admin/lender-management/credentials', {
        lenderCode: activeCode,
        environment: envFilter,
        authType: apiAuthType,
        clientId: credClientId || undefined,
        clientSecret: credClientSecret || undefined,
        apiKey: credApiKey || undefined,
        webhookSecret: credWebhookSecret || undefined,
        reason: credReason || 'Encrypted vault save',
      });
      setCredOpen(false);
      setCredApiKey('');
      setCredClientId('');
      setCredClientSecret('');
      setCredWebhookSecret('');
      onNotify(l('credsSavedToast', 'Encrypted credentials saved securely (write-only)'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save credentials'));
    } finally {
      setBusy(false);
    }
  };

  const handleRunSandboxTest = async () => {
    if (!activeCode) return;
    setBusy(true);
    try {
      const r = await api.post('/admin/lender-management/sandbox-tests/run', {
        lenderCode: activeCode,
        testType,
      });
      setLastSandboxResult(r.data.data);
      onNotify(r.data.message || 'Sandbox test executed');
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Sandbox test execution error'));
    } finally {
      setBusy(false);
    }
  };

  const handleProductionAction = async () => {
    if (!prodModal || !prodReason.trim()) return;
    setBusy(true);
    try {
      await api.post(`/admin/lender-management/production/${prodModal.item.lenderCode}/action`, {
        action: prodModal.action,
        reason: prodReason.trim(),
      });
      setProdModal(null);
      setProdReason('');
      onNotify(l('prodUpdatedToast', 'Production integration updated'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Production action blocked'));
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAgreement = async () => {
    if (!activeCode) return;
    setBusy(true);
    try {
      await api.post('/admin/lender-management/agreements', {
        lenderCode: activeCode,
        title: agrTitle,
        agreementNumber: agrNo,
        effectiveStartDate: agrStart,
        effectiveEndDate: agrEnd,
      });
      setAgrOpen(false);
      setAgrTitle('');
      setAgrNo('');
      onNotify(l('agrUploadedToast', 'Agreement uploaded (requires approval before production)'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to upload agreement'));
    } finally {
      setBusy(false);
    }
  };

  const handleSaveSettings = async () => {
    if (!currentSettings) return;
    setBusy(true);
    try {
      await api.put('/admin/lender-management/settings', {
        requireDualApprovalForProduction: Boolean(currentSettings.requireDualApprovalForProduction),
        requireSandboxTestsBeforeProduction: Boolean(currentSettings.requireSandboxTestsBeforeProduction),
        webhookReplayToleranceSeconds: Number(currentSettings.webhookReplayToleranceSeconds || 300),
        defaultApiTimeoutMs: Number(currentSettings.defaultApiTimeoutMs || 8000),
        enforceTlsForLenders: Boolean(currentSettings.enforceTlsForLenders),
      });
      setSettingsDraft(null);
      onNotify(l('settingsSavedToast', 'Lender integration settings saved'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err, 'Failed to save settings'));
    } finally {
      setBusy(false);
    }
  };

  const lenderSelector = (
    <select value={activeCode} onChange={(e) => setSelectedLenderCode(e.target.value)} className="px-3 py-1.5 text-sm border border-slate-200 rounded-lg bg-white font-semibold">
      {directoryRows.length === 0 ? <option value="">{l('noLendersOption', 'No lenders')}</option> : null}
      {directoryRows.map((d) => (
        <option key={d.lenderCode} value={d.lenderCode}>
          {d.lenderName} ({d.lenderCode})
        </option>
      ))}
    </select>
  );

  // =========================================================================
  // 1. LENDER DASHBOARD (15 METRICS)
  // =========================================================================
  if (tab === 'lnd-dashboard') {
    const k = dashboardQ.data?.kpis || {};
    const recentEvents: any[] = dashboardQ.data?.recentEvents || [];
    const kpiCards = [
      { label: l('kpi.total', 'Total Registered Lenders'), val: k.totalRegisteredLenders || 0, tone: 'border-l-blue-600' },
      { label: l('kpi.active', 'Active Lenders'), val: k.activeLenders || 0, tone: 'border-l-emerald-600' },
      { label: l('kpi.inactive', 'Inactive Lenders'), val: k.inactiveLenders || 0, tone: 'border-l-slate-500' },
      { label: l('kpi.pendingOnb', 'Pending Onboarding'), val: k.pendingOnboarding || 0, tone: 'border-l-amber-500' },
      { label: l('kpi.approved', 'Approved Lenders'), val: k.approvedLenders || 0, tone: 'border-l-teal-600' },
      { label: l('kpi.rejected', 'Rejected Lenders'), val: k.rejectedLenders || 0, tone: 'border-l-rose-600' },
      { label: l('kpi.sandboxCfg', 'Sandbox Configured'), val: k.sandboxConfigured || 0, tone: 'border-l-sky-600' },
      { label: l('kpi.prodCfg', 'Production Configured'), val: k.productionConfigured || 0, tone: 'border-l-indigo-600' },
      { label: l('kpi.healthy', 'Healthy Integrations'), val: k.healthyIntegrations || 0, tone: 'border-l-green-600' },
      { label: l('kpi.unhealthy', 'Unhealthy Integrations'), val: k.unhealthyIntegrations || 0, tone: 'border-l-red-600' },
      { label: l('kpi.apiFail', 'API Connection Failures'), val: k.apiConnectionFailures || 0, tone: 'border-l-orange-600' },
      { label: l('kpi.whFail', 'Webhook Failures'), val: k.webhookFailures || 0, tone: 'border-l-rose-500' },
      { label: l('kpi.products', 'Active Lender Products'), val: k.activeLenderProducts || 0, tone: 'border-l-violet-600' },
      { label: l('kpi.expAgr', 'Expired Agreements'), val: k.expiredAgreements || 0, tone: 'border-l-yellow-600' },
      { label: l('kpi.pendAgr', 'Agreements Awaiting Approval'), val: k.agreementsAwaitingApproval || 0, tone: 'border-l-blue-500' },
    ];
    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-xl font-bold text-slate-900">{l('dashboardTitle', 'Secure Third-Party Lender Integration Hub')}</h1>
            <p className="text-xs text-slate-500">{l('dashboardSub', 'Encrypted credential vault, sandbox testing, gated production activation, webhooks & agreements')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => onNavigateTab?.('lnd-onboarding')}><Plus className="w-3.5 h-3.5 mr-1" /> {l('onboardBtn', 'Onboard Lender')}</Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/lender-management/directory?export=csv', 'lender-directory.csv')}><Download className="w-3.5 h-3.5 mr-1" /> CSV</Button>
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          {kpiCards.map((c, i) => (
            <Card key={i} className={`p-3.5 border-l-4 ${c.tone}`}>
              <p className="text-[11px] font-semibold uppercase text-slate-500 truncate">{c.label}</p>
              <p className="text-xl font-extrabold text-slate-900 mt-1 tabular-nums">{c.val}</p>
            </Card>
          ))}
        </div>
        <Card className="p-4">
          <h2 className="text-sm font-bold text-slate-900 mb-3">{l('recentEventsTitle', 'Recent Integration Events (Redacted)')}</h2>
          {recentEvents.length === 0 ? (
            <EmptyState title={l('noEventsTitle', 'No lender integration events yet')} description={l('noEventsDesc', 'Onboarding, credential rotation, API tests, and webhook events appear here.')} />
          ) : (
            <div className="divide-y text-xs">
              {recentEvents.map((e) => (
                <div key={e._id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-mono font-bold text-blue-700 mr-2">{e.lenderCode}</span>
                    <span className="font-semibold">{e.summary}</span>
                  </div>
                  <Badge tone={e.result === 'success' ? 'green' : 'red'}>{e.eventType}</Badge>
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>
    );
  }

  // =========================================================================
  // 2. ONBOARDING & DIRECTORY
  // =========================================================================
  if (tab === 'lnd-onboarding' || tab === 'lnd-directory') {
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{l(`tabs.${tab}`, tab)}</h1>
          <div className="flex gap-2">
            <Button size="sm" onClick={() => setOnbOpen(true)}><Plus className="w-3.5 h-3.5 mr-1" /> {l('newLenderBtn', 'Register Lender')}</Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/lender-management/directory?export=csv', 'lenders.csv')}><Download className="w-3.5 h-3.5 mr-1" /> CSV</Button>
          </div>
        </div>
        <Card className="p-3.5 flex flex-wrap gap-2.5">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={l('searchPlaceholder', 'Search lender name, code, registration...')} className="w-full pl-9 pr-3 py-1.5 text-sm border rounded-lg" />
          </div>
          <select value={instFilter} onChange={(e) => setInstFilter(e.target.value)} className="px-2.5 py-1.5 text-sm border rounded-lg bg-white">
            <option value="all">{l('allInstTypes', 'All Institution Types')}</option>
            <option value="nbfc">NBFC</option>
            <option value="bank">Bank</option>
            <option value="fintech">Fintech</option>
          </select>
          <select value={onbFilter} onChange={(e) => setOnbFilter(e.target.value)} className="px-2.5 py-1.5 text-sm border rounded-lg bg-white">
            <option value="all">{l('allOnbStatuses', 'All Onboarding Statuses')}</option>
            {['draft', 'submitted', 'under_review', 'additional_info_required', 'approved', 'rejected', 'active', 'suspended'].map((s) => (
              <option key={s} value={s}>{st(s)}</option>
            ))}
          </select>
        </Card>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Lender ID / Code</th>
                <th className="p-3">Institution</th>
                <th className="p-3">Contact</th>
                <th className="p-3">Onboarding</th>
                <th className="p-3">Production</th>
                <th className="p-3">API Health</th>
                <th className="p-3">Products / Agr.</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {directoryRows.length === 0 ? (
                <tr><td colSpan={8} className="p-8 text-center text-slate-500">{l('emptyLenders', 'No lenders registered yet.')}</td></tr>
              ) : (
                directoryRows.map((r) => (
                  <tr key={r._id}>
                    <td className="p-3"><div className="font-mono font-bold">{r.lenderCode}</div><div className="text-[11px] text-slate-500">{r.lenderId}</div></td>
                    <td className="p-3"><div className="font-semibold">{r.lenderName}</div><div className="text-[11px] text-slate-500 uppercase">{r.institutionType} • {r.registrationNumber}</div></td>
                    <td className="p-3"><div>{r.officialEmail}</div><div className="text-[11px] text-slate-500">{r.officialPhone}</div></td>
                    <td className="p-3"><Badge tone={tone(r.onboardingStatus)}>{st(r.onboardingStatus)}</Badge></td>
                    <td className="p-3"><Badge tone={tone(r.productionStatus)}>{st(r.productionStatus)}</Badge></td>
                    <td className="p-3"><Badge tone={tone(r.apiHealth)}>{st(r.apiHealth)}</Badge></td>
                    <td className="p-3">{r.activeProductsCount} prod • {st(r.agreementStatus)}</td>
                    <td className="p-3 text-right space-x-1 whitespace-nowrap">
                      <Button size="sm" variant="outline" onClick={() => { setSelectedLenderCode(r.lenderCode); onNavigateTab?.('lnd-profiles'); }}>{l('profileBtn', 'Profile')}</Button>
                      <Button size="sm" variant="outline" onClick={() => { setOnbDecide(r); setOnbNextStatus('approved'); }}>{l('reviewBtn', 'Review')}</Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {onbOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-lg p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{l('newLenderBtn', 'Onboard New Lending Institution')}</h3>
                <button onClick={() => setOnbOpen(false)}><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <input value={fCode} onChange={(e) => setFCode(e.target.value)} placeholder="Lender Code (e.g. BAJAJ_FIN) *" className="px-3 py-2 border rounded-lg text-sm" />
                <select value={fInstType} onChange={(e) => setFInstType(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
                  <option value="nbfc">NBFC</option>
                  <option value="bank">Bank</option>
                  <option value="fintech">Fintech</option>
                  <option value="supply_chain_financier">Supply Chain Financier</option>
                </select>
              </div>
              <input value={fName} onChange={(e) => setFName(e.target.value)} placeholder="Display Lender Name *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={fBizName} onChange={(e) => setFBizName(e.target.value)} placeholder="Registered Legal Business Name *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={fRegNo} onChange={(e) => setFRegNo(e.target.value)} placeholder="RBI / Regulatory Registration Number *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input value={fEmail} onChange={(e) => setFEmail(e.target.value)} placeholder="Official Email *" className="px-3 py-2 border rounded-lg text-sm" />
                <input value={fPhone} onChange={(e) => setFPhone(e.target.value)} placeholder="Official Phone *" className="px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setOnbOpen(false)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !fCode.trim() || !fName.trim() || !fRegNo.trim()} onClick={handleSubmitOnboarding}>{l('submitOnbBtn', 'Submit Onboarding')}</Button>
              </div>
            </Card>
          </div>
        )}
        {onbDecide && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <div className="flex justify-between items-center">
                <h3 className="font-bold text-slate-900">{onbDecide.lenderCode} — {l('reviewBtn', 'Onboarding Decision')}</h3>
                <button onClick={() => setOnbDecide(null)}><X className="w-4 h-4" /></button>
              </div>
              <select value={onbNextStatus} onChange={(e) => setOnbNextStatus(e.target.value)} className="w-full px-3 py-2 border rounded-lg text-sm">
                {['under_review', 'additional_info_required', 'approved', 'rejected', 'active', 'suspended'].map((s) => (
                  <option key={s} value={s}>{st(s)}</option>
                ))}
              </select>
              <textarea rows={3} value={onbReason} onChange={(e) => setOnbReason(e.target.value)} placeholder={l('reasonRequired', 'Decision / verification note *')} className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setOnbDecide(null)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || onbReason.trim().length < 3} onClick={handleTransitionOnboarding}>{l('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 3. LENDER PROFILE DETAIL PAGE
  // =========================================================================
  if (tab === 'lnd-profiles') {
    const d = profileDetailQ.data || {};
    const p = d.profile;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-profiles', 'Lender Profile Detail')}</h1>
          {lenderSelector}
        </div>
        {!p ? (
          <Card className="p-8 text-center text-slate-500">{l('emptyLenders', 'Select a lender to view its complete profile.')}</Card>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-2 text-xs">
              <div className="flex justify-between items-center"><h2 className="font-bold text-sm">A. Basic & Business Details (v{p.version})</h2><Badge tone={tone(p.onboardingStatus)}>{st(p.onboardingStatus)}</Badge></div>
              <p><strong>ID:</strong> {p.lenderId} | <strong>Code:</strong> {p.lenderCode}</p>
              <p><strong>Legal Name:</strong> {p.registeredBusinessName}</p>
              <p><strong>Registration #:</strong> {p.registrationNumber}</p>
              <p><strong>Contact:</strong> {p.officialEmail} • {p.officialPhone}</p>
              <p><strong>Production Status:</strong> <Badge tone={tone(p.productionStatus)}>{st(p.productionStatus)}</Badge></p>
            </Card>
            <Card className="p-4 space-y-2 text-xs">
              <h2 className="font-bold text-sm">B. Integration & Sandbox Readiness</h2>
              <p><strong>Protocol / Auth:</strong> {p.integrationMeta?.protocol || 'https_rest'} • {p.integrationMeta?.authMethod || 'api_key'}</p>
              <p><strong>Sandbox Tested Passed:</strong> {p.sandboxTestedPassed ? 'Yes' : 'No'}</p>
              <p><strong>API Configs:</strong> {(d.apiConfigs || []).length} | <strong>Active Vaults:</strong> {(d.credentials || []).length} | <strong>Agreements:</strong> {(d.agreements || []).length}</p>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 4. API CONFIGURATION & ENCRYPTED CREDENTIAL VAULT
  // =========================================================================
  if (tab === 'lnd-api-config') {
    const items: any[] = apiConfigsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-api-config', 'Lender API Configuration')}</h1>
          <div className="flex gap-2">
            {lenderSelector}
            <Button size="sm" onClick={() => setApiOpen(true)}><Plus className="w-3.5 h-3.5 mr-1" /> {l('configureApiBtn', 'Configure Endpoint')}</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Config Ref</th>
                <th className="p-3">Lender</th>
                <th className="p-3">Env</th>
                <th className="p-3">Base URL</th>
                <th className="p-3">Version / Auth</th>
                <th className="p-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={6} className="p-8 text-center text-slate-500">{l('emptyApiCfg', 'No API configurations saved yet.')}</td></tr>
              ) : (
                items.map((c) => (
                  <tr key={c._id}>
                    <td className="p-3 font-mono font-semibold">{c.configRef}</td>
                    <td className="p-3 font-bold">{c.lenderCode}</td>
                    <td className="p-3 uppercase"><Badge tone={c.environment === 'production' ? 'red' : 'blue'}>{c.environment}</Badge></td>
                    <td className="p-3 font-mono">{c.baseUrl}</td>
                    <td className="p-3">{c.apiVersion} • {c.authType}</td>
                    <td className="p-3"><Badge tone={tone(c.status)}>{st(c.status)}</Badge></td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {apiOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <h3 className="font-bold text-slate-900">{activeCode} — {l('configureApiBtn', 'API Configuration')}</h3>
              <select value={envFilter} onChange={(e) => setEnvFilter(e.target.value as any)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="sandbox">Sandbox</option>
                <option value="production">Production</option>
              </select>
              <input value={apiBaseUrl} onChange={(e) => setApiBaseUrl(e.target.value)} placeholder="https://api.lender.example/v1 *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input value={apiVer} onChange={(e) => setApiVer(e.target.value)} placeholder="API Version (v1)" className="px-3 py-2 border rounded-lg text-sm" />
                <select value={apiAuthType} onChange={(e) => setApiAuthType(e.target.value)} className="px-3 py-2 border rounded-lg text-sm">
                  <option value="api_key">API Key</option>
                  <option value="oauth2">OAuth 2.0</option>
                  <option value="client_credentials">Client Credentials</option>
                  <option value="signed_request">Signed Request</option>
                  <option value="bearer_token">Bearer Token</option>
                </select>
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setApiOpen(false)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !apiBaseUrl.trim()} onClick={handleSaveApiConfig}>{l('confirm', 'Save Config')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'lnd-credentials') {
    const items: any[] = credentialsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-credentials', 'Secure Credential Vault (AES-256-GCM)')}</h1>
            <p className="text-xs text-slate-500">{l('vaultSecuritySub', 'Write-only encrypted vault: plaintext secrets are never logged or returned to the browser.')}</p>
          </div>
          <div className="flex gap-2">
            {lenderSelector}
            <Button size="sm" onClick={() => setCredOpen(true)}><Lock className="w-3.5 h-3.5 mr-1" /> {l('storeCredBtn', 'Store / Rotate Credentials')}</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Vault Ref</th>
                <th className="p-3">Lender</th>
                <th className="p-3">Environment</th>
                <th className="p-3">Masked Credentials</th>
                <th className="p-3">Version</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{l('emptyCreds', 'No credentials stored in vault.')}</td></tr>
              ) : (
                items.map((v) => (
                  <tr key={v._id}>
                    <td className="p-3 font-mono font-semibold">{v.vaultRef}</td>
                    <td className="p-3 font-bold">{v.lenderCode}</td>
                    <td className="p-3 uppercase"><Badge tone={v.environment === 'production' ? 'red' : 'blue'}>{v.environment}</Badge></td>
                    <td className="p-3 font-mono text-[11px]">
                      {v.maskedPreview?.apiKeyMasked && `API Key: ${v.maskedPreview.apiKeyMasked} `}
                      {v.maskedPreview?.clientIdMasked && `Client ID: ${v.maskedPreview.clientIdMasked} `}
                      {v.maskedPreview?.hasWebhookSecret && `• Webhook Secret ✓`}
                    </td>
                    <td className="p-3">v{v.version}</td>
                    <td className="p-3"><Badge tone={tone(v.status)}>{st(v.status)}</Badge></td>
                    <td className="p-3 text-right">
                      {v.status === 'active' && (
                        <Button size="sm" variant="ghost" disabled={busy} onClick={async () => { await api.post(`/admin/lender-management/credentials/${v._id}/revoke`, { reason: 'Admin key revocation' }); invalidateAll(); }}>{l('revokeBtn', 'Revoke')}</Button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
        {credOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <h3 className="font-bold text-slate-900">{activeCode} — {l('storeCredBtn', 'Encrypted Credentials')}</h3>
              <select value={envFilter} onChange={(e) => setEnvFilter(e.target.value as any)} className="w-full px-3 py-2 border rounded-lg text-sm">
                <option value="sandbox">Sandbox</option>
                <option value="production">Production</option>
              </select>
              <input type="password" value={credClientId} onChange={(e) => setCredClientId(e.target.value)} placeholder="Client ID (encrypted)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input type="password" value={credClientSecret} onChange={(e) => setCredClientSecret(e.target.value)} placeholder="Client Secret (encrypted)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input type="password" value={credApiKey} onChange={(e) => setCredApiKey(e.target.value)} placeholder="API Key (encrypted)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input type="password" value={credWebhookSecret} onChange={(e) => setCredWebhookSecret(e.target.value)} placeholder="Webhook Signing Secret (encrypted)" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={credReason} onChange={(e) => setCredReason(e.target.value)} placeholder="Rotation / Audit Reason *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setCredOpen(false)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy} onClick={handleSaveCredentials}>{l('confirm', 'Encrypt & Store')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 5. SANDBOX TESTING & PRODUCTION GATED ACTIVATION
  // =========================================================================
  if (tab === 'lnd-sandbox') {
    const items: any[] = sandboxTestsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-sandbox', 'Sandbox Integration Testing')}</h1>
            <p className="text-xs text-slate-500">{l('sandboxSub', 'Executes real HTTP requests against configured sandbox URLs and logs true status/failures.')}</p>
          </div>
          <div className="flex gap-2">
            {lenderSelector}
            <select value={testType} onChange={(e) => setTestType(e.target.value)} className="px-2.5 py-1.5 text-sm border rounded-lg bg-white">
              <option value="health">Health Check</option>
              <option value="auth">Authentication</option>
              <option value="products">Product Listing</option>
              <option value="credit_limit">Credit Limit</option>
              <option value="repayment_info">Repayment Info</option>
            </select>
            <Button size="sm" disabled={busy || !activeCode} onClick={handleRunSandboxTest}>{l('runTestBtn', 'Execute Sandbox Test')}</Button>
          </div>
        </div>
        {lastSandboxResult && (
          <Card className={`p-3.5 text-xs border-l-4 ${lastSandboxResult.success ? 'border-l-emerald-600 bg-emerald-50/40' : 'border-l-rose-600 bg-rose-50/40'}`}>
            <strong>HTTP {lastSandboxResult.httpStatus}</strong> • {lastSandboxResult.responseTimeMs}ms • Correlation: <code>{lastSandboxResult.correlationId}</code>
            {lastSandboxResult.errorDetails && <div className="text-rose-700 mt-1">{lastSandboxResult.errorDetails}</div>}
          </Card>
        )}
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Test Ref</th>
                <th className="p-3">Lender</th>
                <th className="p-3">Type / Endpoint</th>
                <th className="p-3">HTTP</th>
                <th className="p-3">Latency</th>
                <th className="p-3">Result</th>
                <th className="p-3">Executed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-500">{l('emptySandbox', 'No sandbox tests executed yet.')}</td></tr>
              ) : (
                items.map((t) => (
                  <tr key={t._id}>
                    <td className="p-3 font-mono font-semibold">{t.testRef}</td>
                    <td className="p-3 font-bold">{t.lenderCode}</td>
                    <td className="p-3">{t.testType} ({t.endpoint})</td>
                    <td className="p-3">{t.httpStatus}</td>
                    <td className="p-3">{t.responseTimeMs}ms</td>
                    <td className="p-3"><Badge tone={tone(t.result)}>{st(t.result)}</Badge></td>
                    <td className="p-3 text-slate-500">{formatDateIST(t.createdAt)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-production') {
    const items: any[] = productionQ.data || [];
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-production', 'Production Activation & Controls')}</h1>
          <p className="text-xs text-slate-500">{l('prodGatesSub', 'Strict 5-Gate Enforcement: Approved Onboarding + Approved Agreement + Sandbox Test Pass + Production Config + Encrypted Production Credentials.')}</p>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Lender</th>
                <th className="p-3">Onboarding</th>
                <th className="p-3">Agreement</th>
                <th className="p-3">Sandbox Pass</th>
                <th className="p-3">Prod API / Vault</th>
                <th className="p-3">Production Status</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((p) => (
                <tr key={p.lenderCode}>
                  <td className="p-3 font-bold">{p.lenderName} ({p.lenderCode})</td>
                  <td className="p-3"><Badge tone={tone(p.onboardingStatus)}>{st(p.onboardingStatus)}</Badge></td>
                  <td className="p-3">{p.hasApprovedAgreement ? '✓ Approved' : '✗ Missing'}</td>
                  <td className="p-3">{p.sandboxTestedPassed ? '✓ Passed' : '✗ Pending'}</td>
                  <td className="p-3">{p.hasProdConfig ? 'API ✓' : 'API ✗'} / {p.hasProdCredentials ? 'Vault ✓' : 'Vault ✗'}</td>
                  <td className="p-3"><Badge tone={tone(p.productionStatus)}>{st(p.productionStatus)}</Badge></td>
                  <td className="p-3 text-right space-x-1 whitespace-nowrap">
                    {p.productionStatus !== 'active' ? (
                      <Button size="sm" onClick={() => setProdModal({ item: p, action: 'activate' })}>{l('activateProdBtn', 'Approve & Activate')}</Button>
                    ) : (
                      <>
                        <Button size="sm" variant="outline" onClick={() => setProdModal({ item: p, action: 'suspend' })}>{l('suspendBtn', 'Suspend')}</Button>
                        <Button size="sm" variant="ghost" onClick={() => setProdModal({ item: p, action: 'emergency_disable' })}>{l('killSwitchBtn', 'Emergency Disable')}</Button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        {prodModal && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <h3 className="font-bold text-slate-900">{prodModal.item.lenderCode} — {prodModal.action.replace(/_/g, ' ').toUpperCase()}</h3>
              <textarea rows={3} value={prodReason} onChange={(e) => setProdReason(e.target.value)} placeholder={l('reasonRequired', 'Authorization audit reason *')} className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setProdModal(null)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || prodReason.trim().length < 3} onClick={handleProductionAction}>{l('confirm', 'Confirm')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // =========================================================================
  // 6. WEBHOOKS, API LOGS, HEALTH, PRODUCTS, AGREEMENTS, EVENTS, REPORTS, SETTINGS
  // =========================================================================
  if (tab === 'lnd-webhooks') {
    const cfgs: any[] = webhooksQ.data || [];
    const evs: any[] = webhookEventsQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-webhooks', 'Webhook Configuration & Verified Logs')}</h1>
        <Card className="overflow-x-auto">
          <div className="p-3 border-b bg-slate-50 text-xs font-bold">Configured Webhook Endpoints ({cfgs.length})</div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b"><tr><th className="p-3">Lender</th><th className="p-3">Env</th><th className="p-3">URL</th><th className="p-3">Signature / Replay</th><th className="p-3">Status</th></tr></thead>
            <tbody className="divide-y">
              {cfgs.length === 0 ? <tr><td colSpan={5} className="p-6 text-center text-slate-500">No webhook endpoints configured.</td></tr> : cfgs.map((c) => (
                <tr key={c._id}><td className="p-3 font-bold">{c.lenderCode}</td><td className="p-3">{c.environment}</td><td className="p-3 font-mono">{c.webhookUrl}</td><td className="p-3">{c.signatureMethod} ({c.replayWindowSeconds}s)</td><td className="p-3"><Badge tone={c.isActive ? 'green' : 'red'}>{c.isActive ? 'Active' : 'Disabled'}</Badge></td></tr>
              ))}
            </tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto">
          <div className="p-3 border-b bg-slate-50 text-xs font-bold">Recent Verified & Rejected Webhook Events ({evs.length})</div>
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b"><tr><th className="p-3">Event ID</th><th className="p-3">Lender</th><th className="p-3">Type</th><th className="p-3">HMAC Valid</th><th className="p-3">Status</th></tr></thead>
            <tbody className="divide-y">
              {evs.length === 0 ? <tr><td colSpan={5} className="p-6 text-center text-slate-500">No webhook deliveries yet.</td></tr> : evs.map((e) => (
                <tr key={e._id}><td className="p-3 font-mono">{e.webhookEventId}</td><td className="p-3">{e.lenderCode}</td><td className="p-3">{e.eventType}</td><td className="p-3"><Badge tone={e.signatureValid ? 'green' : 'red'}>{e.signatureValid ? 'Valid' : 'Rejected'}</Badge></td><td className="p-3"><Badge tone={tone(e.processingStatus)}>{st(e.processingStatus)}</Badge></td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-api-logs' || tab === 'lnd-events') {
    const isLogs = tab === 'lnd-api-logs';
    const items: any[] = (isLogs ? apiLogsQ.data?.data : eventsQ.data?.data) || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{l(`tabs.${tab}`, tab)}</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Lender</th>
                <th className="p-3">{isLogs ? 'API / Endpoint' : 'Event Type'}</th>
                <th className="p-3">{isLogs ? 'HTTP / Latency' : 'Transition'}</th>
                <th className="p-3">{isLogs ? 'Result' : 'Summary (Redacted)'}</th>
                <th className="p-3">Timestamp</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.length === 0 ? <tr><td colSpan={5} className="p-8 text-center text-slate-500">No records logged yet.</td></tr> : items.map((r) => (
                <tr key={r._id}>
                  <td className="p-3 font-mono font-bold">{r.lenderCode}</td>
                  <td className="p-3">{isLogs ? `${r.apiName} (${r.endpoint})` : r.eventType}</td>
                  <td className="p-3">{isLogs ? `HTTP ${r.httpStatus} (${r.responseTimeMs}ms)` : `${r.previousState || '—'} → ${r.newState || '—'}`}</td>
                  <td className="p-3">{isLogs ? <Badge tone={r.success ? 'green' : 'red'}>{r.success ? 'Success' : r.errorMessage || 'Failed'}</Badge> : r.summary}</td>
                  <td className="p-3 text-slate-500">{formatDateIST(r.checkedAt || r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-health') {
    const items: any[] = healthQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-health', 'Integration Health Monitor')}</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr>
                <th className="p-3">Lender / Env</th>
                <th className="p-3">Status</th>
                <th className="p-3 text-right">Total / Success / Fail</th>
                <th className="p-3 text-right">Avg Latency</th>
                <th className="p-3">Last Failure</th>
                <th className="p-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {items.map((h) => (
                <tr key={h._id}>
                  <td className="p-3 font-bold">{h.lenderCode} <Badge tone="slate">{h.environment}</Badge></td>
                  <td className="p-3"><Badge tone={tone(h.status)}>{st(h.status)}</Badge></td>
                  <td className="p-3 text-right">{h.totalRequests} / {h.successfulRequests} / {h.failedRequests}</td>
                  <td className="p-3 text-right">{h.avgResponseTimeMs || 0}ms</td>
                  <td className="p-3 text-rose-600">{h.lastFailureReason || '—'}</td>
                  <td className="p-3 text-right">
                    <Button size="sm" variant="outline" disabled={busy} onClick={async () => { await api.post(`/admin/lender-management/health/${h.lenderCode}/check`, { environment: h.environment }); invalidateAll(); }}>{l('pingBtn', 'Check Health')}</Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-products') {
    const items: any[] = productsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-products', 'Lender Products & Terms')}</h1>
          <div className="flex gap-2">
            {lenderSelector}
            <Button size="sm" variant="outline" disabled={busy || !activeCode} onClick={async () => { try { await api.post(`/admin/lender-management/products/sync/${activeCode}`, { environment: 'sandbox' }); invalidateAll(); onNotify('Products synced from lender API'); } catch (e) { onNotify(getApiError(e, 'Product sync failed')); } }}>{l('syncProductsBtn', 'Sync via Lender API')}</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Code</th><th className="p-3">Lender</th><th className="p-3">Name</th><th className="p-3">Range</th><th className="p-3">Interest / Source</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.map((p) => (
                <tr key={p._id}><td className="p-3 font-mono font-bold">{p.productCode}</td><td className="p-3">{p.lenderCode}</td><td className="p-3 font-semibold">{p.name}</td><td className="p-3">{formatINR(p.minAmountPaise)} – {formatINR(p.maxAmountPaise)}</td><td className="p-3">{p.interestInfo || p.source}</td><td className="p-3"><Badge tone={tone(p.status)}>{st(p.status)}</Badge></td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-agreements') {
    const items: any[] = agreementsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-agreements', 'Lender Agreements & Contracts')}</h1>
            <p className="text-xs text-slate-500">{l('agreementSub', 'Uploading or approving an agreement never activates production automatically; separate production approval is required.')}</p>
          </div>
          <div className="flex gap-2">
            {lenderSelector}
            <Button size="sm" onClick={() => setAgrOpen(true)}><Plus className="w-3.5 h-3.5 mr-1" /> {l('uploadAgrBtn', 'Add Agreement')}</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Ref</th><th className="p-3">Lender</th><th className="p-3">Title / #</th><th className="p-3">Term</th><th className="p-3">Status</th><th className="p-3 text-right">Actions</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={6} className="p-8 text-center text-slate-500">No agreements recorded yet.</td></tr> : items.map((a) => (
                <tr key={a._id}>
                  <td className="p-3 font-mono font-semibold">{a.agreementRef}</td>
                  <td className="p-3 font-bold">{a.lenderCode}</td>
                  <td className="p-3">{a.title} ({a.agreementNumber})</td>
                  <td className="p-3">{formatDateIST(a.effectiveStartDate)} → {formatDateIST(a.effectiveEndDate)}</td>
                  <td className="p-3"><Badge tone={tone(a.status)}>{st(a.status)}</Badge></td>
                  <td className="p-3 text-right space-x-1">
                    {['uploaded', 'under_review', 'draft'].includes(a.status) && (
                      <Button size="sm" variant="outline" disabled={busy} onClick={async () => { await api.post(`/admin/lender-management/agreements/${a._id}/transition`, { status: 'approved', reason: 'Legal compliance sign-off' }); invalidateAll(); }}>{l('approveBtn', 'Approve')}</Button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
        {agrOpen && (
          <div className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3">
              <h3 className="font-bold text-slate-900">{activeCode} — {l('uploadAgrBtn', 'Register Lender Agreement')}</h3>
              <input value={agrTitle} onChange={(e) => setAgrTitle(e.target.value)} placeholder="Agreement Title *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <input value={agrNo} onChange={(e) => setAgrNo(e.target.value)} placeholder="Contract / Agreement # *" className="w-full px-3 py-2 border rounded-lg text-sm" />
              <div className="grid grid-cols-2 gap-2">
                <input type="date" value={agrStart} onChange={(e) => setAgrStart(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
                <input type="date" value={agrEnd} onChange={(e) => setAgrEnd(e.target.value)} className="px-3 py-2 border rounded-lg text-sm" />
              </div>
              <div className="flex justify-end gap-2">
                <Button variant="outline" size="sm" onClick={() => setAgrOpen(false)}>{l('cancel', 'Cancel')}</Button>
                <Button size="sm" disabled={busy || !agrTitle.trim() || !agrStart || !agrEnd} onClick={handleCreateAgreement}>{l('confirm', 'Upload')}</Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  if (tab === 'lnd-reports') {
    const items: any[] = reportsQ.data || [];
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-reports', 'Lender Integration Reports')}</h1>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/lender-management/reports?export=csv', 'lender-report.csv')}><Download className="w-3.5 h-3.5 mr-1" /> CSV</Button>
            <Button size="sm" variant="outline" onClick={() => downloadFile('/admin/lender-management/reports?export=xls', 'lender-report.xls')}><FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel</Button>
          </div>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Lender</th><th className="p-3">Onboarding</th><th className="p-3">Production</th><th className="p-3">Health</th><th className="p-3 text-right">Calls / Fail</th><th className="p-3 text-right">Products / Agr.</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.map((r) => (
                <tr key={r.lenderCode}><td className="p-3 font-bold">{r.lenderName} ({r.lenderCode})</td><td className="p-3">{st(r.onboardingStatus)}</td><td className="p-3">{st(r.productionStatus)}</td><td className="p-3">{st(r.healthStatus)}</td><td className="p-3 text-right">{r.totalRequests} / {r.failedRequests}</td><td className="p-3 text-right">{r.activeProducts} / {r.approvedAgreements}</td></tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-settings') {
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{l('tabs.lnd-settings', 'Lender Integration Settings')}</h1>
        {!currentSettings ? <Card className="p-6 text-xs">{l('loading', 'Loading settings...')}</Card> : (
          <Card className="p-5 space-y-3 max-w-2xl text-xs">
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.requireDualApprovalForProduction)} onChange={(e) => setSettingsDraft({ ...currentSettings, requireDualApprovalForProduction: e.target.checked })} /> {l('settings.dualProd', 'Require separate production activation authorization')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.requireSandboxTestsBeforeProduction)} onChange={(e) => setSettingsDraft({ ...currentSettings, requireSandboxTestsBeforeProduction: e.target.checked })} /> {l('settings.sandboxGate', 'Require passing sandbox tests prior to production activation')}</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={Boolean(currentSettings.enforceTlsForLenders)} onChange={(e) => setSettingsDraft({ ...currentSettings, enforceTlsForLenders: e.target.checked })} /> {l('settings.tlsEnforce', 'Enforce HTTPS/TLS for all external lender endpoints')}</label>
            <Button size="sm" disabled={busy} onClick={handleSaveSettings}>{l('saveSettingsBtn', 'Save Lender Settings')}</Button>
          </Card>
        )}
      </div>
    );
  }

  if (tab === 'lnd-apps' || tab === 'lnd-rejected') {
    const items: any[] = appsMonitorQ.data || [];
    return (
      <div className="space-y-4">
        <div>
          <h1 className="text-lg font-bold text-slate-900">{tab === 'lnd-rejected' ? 'Rejected Lender Applications' : 'Application Monitoring'}</h1>
          <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 px-3 py-2 rounded-lg mt-1">
            Compliance Notice: Third-party lender decisions come strictly from authorized lender APIs / signed webhooks. Admins cannot approve or override lender credit decisions.
          </p>
        </div>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">App #</th><th className="p-3">Lender</th><th className="p-3">Customer</th><th className="p-3 text-right">Requested</th><th className="p-3 text-right">Approved Limit</th><th className="p-3">KYC</th><th className="p-3">Status</th><th className="p-3">Updated</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={8} className="p-6 text-center text-slate-500">No applications found.</td></tr> : items.map((a) => (
                <tr key={a._id}>
                  <td className="p-3 font-mono font-bold">{a.applicationNumber} {a.isTestData && <Badge tone="amber">SANDBOX</Badge>}</td>
                  <td className="p-3 font-semibold">{a.lenderCode}</td>
                  <td className="p-3">{a.applicantId?.fullName || 'Customer'} ({a.applicantId?.mobile})</td>
                  <td className="p-3 text-right">{formatINR(a.requestedAmountPaise)}</td>
                  <td className="p-3 text-right font-bold">{formatINR(a.approvedLimitPaise)}</td>
                  <td className="p-3"><Badge tone={tone(a.kycStatus)}>{a.kycStatus}</Badge></td>
                  <td className="p-3"><Badge tone={tone(a.status)}>{st(a.status)}</Badge></td>
                  <td className="p-3">{formatDateIST(a.updatedAt || a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-kyc') {
    const items: any[] = kycMonitorQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">KYC Integration Monitoring (Privacy-Masked)</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">App #</th><th className="p-3">Lender</th><th className="p-3">Customer</th><th className="p-3">Method</th><th className="p-3">Session Ref</th><th className="p-3">KYC Status</th><th className="p-3">Reason</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-slate-500">No KYC sessions recorded yet.</td></tr> : items.map((k) => (
                <tr key={k._id}>
                  <td className="p-3 font-mono font-bold">{k.applicationNumber}</td>
                  <td className="p-3">{k.lenderCode}</td>
                  <td className="p-3">{k.applicantId?.fullName || 'Customer'}</td>
                  <td className="p-3">{k.kycMethod || 'provider_api'}</td>
                  <td className="p-3 font-mono">{k.kycSessionRef || '—'}</td>
                  <td className="p-3"><Badge tone={tone(k.kycStatus)}>{k.kycStatus}</Badge></td>
                  <td className="p-3 text-slate-500">{k.kycFailureReason || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-facilities') {
    const items: any[] = facilitiesMonitorQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Approved Lender Facilities</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Facility Ref</th><th className="p-3">Lender / Product</th><th className="p-3">Customer</th><th className="p-3 text-right">Approved Limit</th><th className="p-3 text-right">Available</th><th className="p-3 text-right">Outstanding</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-slate-500">No approved lender facilities yet.</td></tr> : items.map((f) => (
                <tr key={f._id}>
                  <td className="p-3 font-mono font-bold">{f.facilityRef}</td>
                  <td className="p-3">{f.lenderName} ({f.productName})</td>
                  <td className="p-3">{f.customerId?.fullName || 'Customer'} ({f.customerId?.mobile})</td>
                  <td className="p-3 text-right font-bold">{formatINR(f.approvedLimitPaise)}</td>
                  <td className="p-3 text-right text-emerald-700 font-semibold">{formatINR(f.availableCreditPaise)}</td>
                  <td className="p-3 text-right text-rose-600 font-semibold">{formatINR(f.outstandingPaise)}</td>
                  <td className="p-3"><Badge tone={tone(f.facilityStatus)}>{st(f.facilityStatus)}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-utilization' || tab === 'lnd-refunds') {
    const items: any[] = utilizationsMonitorQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">{tab === 'lnd-refunds' ? 'Lender Refund Monitoring' : 'Lender Credit Utilization'}</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Utilization Ref</th><th className="p-3">Lender</th><th className="p-3">Order #</th><th className="p-3">Customer</th><th className="p-3 text-right">Authorized</th><th className="p-3 text-right">Refunded</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-slate-500">No records found.</td></tr> : items.map((u) => (
                <tr key={u._id}>
                  <td className="p-3 font-mono font-bold">{u.utilizationRef}</td>
                  <td className="p-3">{u.lenderCode}</td>
                  <td className="p-3 font-mono">{u.orderNumber}</td>
                  <td className="p-3">{u.customerId?.fullName || 'Customer'}</td>
                  <td className="p-3 text-right font-bold">{formatINR(u.authorizedAmountPaise)}</td>
                  <td className="p-3 text-right text-emerald-700">{formatINR(u.refundAmountPaise)}</td>
                  <td className="p-3"><Badge tone={tone(u.utilizationStatus)}>{u.utilizationStatus}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  if (tab === 'lnd-repayments') {
    const items: any[] = repaymentsMonitorQ.data || [];
    return (
      <div className="space-y-4">
        <h1 className="text-lg font-bold text-slate-900">Lender Repayment Monitoring</h1>
        <Card className="overflow-x-auto">
          <table className="w-full text-xs text-left">
            <thead className="bg-slate-50 border-b text-slate-600 uppercase">
              <tr><th className="p-3">Ref</th><th className="p-3">Lender</th><th className="p-3">Customer</th><th className="p-3 text-right">Due</th><th className="p-3 text-right">Paid</th><th className="p-3">Due Date</th><th className="p-3">Status</th></tr>
            </thead>
            <tbody className="divide-y">
              {items.length === 0 ? <tr><td colSpan={7} className="p-6 text-center text-slate-500">No repayments recorded yet.</td></tr> : items.map((r) => (
                <tr key={r._id}>
                  <td className="p-3 font-mono font-bold">{r.repaymentRef}</td>
                  <td className="p-3">{r.lenderCode}</td>
                  <td className="p-3">{r.customerId?.fullName || 'Customer'}</td>
                  <td className="p-3 text-right">{formatINR(r.amountDuePaise)}</td>
                  <td className="p-3 text-right font-bold text-emerald-700">{formatINR(r.amountPaidPaise)}</td>
                  <td className="p-3">{formatDateIST(r.dueDate)}</td>
                  <td className="p-3"><Badge tone={tone(r.paymentStatus)}>{r.paymentStatus}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }

  return null;
}
