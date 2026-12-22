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
  BellRing,
  Building2,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCheck2,
  FileSignature,
  FileText,
  GitCompare,
  History,
  Landmark,
  Percent,
  Plus,
  RefreshCcw,
  RotateCcw,
  Scale,
  Send,
  Settings,
  ShieldCheck,
  Store,
  Warehouse,
  X,
  XCircle,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { usePermissions } from '../../utils/rbac';
import { formatDateIST } from '../../utils/format';

export const LEGAL_SIDEBAR_TABS = new Set([
  'legal-dashboard',
  'legal-retailer',
  'legal-wholesaler',
  'legal-lender',
  'legal-platform',
  'legal-commission',
  'legal-templates',
  'legal-signed',
  'legal-pending',
  'legal-expiry',
  'legal-versions',
  'legal-acceptances',
  'legal-audit-logs',
  'legal-settings',
]);

const TAB_TYPE_MAP: Record<string, string> = {
  'legal-retailer': 'retailer',
  'legal-wholesaler': 'wholesaler',
  'legal-lender': 'lender',
  'legal-platform': 'platform',
  'legal-commission': 'commission',
};

const ALLOWED_PLACEHOLDERS = [
  '{{agreement_id}}',
  '{{agreement_version}}',
  '{{partner_name}}',
  '{{partner_email}}',
  '{{partner_mobile}}',
  '{{business_name}}',
  '{{business_address}}',
  '{{effective_date}}',
  '{{expiry_date}}',
  '{{commission_terms}}',
];

const CHART_COLORS = ['#1d4ed8', '#059669', '#d97706', '#7c3aed', '#e11d48'];

function statusTone(status: string): 'slate' | 'blue' | 'green' | 'amber' | 'red' {
  if (['active', 'accepted', 'approved'].includes(status)) return 'green';
  if (['pending_acceptance', 'issued', 'review'].includes(status)) return 'amber';
  if (['rejected', 'expired', 'terminated'].includes(status)) return 'red';
  return 'blue';
}

async function downloadProtectedPdf(url: string, filename: string, onError: (m: string) => void) {
  try {
    const res = await api.get(url, { responseType: 'blob' });
    const blob = new Blob([res.data], { type: 'application/pdf' });
    const href = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = href;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(href);
  } catch (err) {
    onError(getApiError(err));
  }
}

export function AdminLegalManagement({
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
  const [expiryWindowDays, setExpiryWindowDays] = useState('30');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showTemplateModal, setShowTemplateModal] = useState(false);
  const [versionModalAg, setVersionModalAg] = useState<any | null>(null);
  const [compareState, setCompareState] = useState<{ agId: string; v1: number; v2: number } | null>(null);

  const [createForm, setCreateForm] = useState({
    agreementType: TAB_TYPE_MAP[tab] || 'retailer',
    title: '',
    titleHi: '',
    templateId: '',
    partnerType: 'shop' as 'shop' | 'wholesaler' | 'lender' | 'business_buyer' | 'user' | 'platform',
    partnerId: '',
    lenderCode: '',
    recipientUserId: '',
    partnerName: '',
    commissionRuleId: '',
    effectiveDate: new Date().toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
    draftContent:
      'AGREEMENT {{agreement_id}} ({{agreement_version}})\nParty: {{partner_name}} / {{business_name}}\nAddress: {{business_address}}\nEffective: {{effective_date}} until {{expiry_date}}\nCommercial Schedule: {{commission_terms}}\n\nBy confirming acceptance inside your authenticated RasahanHub session, you agree to comply with marketplace governance and applicable tax/KYC regulations.',
    draftContentHi: '',
    linkedRuleCode: '',
    rateBps: '',
  });

  const [tplForm, setTplForm] = useState({
    code: '',
    agreementType: 'retailer' as 'retailer' | 'wholesaler' | 'lender' | 'platform' | 'commission',
    title: '',
    titleHi: '',
    description: '',
    body: 'STANDARD PARTNER AGREEMENT {{agreement_id}} ({{agreement_version}})\nEntity: {{business_name}} ({{partner_name}})\nContact: {{partner_mobile}} | {{partner_email}}\nTerm: {{effective_date}} to {{expiry_date}}\nTerms: {{commission_terms}}',
    bodyHi: '',
    signatoryInfo: 'Authorized Signatory & Compliance Officer',
    acceptanceRequirements: 'Authenticated portal checkbox declaration + server timestamp verification',
  });

  const [versionForm, setVersionForm] = useState({
    changeSummary: '',
    draftContent: '',
    effectiveDate: new Date().toISOString().slice(0, 10),
    expiryDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
  });

  const [settingsDraft, setSettingsDraft] = useState<any | null>(null);

  const invalidateAll = async () => {
    await qc.invalidateQueries({ queryKey: ['admin-legal'] });
    await qc.invalidateQueries({ queryKey: ['admin-legal-sidebar-counts'] });
  };

  // Dashboard query
  const dashQ = useQuery({
    queryKey: ['admin-legal', 'dashboard'],
    enabled: tab === 'legal-dashboard',
    queryFn: async () => (await api.get('/admin/legal-management/dashboard')).data.data,
  });

  // Partners metadata for Create Modal
  const metaQ = useQuery({
    queryKey: ['admin-legal', 'partners-meta'],
    enabled: showCreateModal,
    queryFn: async () => (await api.get('/admin/legal-management/partners-meta')).data.data,
  });

  // Agreements listing query
  const isListTab =
    Boolean(TAB_TYPE_MAP[tab]) || tab === 'legal-signed' || tab === 'legal-pending' || tab === 'legal-expiry';

  const agreementsQ = useQuery({
    queryKey: ['admin-legal', 'list', tab, search, statusFilter, expiryWindowDays],
    enabled: isListTab,
    queryFn: async () => {
      const params: Record<string, string | number> = { limit: 60 };
      if (TAB_TYPE_MAP[tab]) params.agreementType = TAB_TYPE_MAP[tab];
      if (tab === 'legal-signed') params.status = 'signed_group';
      else if (tab === 'legal-pending') params.status = 'pending_group';
      else if (tab === 'legal-expiry') {
        if (expiryWindowDays === 'expired') params.status = 'expired';
        else params.expiringWithinDays = expiryWindowDays;
      } else if (statusFilter !== 'all') {
        params.status = statusFilter;
      }
      if (search.trim()) params.search = search.trim();
      return (await api.get('/admin/legal-management/agreements', { params })).data.data;
    },
  });

  const templatesQ = useQuery({
    queryKey: ['admin-legal', 'templates'],
    enabled: tab === 'legal-templates' || showCreateModal,
    queryFn: async () => (await api.get('/admin/legal-management/templates')).data.data,
  });

  const versionsQ = useQuery({
    queryKey: ['admin-legal', 'versions'],
    enabled: tab === 'legal-versions',
    queryFn: async () => (await api.get('/admin/legal-management/versions')).data.data,
  });

  const acceptancesQ = useQuery({
    queryKey: ['admin-legal', 'acceptances', search],
    enabled: tab === 'legal-acceptances',
    queryFn: async () =>
      (await api.get('/admin/legal-management/acceptances', { params: { search: search.trim() || undefined, limit: 60 } }))
        .data.data,
  });

  const auditsQ = useQuery({
    queryKey: ['admin-legal', 'audits', search],
    enabled: tab === 'legal-audit-logs',
    queryFn: async () =>
      (
        await api.get('/admin/legal-management/audit-logs', {
          params: { agreementRef: search.trim() ? search.trim().toUpperCase() : undefined, limit: 80 },
        })
      ).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-legal', 'settings'],
    enabled: tab === 'legal-settings',
    queryFn: async () => {
      const s = (await api.get('/admin/legal-management/settings')).data.data.settings;
      setSettingsDraft(s);
      return s;
    },
  });

  const detailQ = useQuery({
    queryKey: ['admin-legal', 'detail', detailId],
    enabled: Boolean(detailId),
    queryFn: async () => (await api.get(`/admin/legal-management/agreements/${detailId}`)).data.data,
  });

  const compareQ = useQuery({
    queryKey: ['admin-legal', 'compare', compareState],
    enabled: Boolean(compareState),
    queryFn: async () =>
      (
        await api.get(`/admin/legal-management/agreements/${compareState!.agId}/versions/compare`, {
          params: { v1: compareState!.v1, v2: compareState!.v2 },
        })
      ).data.data,
  });

  const openCreateForTab = () => {
    const typeForTab = (TAB_TYPE_MAP[tab] || 'retailer') as any;
    const defaultPartnerType =
      typeForTab === 'wholesaler'
        ? 'wholesaler'
        : typeForTab === 'lender'
        ? 'lender'
        : typeForTab === 'platform'
        ? 'platform'
        : 'shop';
    setCreateForm((prev) => ({
      ...prev,
      agreementType: typeForTab,
      partnerType: defaultPartnerType,
      partnerId: '',
      lenderCode: '',
      recipientUserId: '',
      partnerName: defaultPartnerType === 'platform' ? 'RasahanHub Marketplace Users' : '',
    }));
    setShowCreateModal(true);
  };

  const runAction = async (fn: () => Promise<any>, successMsg: string) => {
    try {
      await fn();
      onNotify(successMsg);
      await invalidateAll();
      if (detailId) await qc.invalidateQueries({ queryKey: ['admin-legal', 'detail', detailId] });
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  const expiryBucketsChartData = useMemo(() => {
    const b = dashQ.data?.expiryBuckets;
    if (!b) return [];
    return [
      { bucket: isHindi ? '7 दिन में' : 'Within 7d', count: b.in7Days || 0 },
      { bucket: isHindi ? '15 दिन में' : 'Within 15d', count: b.in15Days || 0 },
      { bucket: isHindi ? '30 दिन में' : 'Within 30d', count: b.in30Days || 0 },
      { bucket: isHindi ? 'समाप्त' : 'Expired', count: b.expired || 0 },
      { bucket: isHindi ? 'बिना समाप्ति' : 'No Expiry', count: b.noExpiry || 0 },
    ];
  }, [dashQ.data, isHindi]);

  const tabHeadingMap: Record<string, { en: string; hi: string }> = {
    'legal-dashboard': { en: 'Legal & Agreement Dashboard', hi: 'कानूनी एवं समझौता डैशबोर्ड' },
    'legal-retailer': { en: 'Retailer Agreements', hi: 'खुदरा विक्रेता समझौते' },
    'legal-wholesaler': { en: 'Wholesaler Agreements', hi: 'थोक विक्रेता समझौते' },
    'legal-lender': { en: 'Lender Agreements', hi: 'ऋणदाता (Lender) समझौते' },
    'legal-platform': { en: 'Platform Legal Agreements', hi: 'प्लेटफ़ॉर्म कानूनी समझौते' },
    'legal-commission': { en: 'Commercial & Commission Agreements', hi: 'कमीशन एवं वाणिज्यिक समझौते' },
    'legal-templates': { en: 'Reusable Agreement Templates', hi: 'पुन: प्रयोज्य समझौता टेम्पलेट्स' },
    'legal-signed': { en: 'Signed & Active Agreements', hi: 'हस्ताक्षरित एवं सक्रिय समझौते' },
    'legal-pending': { en: 'Pending Signature & Acceptance', hi: 'लंबित स्वीकृति समझौते' },
    'legal-expiry': { en: 'Agreement Expiry & Renewals', hi: 'समझौता समाप्ति एवं नवीनीकरण' },
    'legal-versions': { en: 'Agreement Version History', hi: 'समझौता संस्करण इतिहास' },
    'legal-acceptances': { en: 'Digital Acceptance Records', hi: 'डिजिटल स्वीकृति रिकॉर्ड' },
    'legal-audit-logs': { en: 'Immutable Legal Audit Logs', hi: 'अपरिवर्तनीय कानूनी ऑडिट लॉग' },
    'legal-settings': { en: 'Legal Governance Settings', hi: 'कानूनी शासन सेटिंग्स' },
  };
  const activeTitle = tabHeadingMap[tab] || { en: 'Legal Management', hi: 'कानूनी प्रबंधन' };

  return (
    <div className="space-y-5">
      {/* Header */}
      <Card className="p-5 flex flex-wrap items-center justify-between gap-4 bg-gradient-to-r from-slate-900 via-blue-950 to-slate-900 text-white border-0 shadow-md">
        <div>
          <div className="flex items-center gap-2 text-blue-200 text-xs font-bold uppercase tracking-wider">
            <Scale className="w-4 h-4 text-amber-400" />
            {isHindi ? 'मॉड्यूल 19 • कानूनी एवं अनुबंध शासन' : 'Module 19 • Legal & Contract Governance'}
          </div>
          <h1 className="text-xl font-black mt-1">{isHindi ? activeTitle.hi : activeTitle.en}</h1>
          <p className="text-xs text-blue-100/80 mt-0.5">
            {isHindi
              ? 'संस्करण-नियंत्रित कानूनी समझौते, शासी SHA-256 स्वीकृति प्रमाण, समाप्ति निगरानी एवं ऑडिट लॉग'
              : 'Version-immutable agreements, SHA-256 acceptance verification records, expiry tracking & append-only audit logs.'}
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
          {can('agreements.manage_templates') && (
            <Button
              size="sm"
              variant="outline"
              className="bg-white/10 border-white/25 text-white hover:bg-white/20"
              onClick={() => setShowTemplateModal(true)}
            >
              <FileText className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'नया टेम्पलेट' : 'New Template'}
            </Button>
          )}
          {can('agreements.create') && (
            <Button size="sm" variant="accent" onClick={openCreateForTab}>
              <Plus className="w-3.5 h-3.5 mr-1" />
              {isHindi ? 'समझौता बनाएँ' : 'Create Agreement'}
            </Button>
          )}
        </div>
      </Card>

      {/* DASHBOARD VIEW: 10 KPIs + 8 CHARTS + 6 LIVE SECTIONS */}
      {tab === 'legal-dashboard' && (
        <div className="space-y-6">
          {dashQ.isLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">
              {isHindi ? 'कानूनी डेटा लोड हो रहा है...' : 'Loading live legal metrics...'}
            </Card>
          ) : (
            <>
              {/* 10 KPI Cards */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  {
                    label: isHindi ? 'कुल समझौते' : 'Total Agreements',
                    value: dashQ.data?.kpis?.totalAgreements ?? 0,
                    icon: <Scale className="w-4 h-4 text-blue-600" />,
                    goto: 'legal-retailer',
                  },
                  {
                    label: isHindi ? 'सक्रिय समझौते' : 'Active Agreements',
                    value: dashQ.data?.kpis?.activeAgreements ?? 0,
                    icon: <CheckCircle2 className="w-4 h-4 text-emerald-600" />,
                    goto: 'legal-signed',
                  },
                  {
                    label: isHindi ? 'ड्राफ़्ट समझौते' : 'Draft Agreements',
                    value: dashQ.data?.kpis?.draftAgreements ?? 0,
                    icon: <FileText className="w-4 h-4 text-slate-600" />,
                    goto: 'legal-retailer',
                  },
                  {
                    label: isHindi ? 'लंबित समझौते' : 'Pending Agreements',
                    value: dashQ.data?.kpis?.pendingAgreements ?? 0,
                    icon: <Clock className="w-4 h-4 text-amber-600" />,
                    goto: 'legal-pending',
                  },
                  {
                    label: isHindi ? 'स्वीकृत / हस्ताक्षरित' : 'Signed / Accepted',
                    value: dashQ.data?.kpis?.signedAgreements ?? 0,
                    icon: <FileSignature className="w-4 h-4 text-emerald-700" />,
                    goto: 'legal-signed',
                  },
                  {
                    label: isHindi ? 'अस्वीकृत समझौते' : 'Rejected Agreements',
                    value: dashQ.data?.kpis?.rejectedAgreements ?? 0,
                    icon: <XCircle className="w-4 h-4 text-rose-600" />,
                    goto: 'legal-retailer',
                  },
                  {
                    label: isHindi ? 'समाप्त समझौते' : 'Expired Agreements',
                    value: dashQ.data?.kpis?.expiredAgreements ?? 0,
                    icon: <AlertTriangle className="w-4 h-4 text-rose-700" />,
                    goto: 'legal-expiry',
                  },
                  {
                    label: isHindi ? 'जल्द समाप्त (30 दिन)' : 'Expiring Soon (30d)',
                    value: dashQ.data?.kpis?.expiringSoon ?? 0,
                    icon: <BellRing className="w-4 h-4 text-amber-600" />,
                    goto: 'legal-expiry',
                  },
                  {
                    label: isHindi ? 'स्वीकृति प्रतीक्षारत' : 'Awaiting Acceptance',
                    value: dashQ.data?.kpis?.awaitingAcceptance ?? 0,
                    icon: <ShieldCheck className="w-4 h-4 text-blue-600" />,
                    goto: 'legal-pending',
                  },
                  {
                    label: isHindi ? 'कुल टेम्पलेट्स' : 'Total Templates',
                    value: dashQ.data?.kpis?.totalTemplates ?? 0,
                    icon: <FileCheck2 className="w-4 h-4 text-indigo-600" />,
                    goto: 'legal-templates',
                  },
                ].map((k, idx) => (
                  <button
                    key={idx}
                    onClick={() => onNavigateTab(k.goto)}
                    className="text-left p-4 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 shadow-xs transition-all"
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-slate-500">{k.label}</span>
                      {k.icon}
                    </div>
                    <div className="text-2xl font-black text-slate-900 mt-1">{k.value}</div>
                  </button>
                ))}
              </div>

              {/* Integrated Historical Records Summary Strip */}
              <Card className="p-4 flex flex-wrap items-center justify-between gap-3 bg-blue-50/70 border-blue-200 text-xs">
                <div className="font-semibold text-blue-900">
                  {isHindi
                    ? 'एकीकृत ऐतिहासिक अनुपालन (मौजूदा मॉड्यूल संरक्षित):'
                    : 'Integrated Ecosystem Compliance (Existing Modules Preserved):'}
                </div>
                <div className="flex flex-wrap gap-3 font-bold text-slate-800">
                  <span>
                    {isHindi ? 'ऋणदाता अनुबंध:' : 'Lender Agreements:'} {dashQ.data?.kpis?.lenderAgreementsTotal ?? 0}
                  </span>
                  <span>•</span>
                  <span>
                    {isHindi ? 'ऑनबोर्डिंग स्वीकृतियाँ:' : 'Onboarding Signed:'}{' '}
                    {dashQ.data?.kpis?.onboardingSignedTotal ?? 0}
                  </span>
                  <span>•</span>
                  <span>
                    {isHindi ? 'सक्रिय कमीशन नियम:' : 'Active Commission Rules:'}{' '}
                    {dashQ.data?.kpis?.activeCommissionRules ?? 0}
                  </span>
                </div>
              </Card>

              {/* 8 Real Charts Grid */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    1. {isHindi ? 'समय के साथ निर्मित व हस्ताक्षरित समझौते' : 'Agreements Created & Signed Over Time'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={dashQ.data?.charts?.createdAndSignedOverTime || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Legend />
                        <Area type="monotone" dataKey="created" stroke="#1d4ed8" fill="#dbeafe" name={isHindi ? 'निर्मित' : 'Created'} />
                        <Area type="monotone" dataKey="signed" stroke="#059669" fill="#d1fae5" name={isHindi ? 'स्वीकृत' : 'Signed'} />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    2. {isHindi ? 'लंबित बनाम स्वीकृत बनाम ड्राफ़्ट' : 'Pending vs Accepted vs Draft Agreements'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashQ.data?.charts?.pendingVsSigned || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#2563eb" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    3. {isHindi ? 'प्रकार के अनुसार वितरण' : 'Distribution by Agreement Type'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={dashQ.data?.charts?.distributionByType || []}
                          dataKey="count"
                          nameKey="type"
                          cx="50%"
                          cy="50%"
                          outerRadius={70}
                          label
                        >
                          {(dashQ.data?.charts?.distributionByType || []).map((_: any, i: number) => (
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
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    4. {isHindi ? 'मासिक समाप्ति समयरेखा' : 'Expiring Agreements Timeline'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashQ.data?.charts?.expiringByMonth || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#d97706" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    5. {isHindi ? 'समाप्ति चेतावनी बकेट (7/15/30 दिन)' : 'Expiry Alert Buckets (7d / 15d / 30d / Expired)'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={expiryBucketsChartData}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="bucket" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#e11d48" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    6. {isHindi ? 'रिटेलर समझौता स्थिति' : 'Retailer Agreement Status Breakdown'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashQ.data?.charts?.retailerStatus || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#0d9488" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    7. {isHindi ? 'थोक विक्रेता समझौता स्थिति' : 'Wholesaler Agreement Status Breakdown'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashQ.data?.charts?.wholesalerStatus || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#4f46e5" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h3 className="text-xs font-extrabold text-slate-800 mb-3">
                    8. {isHindi ? 'लेंडर समझौता स्थिति' : 'Lender Agreement Status Breakdown'}
                  </h3>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={dashQ.data?.charts?.lenderStatus || []}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="status" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} allowDecimals={false} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#7c3aed" radius={[6, 6, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>

              {/* 6 Live Sections */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {[
                  {
                    title: isHindi ? '1. हाल ही में बनाए गए समझौते' : '1. Recently Created Agreements',
                    rows: dashQ.data?.sections?.recentlyCreated || [],
                    mode: 'ag',
                  },
                  {
                    title: isHindi ? '2. हाल ही में स्वीकृत समझौते' : '2. Recently Accepted Agreements',
                    rows: dashQ.data?.sections?.recentlyAccepted || [],
                    mode: 'acc',
                  },
                  {
                    title: isHindi ? '3. लंबित डिजिटल स्वीकृति अनुरोध' : '3. Pending Acceptance Requests',
                    rows: dashQ.data?.sections?.pendingSignatures || [],
                    mode: 'ag',
                  },
                  {
                    title: isHindi ? '4. समाप्त होने वाले समझौते (30 दिन)' : '4. Expiring Agreements (30 Days)',
                    rows: dashQ.data?.sections?.expiringAgreements || [],
                    mode: 'ag',
                  },
                  {
                    title: isHindi ? '5. हालिया समझौता टेम्पलेट्स' : '5. Recent Agreement Templates',
                    rows: dashQ.data?.sections?.recentTemplates || [],
                    mode: 'tpl',
                  },
                  {
                    title: isHindi ? '6. ध्यान देने योग्य समझौते' : '6. Agreements Requiring Attention',
                    rows: dashQ.data?.sections?.attentionRequired || [],
                    mode: 'ag',
                  },
                ].map((sec, sIdx) => (
                  <Card key={sIdx} className="p-4 space-y-2">
                    <h4 className="text-xs font-black text-slate-900 uppercase tracking-wide">{sec.title}</h4>
                    {sec.rows.length === 0 ? (
                      <p className="text-xs text-slate-400 py-4 text-center">
                        {isHindi ? 'कोई रिकॉर्ड उपलब्ध नहीं' : 'No records currently available'}
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-xs">
                        {sec.rows.map((r: any) => (
                          <div key={r._id} className="py-2 flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <div className="font-bold text-slate-900 truncate">
                                {sec.mode === 'acc'
                                  ? `${r.agreementRef} • ${r.recipientName}`
                                  : sec.mode === 'tpl'
                                  ? `${r.code} • ${r.title}`
                                  : `${r.agreementRef} • ${r.title}`}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {sec.mode === 'acc'
                                  ? `${r.acceptanceRef} • v${r.agreementVersion} • ${formatDateIST(r.acceptedAt)}`
                                  : sec.mode === 'tpl'
                                  ? `${r.agreementType.toUpperCase()} • v${r.version}`
                                  : `${r.partnerName} • v${r.version}`}
                              </div>
                            </div>
                            {sec.mode === 'ag' && (
                              <div className="flex items-center gap-1.5 shrink-0">
                                <Badge tone={statusTone(r.status)}>{r.status}</Badge>
                                <Button size="sm" variant="outline" onClick={() => setDetailId(r._id)}>
                                  <Eye className="w-3 h-3" />
                                </Button>
                              </div>
                            )}
                            {sec.mode === 'acc' && <Badge tone="green">{r.acceptanceStatus}</Badge>}
                            {sec.mode === 'tpl' && <Badge tone="blue">v{r.version}</Badge>}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* AGREEMENTS LISTING (Category tabs, Signed, Pending, Expiry) */}
      {isListTab && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isHindi ? 'संदर्भ, शीर्षक या भागीदार खोजें...' : 'Search Ref, Title or Partner...'}
                className="h-9 px-3 border rounded-xl text-xs w-64"
              />
              {tab === 'legal-expiry' ? (
                <div className="flex gap-1.5">
                  {[
                    { id: '7', label: isHindi ? '7 दिन' : '7 Days' },
                    { id: '15', label: isHindi ? '15 दिन' : '15 Days' },
                    { id: '30', label: isHindi ? '30 दिन' : '30 Days' },
                    { id: 'expired', label: isHindi ? 'समाप्त' : 'Expired' },
                  ].map((b) => (
                    <Button
                      key={b.id}
                      size="sm"
                      variant={expiryWindowDays === b.id ? 'primary' : 'outline'}
                      onClick={() => setExpiryWindowDays(b.id)}
                    >
                      {b.label}
                    </Button>
                  ))}
                </div>
              ) : (
                TAB_TYPE_MAP[tab] && (
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="h-9 px-3 border rounded-xl text-xs bg-white"
                  >
                    <option value="all">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
                    <option value="draft">Draft</option>
                    <option value="review">In Review</option>
                    <option value="approved">Approved</option>
                    <option value="pending_acceptance">Pending Acceptance</option>
                    <option value="active">Active</option>
                    <option value="rejected">Rejected</option>
                    <option value="expired">Expired</option>
                    <option value="terminated">Terminated</option>
                  </select>
                )
              )}
            </div>
            <div className="text-xs font-bold text-slate-600">
              {isHindi ? 'कुल रिकॉर्ड:' : 'Total Records:'} {agreementsQ.data?.total ?? 0}
            </div>
          </div>

          {(agreementsQ.data?.items || []).length === 0 ? (
            <EmptyState
              title={isHindi ? 'कोई समझौता नहीं मिला' : 'No Agreements Found'}
              description={isHindi ? 'फ़िल्टर बदलें या टेम्पलेट से नया समझौता बनाएँ।' : 'Adjust filters or create a new agreement from a template.'}
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-y text-slate-600">
                  <tr>
                    <th className="p-2.5 text-left">Ref</th>
                    <th className="p-2.5 text-left">{isHindi ? 'शीर्षक / प्रकार' : 'Title & Type'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'भागीदार' : 'Partner / Party'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'संस्करण' : 'Version'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'प्रभावी / समाप्ति' : 'Dates'}</th>
                    <th className="p-2.5 text-left">{isHindi ? 'स्थिति' : 'Status'}</th>
                    <th className="p-2.5 text-right">{isHindi ? 'कार्रवाई' : 'Actions'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(agreementsQ.data?.items || []).map((ag: any) => (
                    <tr key={ag._id} className="hover:bg-slate-50/70">
                      <td className="p-2.5 font-mono font-bold text-blue-700">{ag.agreementRef}</td>
                      <td className="p-2.5">
                        <div className="font-bold text-slate-900">{ag.title}</div>
                        <div className="text-[11px] text-slate-500 uppercase">{ag.agreementType}</div>
                      </td>
                      <td className="p-2.5">
                        <div className="font-semibold text-slate-800">{ag.partnerName}</div>
                        <div className="text-[11px] text-slate-500">{ag.recipientEmail || ag.lenderCode || ag.partnerType}</div>
                      </td>
                      <td className="p-2.5 font-bold">v{ag.version}</td>
                      <td className="p-2.5 text-[11px]">
                        <div>Eff: {ag.effectiveDate ? String(ag.effectiveDate).slice(0, 10) : '-'}</div>
                        <div className="text-slate-500">Exp: {ag.expiryDate ? String(ag.expiryDate).slice(0, 10) : 'None'}</div>
                      </td>
                      <td className="p-2.5">
                        <Badge tone={statusTone(ag.status)}>{ag.status}</Badge>
                      </td>
                      <td className="p-2.5">
                        <div className="flex justify-end flex-wrap gap-1.5">
                          <Button size="sm" variant="outline" onClick={() => setDetailId(ag._id)}>
                            <Eye className="w-3 h-3 mr-1" />
                            {isHindi ? 'देखें' : 'View'}
                          </Button>
                          {can('agreements.export') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                downloadProtectedPdf(
                                  `/admin/legal-management/agreements/${ag._id}/pdf?version=${ag.version}`,
                                  `${ag.agreementRef}-v${ag.version}.pdf`,
                                  onNotify
                                )
                              }
                            >
                              <Download className="w-3 h-3" />
                            </Button>
                          )}
                          {ag.status === 'draft' && can('agreements.edit') && (
                            <Button
                              size="sm"
                              onClick={() =>
                                runAction(
                                  () => api.post(`/admin/legal-management/agreements/${ag._id}/submit-review`),
                                  'Submitted for legal review'
                                )
                              }
                            >
                              {isHindi ? 'समीक्षा भेजें' : 'Submit Review'}
                            </Button>
                          )}
                          {(ag.status === 'review' || ag.status === 'draft') && can('agreements.approve') && (
                            <Button
                              size="sm"
                              variant="accent"
                              onClick={() =>
                                runAction(
                                  () =>
                                    api.post(`/admin/legal-management/agreements/${ag._id}/decision`, {
                                      decision: 'approved',
                                    }),
                                  'Agreement approved'
                                )
                              }
                            >
                              {isHindi ? 'अनुमोदित करें' : 'Approve'}
                            </Button>
                          )}
                          {ag.status === 'approved' && can('agreements.issue') && (
                            <Button
                              size="sm"
                              onClick={() =>
                                runAction(
                                  () => api.post(`/admin/legal-management/agreements/${ag._id}/issue`),
                                  'Issued to recipient'
                                )
                              }
                            >
                              <Send className="w-3 h-3 mr-1" />
                              {isHindi ? 'जारी करें' : 'Issue'}
                            </Button>
                          )}
                          {['issued', 'pending_acceptance', 'expired'].includes(ag.status) &&
                            can('agreements.manage_expiry') && (
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  runAction(
                                    () => api.post(`/admin/legal-management/agreements/${ag._id}/remind`),
                                    'Reminder dispatched'
                                  )
                                }
                              >
                                <BellRing className="w-3 h-3" />
                              </Button>
                            )}
                          {['issued', 'pending_acceptance'].includes(ag.status) && can('agreements.issue') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                runAction(
                                  () =>
                                    api.post(`/admin/legal-management/agreements/${ag._id}/cancel-issue`, {
                                      reason: 'Withdrawn for legal revision',
                                    }),
                                  'Issuance withdrawn to draft'
                                )
                              }
                            >
                              {isHindi ? 'जारी रद्द करें' : 'Withdraw'}
                            </Button>
                          )}
                          {can('agreements.manage_versions') && (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => {
                                setVersionModalAg(ag);
                                setVersionForm({
                                  changeSummary: ag.status === 'expired' ? 'Annual Renewal' : `Revision v${ag.version + 1}`,
                                  draftContent: ag.draftContent || ag.immutableSnapshot,
                                  effectiveDate: new Date().toISOString().slice(0, 10),
                                  expiryDate: new Date(Date.now() + 365 * 86400000).toISOString().slice(0, 10),
                                });
                              }}
                            >
                              {ag.status === 'expired' || tab === 'legal-expiry'
                                ? isHindi
                                  ? 'नवीनीकरण'
                                  : 'Renew'
                                : isHindi
                                ? 'नया संस्करण'
                                : 'New Ver'}
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* TEMPLATES TAB */}
      {tab === 'legal-templates' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {(templatesQ.data?.items || []).map((tpl: any) => (
            <Card key={tpl._id} className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-mono font-bold text-blue-700">
                    {tpl.code} • v{tpl.version}
                  </div>
                  <h3 className="font-extrabold text-sm text-slate-900">{tpl.title}</h3>
                  {tpl.description && <p className="text-slate-500 mt-0.5">{tpl.description}</p>}
                </div>
                <Badge tone="blue">{tpl.agreementType}</Badge>
              </div>
              <pre className="p-2.5 rounded-xl bg-slate-50 border text-[11px] whitespace-pre-wrap max-h-28 overflow-y-auto font-sans">
                {tpl.body}
              </pre>
              <div className="flex flex-wrap justify-end gap-2">
                {can('agreements.manage_templates') && (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        runAction(
                          () => api.post(`/admin/legal-management/templates/${tpl._id}/duplicate`),
                          'Template duplicated'
                        )
                      }
                    >
                      <Copy className="w-3 h-3 mr-1" />
                      {isHindi ? 'प्रतिलिपि' : 'Duplicate'}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        runAction(
                          () => api.post(`/admin/legal-management/templates/${tpl._id}/archive`),
                          'Template archived'
                        )
                      }
                    >
                      <Archive className="w-3 h-3 mr-1" />
                      {isHindi ? 'संग्रहीत करें' : 'Archive'}
                    </Button>
                  </>
                )}
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* VERSION HISTORY & COMPARISON */}
      {tab === 'legal-versions' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-black text-slate-900">
              {isHindi ? 'संस्करण इतिहास (अपरिवर्तनीय स्नैपशॉट)' : 'Agreement Version History (Immutable Snapshots)'}
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 border-y">
                  <tr>
                    <th className="p-2 text-left">Ref</th>
                    <th className="p-2 text-left">Version</th>
                    <th className="p-2 text-left">Status</th>
                    <th className="p-2 text-left">Change Summary</th>
                    <th className="p-2 text-left">SHA-256 Hash</th>
                    <th className="p-2 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {(versionsQ.data?.items || []).map((v: any) => (
                    <tr key={v._id}>
                      <td className="p-2 font-mono font-bold">{v.agreementRef}</td>
                      <td className="p-2 font-bold">v{v.versionNumber}</td>
                      <td className="p-2">
                        <Badge tone={statusTone(v.status)}>{v.status}</Badge>
                      </td>
                      <td className="p-2">{v.changeSummary}</td>
                      <td className="p-2 font-mono text-[10px] text-slate-500">{String(v.contentHash || '').slice(0, 16)}…</td>
                      <td className="p-2 text-right space-x-1.5">
                        {v.versionNumber > 1 && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setCompareState({ agId: v.agreementId, v1: v.versionNumber - 1, v2: v.versionNumber })
                            }
                          >
                            <GitCompare className="w-3 h-3 mr-1" />
                            Compare v{v.versionNumber - 1} vs v{v.versionNumber}
                          </Button>
                        )}
                        {can('agreements.manage_versions') && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              runAction(
                                () =>
                                  api.post(
                                    `/admin/legal-management/agreements/${v.agreementId}/versions/${v.versionNumber}/restore`
                                  ),
                                `Restored v${v.versionNumber} cleanly as a new draft`
                              )
                            }
                          >
                            <RotateCcw className="w-3 h-3 mr-1" />
                            {isHindi ? 'ड्राफ़्ट पुनर्स्थापित करें' : 'Restore as Draft'}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {compareState && compareQ.data && (
            <Card className="p-4 space-y-3 border-blue-300 bg-blue-50/40">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-black text-blue-900">
                  Comparison: v{compareState.v1} vs v{compareState.v2}
                </h4>
                <Button size="sm" variant="outline" onClick={() => setCompareState(null)}>
                  <X className="w-3.5 h-3.5" />
                </Button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="p-3 bg-white rounded-xl border">
                  <div className="font-bold mb-1">v{compareQ.data.v1.versionNumber} — {compareQ.data.v1.status}</div>
                  <pre className="whitespace-pre-wrap font-sans text-[11px]">{compareQ.data.v1.resolvedSnapshot}</pre>
                </div>
                <div className="p-3 bg-white rounded-xl border border-emerald-200">
                  <div className="font-bold mb-1">v{compareQ.data.v2.versionNumber} — {compareQ.data.v2.status}</div>
                  <pre className="whitespace-pre-wrap font-sans text-[11px]">{compareQ.data.v2.resolvedSnapshot}</pre>
                </div>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* DIGITAL ACCEPTANCE RECORDS */}
      {tab === 'legal-acceptances' && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-slate-600">
              {isHindi
                ? 'प्रत्येक डिजिटल स्वीकृति सत्यापित पोर्टल लॉगिन, सर्वर टाइमस्टैम्प, IP और SHA-256 सामग्री हैश दर्ज करती है।'
                : 'Verified portal checkbox acceptances with authoritative server timestamps, IP/UA metadata & SHA-256 document hashes (distinguished from PKI-certified e-signatures).'}
            </p>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={isHindi ? 'संदर्भ / नाम खोजें...' : 'Search Ref / Recipient...'}
              className="h-9 px-3 border rounded-xl text-xs w-60"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-y">
                <tr>
                  <th className="p-2 text-left">Acceptance ID</th>
                  <th className="p-2 text-left">Agreement & Ver</th>
                  <th className="p-2 text-left">Recipient</th>
                  <th className="p-2 text-left">Method</th>
                  <th className="p-2 text-left">Server Timestamp</th>
                  <th className="p-2 text-left">IP & Hash</th>
                  <th className="p-2 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(acceptancesQ.data?.items || []).map((ac: any) => (
                  <tr key={ac._id}>
                    <td className="p-2 font-mono font-bold text-emerald-700">{ac.acceptanceRef}</td>
                    <td className="p-2">
                      <span className="font-bold">{ac.agreementRef}</span> • v{ac.agreementVersion}
                    </td>
                    <td className="p-2">
                      <div className="font-semibold">{ac.recipientName}</div>
                      <div className="text-[11px] text-slate-500">{ac.recipientMobile || ac.recipientEmail}</div>
                    </td>
                    <td className="p-2">
                      <Badge tone="blue">{ac.verificationMethod}</Badge>
                    </td>
                    <td className="p-2">{formatDateIST(ac.acceptedAt)}</td>
                    <td className="p-2 font-mono text-[10px]">
                      <div>{ac.ipAddress || '-'}</div>
                      <div className="text-slate-500">{String(ac.contentHash || '').slice(0, 14)}…</div>
                    </td>
                    <td className="p-2">
                      <Badge tone={ac.acceptanceStatus === 'accepted' ? 'green' : 'red'}>{ac.acceptanceStatus}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* APPEND-ONLY AUDIT LOGS */}
      {tab === 'legal-audit-logs' && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-black uppercase text-slate-700">
              {isHindi ? 'अपरिवर्तनीय कानूनी ऑडिट लॉग' : 'Append-Only Legal Audit Trail'}
            </h3>
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter Agreement Ref..."
              className="h-9 px-3 border rounded-xl text-xs w-56"
            />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 border-y">
                <tr>
                  <th className="p-2 text-left">Audit Ref</th>
                  <th className="p-2 text-left">Agreement Ref</th>
                  <th className="p-2 text-left">Action</th>
                  <th className="p-2 text-left">Actor</th>
                  <th className="p-2 text-left">Transition</th>
                  <th className="p-2 text-left">Reason & Timestamp</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(auditsQ.data?.items || []).map((a: any) => (
                  <tr key={a._id}>
                    <td className="p-2 font-mono text-[11px]">{a.auditRef}</td>
                    <td className="p-2 font-mono font-bold">{a.agreementRef || '-'}</td>
                    <td className="p-2 font-bold text-blue-700">{a.action}</td>
                    <td className="p-2">{a.actorName}</td>
                    <td className="p-2 text-[11px]">
                      {a.previousState ? `${a.previousState} → ` : ''}
                      <strong>{a.newState || '-'}</strong>
                    </td>
                    <td className="p-2 text-[11px]">
                      <div>{a.reason || '-'}</div>
                      <div className="text-slate-400">{formatDateIST(a.createdAt)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* SETTINGS TAB */}
      {tab === 'legal-settings' && settingsDraft && (
        <Card className="p-5 space-y-4 max-w-3xl">
          <h3 className="text-sm font-black text-slate-900">
            {isHindi ? 'कानूनी शासन एवं स्वीकृति नीतियाँ' : 'Legal Governance, Approval & Expiry Policies'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <label className="flex items-center gap-2 p-3 border rounded-xl">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.requireApprovalBeforeIssue)}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, requireApprovalBeforeIssue: e.target.checked })}
              />
              <span>{isHindi ? 'जारी करने से पहले स्वीकृति आवश्यक' : 'Require Legal Approval Before Issue'}</span>
            </label>
            <label className="flex items-center gap-2 p-3 border rounded-xl">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.preventSelfApproval)}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, preventSelfApproval: e.target.checked })}
              />
              <span>{isHindi ? 'स्व-अनुमोदन प्रतिबंधित करें' : 'Prevent Creator Self-Approval'}</span>
            </label>
            <label className="flex items-center gap-2 p-3 border rounded-xl">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.autoMarkExpiredOnSchedule)}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, autoMarkExpiredOnSchedule: e.target.checked })}
              />
              <span>{isHindi ? 'समाप्ति तिथि पर स्वचालित समाप्त चिह्नित करें' : 'Mark Expired Past Expiry Date'}</span>
            </label>
            <label className="flex items-center gap-2 p-3 border rounded-xl">
              <input
                type="checkbox"
                checked={Boolean(settingsDraft.autoDeactivatePartnerOnExpiry)}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, autoDeactivatePartnerOnExpiry: e.target.checked })}
              />
              <span>{isHindi ? 'समाप्ति पर भागीदार निष्क्रिय करें (वैकल्पिक)' : 'Auto-Deactivate Partner on Expiry (Explicit Policy)'}</span>
            </label>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="font-bold block mb-1">Reminder Cooldown (Hours)</label>
              <input
                type="number"
                value={settingsDraft.reminderCooldownHours ?? 24}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, reminderCooldownHours: Number(e.target.value) })}
                className="h-9 px-3 border rounded-xl w-full"
              />
            </div>
            <div>
              <label className="font-bold block mb-1">Default Acceptance Declaration (EN)</label>
              <input
                value={settingsDraft.defaultDeclarationText || ''}
                onChange={(e) => setSettingsDraft({ ...settingsDraft, defaultDeclarationText: e.target.value })}
                className="h-9 px-3 border rounded-xl w-full"
              />
            </div>
          </div>
          {can('agreements.manage_settings') && (
            <Button
              onClick={() =>
                runAction(
                  () => api.put('/admin/legal-management/settings', settingsDraft),
                  'Legal governance settings saved cleanly'
                )
              }
            >
              {isHindi ? 'सेटिंग्स सहेजें' : 'Save Legal Settings'}
            </Button>
          )}
        </Card>
      )}

      {/* AGREEMENT DETAIL & IMMUTABLE SNAPSHOT MODAL */}
      {detailId && detailQ.data?.agreement && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-4xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between border-b pb-3">
              <div>
                <div className="font-mono text-xs font-bold text-blue-700">
                  {detailQ.data.agreement.agreementRef} • v{detailQ.data.agreement.version}
                </div>
                <h2 className="text-lg font-black text-slate-900">{detailQ.data.agreement.title}</h2>
                <p className="text-xs text-slate-500">
                  {detailQ.data.agreement.partnerName} • Hash: {String(detailQ.data.agreement.contentHash || '').slice(0, 24)}…
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={statusTone(detailQ.data.agreement.status)}>{detailQ.data.agreement.status}</Badge>
                <Button size="sm" variant="outline" onClick={() => setDetailId(null)}>
                  <X className="w-4 h-4" />
                </Button>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-slate-50 border text-xs space-y-1">
              <div className="font-bold text-slate-700 uppercase">
                {isHindi ? 'अपरिवर्तनीय कानूनी पाठ (सटीक संस्करण स्नैपशॉट)' : 'Immutable Agreement Text Snapshot'}
              </div>
              <pre className="whitespace-pre-wrap font-sans text-slate-800 pt-1">
                {detailQ.data.agreement.immutableSnapshot}
              </pre>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <Card className="p-3 space-y-1.5">
                <div className="font-extrabold">Verified Acceptances ({detailQ.data.acceptances?.length || 0})</div>
                {(detailQ.data.acceptances || []).map((a: any) => (
                  <div key={a._id} className="p-2 bg-emerald-50 rounded-lg border border-emerald-200">
                    <div className="font-bold">{a.acceptanceRef} • v{a.agreementVersion}</div>
                    <div>{a.recipientName} — {a.acceptanceStatus} ({a.verificationMethod})</div>
                    <div className="text-[10px] text-slate-500">{formatDateIST(a.acceptedAt)} • IP {a.ipAddress}</div>
                  </div>
                ))}
              </Card>
              <Card className="p-3 space-y-1.5">
                <div className="font-extrabold">Recent Legal Audit Events ({detailQ.data.audits?.length || 0})</div>
                {(detailQ.data.audits || []).slice(0, 6).map((l: any) => (
                  <div key={l._id} className="p-2 bg-slate-50 rounded-lg border">
                    <div className="font-bold">{l.action}</div>
                    <div className="text-[11px] text-slate-600">{l.actorName} • {l.reason}</div>
                  </div>
                ))}
              </Card>
            </div>

            <div className="flex flex-wrap justify-between gap-2 pt-2 border-t">
              <div className="flex flex-wrap gap-2">
                {detailQ.data.agreement.status !== 'terminated' && can('agreements.terminate') && (
                  <Button
                    size="sm"
                    variant="danger"
                    onClick={() => {
                      const r = window.prompt('Enter termination reason (min 5 chars):');
                      if (r && r.trim().length >= 5) {
                        runAction(
                          () => api.post(`/admin/legal-management/agreements/${detailQ.data.agreement._id}/terminate`, { reason: r }),
                          'Agreement terminated cleanly'
                        );
                      }
                    }}
                  >
                    Terminate Agreement
                  </Button>
                )}
              </div>
              <Button
                size="sm"
                onClick={() =>
                  downloadProtectedPdf(
                    `/admin/legal-management/agreements/${detailQ.data.agreement._id}/pdf?version=${detailQ.data.agreement.version}`,
                    `${detailQ.data.agreement.agreementRef}-v${detailQ.data.agreement.version}.pdf`,
                    onNotify
                  )
                }
              >
                <Download className="w-3.5 h-3.5 mr-1" />
                Download Exact-Version PDF
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE AGREEMENT MODAL */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full max-h-[92vh] overflow-y-auto p-6 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b pb-3">
              <h2 className="text-base font-black">{isHindi ? 'नया कानूनी समझौता बनाएँ' : 'Create Versioned Legal Agreement'}</h2>
              <Button size="sm" variant="outline" onClick={() => setShowCreateModal(false)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-bold block mb-1">Agreement Type</label>
                <select
                  value={createForm.agreementType}
                  onChange={(e) => setCreateForm({ ...createForm, agreementType: e.target.value })}
                  className="h-9 px-3 border rounded-xl w-full bg-white"
                >
                  <option value="retailer">Retailer Agreement</option>
                  <option value="wholesaler">Wholesaler Agreement</option>
                  <option value="lender">Lender Agreement</option>
                  <option value="platform">Platform Agreement</option>
                  <option value="commission">Commission Agreement</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">Template (Optional)</label>
                <select
                  value={createForm.templateId}
                  onChange={(e) => {
                    const tpl = (templatesQ.data?.items || []).find((x: any) => x._id === e.target.value);
                    setCreateForm({
                      ...createForm,
                      templateId: e.target.value,
                      draftContent: tpl ? tpl.body : createForm.draftContent,
                      title: createForm.title || (tpl ? tpl.title : ''),
                    });
                  }}
                  className="h-9 px-3 border rounded-xl w-full bg-white"
                >
                  <option value="">Custom Draft</option>
                  {(templatesQ.data?.items || []).map((tpl: any) => (
                    <option key={tpl._id} value={tpl._id}>
                      {tpl.code} v{tpl.version} — {tpl.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-2">
                <label className="font-bold block mb-1">Title (English)</label>
                <input
                  value={createForm.title}
                  onChange={(e) => setCreateForm({ ...createForm, title: e.target.value })}
                  placeholder="e.g. Retailer Commercial Onboarding Agreement 2026"
                  className="h-9 px-3 border rounded-xl w-full"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">Partner Type</label>
                <select
                  value={createForm.partnerType}
                  onChange={(e) =>
                    setCreateForm({ ...createForm, partnerType: e.target.value as any, partnerId: '', lenderCode: '', recipientUserId: '' })
                  }
                  className="h-9 px-3 border rounded-xl w-full bg-white"
                >
                  <option value="shop">Retailer (Shop)</option>
                  <option value="wholesaler">Wholesaler</option>
                  <option value="lender">Lender</option>
                  <option value="business_buyer">Business Buyer / User</option>
                  <option value="platform">Platform-Wide</option>
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">Select Party</label>
                {createForm.partnerType === 'shop' && (
                  <select
                    value={createForm.partnerId}
                    onChange={(e) => setCreateForm({ ...createForm, partnerId: e.target.value })}
                    className="h-9 px-3 border rounded-xl w-full bg-white"
                  >
                    <option value="">Select Retailer Shop...</option>
                    {(metaQ.data?.shops || []).map((s: any) => (
                      <option key={s._id} value={s._id}>
                        {s.businessName || s.name} ({s.pincode})
                      </option>
                    ))}
                  </select>
                )}
                {createForm.partnerType === 'wholesaler' && (
                  <select
                    value={createForm.partnerId}
                    onChange={(e) => setCreateForm({ ...createForm, partnerId: e.target.value })}
                    className="h-9 px-3 border rounded-xl w-full bg-white"
                  >
                    <option value="">Select Wholesaler...</option>
                    {(metaQ.data?.wholesalers || []).map((w: any) => (
                      <option key={w._id} value={w._id}>
                        {w.companyName || w.businessName} ({w.pincode})
                      </option>
                    ))}
                  </select>
                )}
                {createForm.partnerType === 'lender' && (
                  <select
                    value={createForm.lenderCode}
                    onChange={(e) => setCreateForm({ ...createForm, lenderCode: e.target.value })}
                    className="h-9 px-3 border rounded-xl w-full bg-white"
                  >
                    <option value="">Select Lender...</option>
                    {(metaQ.data?.lenders || []).map((l: any) => (
                      <option key={l._id} value={l.lenderCode}>
                        {l.lenderCode} — {l.registeredBusinessName || l.lenderName}
                      </option>
                    ))}
                  </select>
                )}
                {(createForm.partnerType === 'business_buyer' || createForm.partnerType === 'user') && (
                  <select
                    value={createForm.recipientUserId}
                    onChange={(e) => setCreateForm({ ...createForm, recipientUserId: e.target.value })}
                    className="h-9 px-3 border rounded-xl w-full bg-white"
                  >
                    <option value="">Select User / Buyer...</option>
                    {(metaQ.data?.users || []).map((u: any) => (
                      <option key={u._id} value={u._id}>
                        {u.fullName} ({u.mobile})
                      </option>
                    ))}
                  </select>
                )}
                {createForm.partnerType === 'platform' && (
                  <input
                    value={createForm.partnerName}
                    onChange={(e) => setCreateForm({ ...createForm, partnerName: e.target.value })}
                    className="h-9 px-3 border rounded-xl w-full"
                  />
                )}
              </div>
              <div>
                <label className="font-bold block mb-1">Effective Date</label>
                <input
                  type="date"
                  value={createForm.effectiveDate}
                  onChange={(e) => setCreateForm({ ...createForm, effectiveDate: e.target.value })}
                  className="h-9 px-3 border rounded-xl w-full"
                />
              </div>
              <div>
                <label className="font-bold block mb-1">Expiry Date</label>
                <input
                  type="date"
                  value={createForm.expiryDate}
                  onChange={(e) => setCreateForm({ ...createForm, expiryDate: e.target.value })}
                  className="h-9 px-3 border rounded-xl w-full"
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap gap-1 mb-1.5">
                {ALLOWED_PLACEHOLDERS.map((p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => setCreateForm({ ...createForm, draftContent: `${createForm.draftContent} ${p}` })}
                    className="px-2 py-0.5 rounded bg-blue-50 text-blue-700 font-mono text-[10px] hover:bg-blue-100"
                  >
                    {p}
                  </button>
                ))}
              </div>
              <textarea
                rows={7}
                value={createForm.draftContent}
                onChange={(e) => setCreateForm({ ...createForm, draftContent: e.target.value })}
                className="w-full p-3 border rounded-xl font-sans text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowCreateModal(false)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await api.post('/admin/legal-management/agreements', {
                      agreementType: createForm.agreementType,
                      title: createForm.title,
                      titleHi: createForm.titleHi || undefined,
                      templateId: createForm.templateId || undefined,
                      partnerType: createForm.partnerType,
                      partnerId: createForm.partnerId || undefined,
                      lenderCode: createForm.lenderCode || undefined,
                      recipientUserId: createForm.recipientUserId || undefined,
                      partnerName: createForm.partnerName || undefined,
                      effectiveDate: createForm.effectiveDate,
                      expiryDate: createForm.expiryDate || undefined,
                      draftContent: createForm.draftContent,
                    });
                    setShowCreateModal(false);
                    onNotify('Agreement draft created cleanly with immutable v1 snapshot.');
                    await invalidateAll();
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                Create Draft v1
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* CREATE TEMPLATE MODAL */}
      {showTemplateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-2xl w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="text-base font-black">Save Agreement Template</h3>
              <Button size="sm" variant="outline" onClick={() => setShowTemplateModal(false)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <input
                value={tplForm.code}
                onChange={(e) => setTplForm({ ...tplForm, code: e.target.value.toUpperCase() })}
                placeholder="Template Code (e.g. RET_STD_2026)"
                className="h-9 px-3 border rounded-xl font-mono"
              />
              <select
                value={tplForm.agreementType}
                onChange={(e) => setTplForm({ ...tplForm, agreementType: e.target.value as any })}
                className="h-9 px-3 border rounded-xl bg-white"
              >
                <option value="retailer">Retailer</option>
                <option value="wholesaler">Wholesaler</option>
                <option value="lender">Lender</option>
                <option value="platform">Platform</option>
                <option value="commission">Commission</option>
              </select>
            </div>
            <input
              value={tplForm.title}
              onChange={(e) => setTplForm({ ...tplForm, title: e.target.value })}
              placeholder="Template Title"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <textarea
              rows={6}
              value={tplForm.body}
              onChange={(e) => setTplForm({ ...tplForm, body: e.target.value })}
              className="w-full p-3 border rounded-xl"
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setShowTemplateModal(false)}>
                Cancel
              </Button>
              <Button
                onClick={async () => {
                  try {
                    await api.post('/admin/legal-management/templates', tplForm);
                    setShowTemplateModal(false);
                    onNotify('Agreement template saved cleanly.');
                    await invalidateAll();
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                Save Template
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* NEW VERSION / RENEWAL MODAL */}
      {versionModalAg && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl max-w-xl w-full p-6 space-y-3 text-xs">
            <div className="flex items-center justify-between border-b pb-2">
              <h3 className="text-base font-black">
                Create v{versionModalAg.version + 1} for {versionModalAg.agreementRef}
              </h3>
              <Button size="sm" variant="outline" onClick={() => setVersionModalAg(null)}>
                <X className="w-4 h-4" />
              </Button>
            </div>
            <input
              value={versionForm.changeSummary}
              onChange={(e) => setVersionForm({ ...versionForm, changeSummary: e.target.value })}
              placeholder="Summary of legal/commercial changes"
              className="h-9 px-3 border rounded-xl w-full"
            />
            <div className="grid grid-cols-2 gap-3">
              <input
                type="date"
                value={versionForm.effectiveDate}
                onChange={(e) => setVersionForm({ ...versionForm, effectiveDate: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
              <input
                type="date"
                value={versionForm.expiryDate}
                onChange={(e) => setVersionForm({ ...versionForm, expiryDate: e.target.value })}
                className="h-9 px-3 border rounded-xl"
              />
            </div>
            <textarea
              rows={5}
              value={versionForm.draftContent}
              onChange={(e) => setVersionForm({ ...versionForm, draftContent: e.target.value })}
              className="w-full p-3 border rounded-xl"
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setVersionModalAg(null)}>
                Cancel
              </Button>
              <Button
                onClick={() =>
                  runAction(async () => {
                    await api.post(`/admin/legal-management/agreements/${versionModalAg._id}/new-version`, versionForm);
                    setVersionModalAg(null);
                  }, `Created new draft version v${versionModalAg.version + 1}`)
                }
              >
                Create Version
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
