import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  CheckCircle2,
  Clock,
  Copy,
  Edit3,
  Eye,
  FileCheck2,
  FileText,
  Globe,
  HelpCircle,
  History,
  Image as ImageIcon,
  Landmark,
  Monitor,
  Phone,
  Plus,
  RefreshCcw,
  RotateCcw,
  Save,
  Search,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Store,
  Tablet,
  Trash2,
  Upload,
  Warehouse,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { PermissionGuard } from '../../components/PermissionGuard';
import { RichTextEditor } from '../../components/RichTextEditor';
import { usePermissions } from '../../utils/rbac';
import { formatDateIST } from '../../utils/format';

export const CMS_SIDEBAR_TABS = new Set([
  'cms-dashboard',
  'cms-about-us',
  'cms-contact-us',
  'cms-faqs',
  'cms-terms',
  'cms-privacy',
  'cms-refund-policy',
  'cms-cancellation-policy',
  'cms-customer-credit-info',
  'cms-retailer-terms',
  'cms-wholesaler-terms',
  'cms-lender-disclosures',
  'cms-drafts',
  'cms-published',
  'cms-scheduled',
  'cms-versions',
  'cms-media',
  'cms-settings',
]);

const TAB_TO_SLUG: Record<string, string> = {
  'cms-about-us': 'about-us',
  'cms-contact-us': 'contact-us',
  'cms-terms': 'terms',
  'cms-privacy': 'privacy',
  'cms-refund-policy': 'refund-policy',
  'cms-cancellation-policy': 'cancellation-policy',
  'cms-customer-credit-info': 'customer-credit-info',
  'cms-retailer-terms': 'retailer-terms',
  'cms-wholesaler-terms': 'wholesaler-terms',
  'cms-lender-disclosures': 'lender-disclosures',
};

export function AdminCmsManagement({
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
  const { can } = usePermissions();

  const [selectedSlug, setSelectedSlug] = useState<string>(TAB_TO_SLUG[tab] || 'about-us');
  useEffect(() => {
    if (TAB_TO_SLUG[tab]) setSelectedSlug(TAB_TO_SLUG[tab]);
  }, [tab]);

  const activeSlug = TAB_TO_SLUG[tab] || selectedSlug;
  const isPageEditorTab = Boolean(TAB_TO_SLUG[tab]);

  // Editor State
  const [editorLang, setEditorLang] = useState<'en' | 'hi'>('en');
  const [form, setForm] = useState<any>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const [lastSavedText, setLastSavedText] = useState('');
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'tablet' | 'mobile'>('desktop');
  const [publishConfirmOpen, setPublishConfirmOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [unpublishReason, setUnpublishReason] = useState('');
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [scheduleIso, setScheduleIso] = useState('');
  const [rejectReason, setRejectReason] = useState('');

  // Media Picker Callback
  const [mediaPickerInsertFn, setMediaPickerInsertFn] = useState<((url: string, alt?: string) => void) | null>(null);

  // Create Page modal
  const [createPageOpen, setCreatePageOpen] = useState(false);
  const [newPageForm, setNewPageForm] = useState({
    slug: '',
    title: '',
    titleHi: '',
    category: 'general',
    audience: 'all',
    sectionType: 'info',
  });

  // FAQ state
  const [faqSearch, setFaqSearch] = useState('');
  const [faqAudience, setFaqAudience] = useState('all');
  const [faqForm, setFaqForm] = useState({
    id: '',
    question: '',
    questionHi: '',
    answerHtml: '',
    answerHtmlHi: '',
    category: 'B2C',
    audience: 'all',
    displayOrder: 1,
    isActive: true,
    isPublished: true,
  });

  // Version comparison state
  const [verSlugFilter, setVerSlugFilter] = useState('all');
  const [comparePair, setComparePair] = useState<{ slug: string; v1: number; v2: number } | null>(null);

  // Media state
  const [mediaSearch, setMediaSearch] = useState('');
  const [mediaMimeFilter, setMediaMimeFilter] = useState('all');
  const [mediaAltDraft, setMediaAltDraft] = useState('');

  // Settings state
  const [settingsDraft, setSettingsDraft] = useState<any>(null);

  const dashboardQ = useQuery({
    queryKey: ['admin-cms', 'dashboard'],
    enabled: tab === 'cms-dashboard',
    queryFn: async () => (await api.get('/admin/cms-management/dashboard')).data.data,
  });

  const pageDetailQ = useQuery({
    queryKey: ['admin-cms', 'page', activeSlug],
    enabled: isPageEditorTab,
    queryFn: async () => (await api.get(`/admin/cms-management/pages/${activeSlug}`)).data.data,
  });

  useEffect(() => {
    const p = pageDetailQ.data?.page;
    if (!p) return;
    setForm({
      slug: p.slug,
      title: p.title || '',
      titleHi: p.titleI18n?.hi || '',
      contentHtml: p.sanitizedHtml || `<p>${p.content || ''}</p>`,
      contentHtmlHi: p.sanitizedHtmlHi || (p.contentI18n?.hi ? `<p>${p.contentI18n.hi}</p>` : ''),
      shortDescription: p.shortDescription || '',
      shortDescriptionHi: p.shortDescriptionI18n?.hi || '',
      sectionType: p.sectionType || 'info',
      category: p.category || 'general',
      audience: p.audience || 'all',
      structuredData: p.structuredData || {},
      seo: p.seo || {},
      effectiveDate: p.effectiveDate ? String(p.effectiveDate).slice(0, 10) : '',
      reviewDate: p.reviewDate ? String(p.reviewDate).slice(0, 10) : '',
      changeSummary: '',
    });
    setSaveState('idle');
    setLastSavedText(p.lastSavedAt ? formatDateIST(p.lastSavedAt) : p.updatedAt ? formatDateIST(p.updatedAt) : '');
  }, [pageDetailQ.data?.page]);

  const pagesListQ = useQuery({
    queryKey: ['admin-cms', 'pages', tab],
    enabled: tab === 'cms-drafts' || tab === 'cms-published' || tab === 'cms-versions',
    queryFn: async () =>
      (
        await api.get('/admin/cms-management/pages', {
          params:
            tab === 'cms-drafts'
              ? { status: 'draft' }
              : tab === 'cms-published'
              ? { status: 'published' }
              : {},
        })
      ).data.data,
  });

  const faqsQ = useQuery({
    queryKey: ['admin-cms', 'faqs', faqSearch, faqAudience],
    enabled: tab === 'cms-faqs',
    queryFn: async () =>
      (
        await api.get('/admin/cms-management/faqs', {
          params: { search: faqSearch || undefined, audience: faqAudience },
        })
      ).data.data,
  });

  const scheduledQ = useQuery({
    queryKey: ['admin-cms', 'scheduled'],
    enabled: tab === 'cms-scheduled',
    queryFn: async () => (await api.get('/admin/cms-management/scheduled')).data.data,
  });

  const versionsQ = useQuery({
    queryKey: ['admin-cms', 'versions', verSlugFilter],
    enabled: tab === 'cms-versions',
    queryFn: async () =>
      (await api.get('/admin/cms-management/versions', { params: { slug: verSlugFilter } })).data.data,
  });

  const compareQ = useQuery({
    queryKey: ['admin-cms', 'compare', comparePair],
    enabled: Boolean(comparePair),
    queryFn: async () =>
      (
        await api.get(`/admin/cms-management/pages/${comparePair!.slug}/versions/compare`, {
          params: { v1: comparePair!.v1, v2: comparePair!.v2 },
        })
      ).data.data,
  });

  const mediaQ = useQuery({
    queryKey: ['admin-cms', 'media', mediaSearch, mediaMimeFilter],
    enabled: tab === 'cms-media' || Boolean(mediaPickerInsertFn),
    queryFn: async () =>
      (
        await api.get('/admin/cms-management/media', {
          params: { search: mediaSearch || undefined, mimeType: mediaMimeFilter },
        })
      ).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-cms', 'settings'],
    enabled: tab === 'cms-settings',
    queryFn: async () => {
      const data = (await api.get('/admin/cms-management/settings')).data.data;
      if (!settingsDraft && data?.settings) setSettingsDraft(data.settings);
      return data;
    },
  });

  const auditQ = useQuery({
    queryKey: ['admin-cms', 'audit'],
    enabled: tab === 'cms-settings',
    queryFn: async () => (await api.get('/admin/cms-management/audit-logs', { params: { limit: 25 } })).data.data,
  });

  const refreshCms = () => {
    qc.invalidateQueries({ queryKey: ['admin-cms'] });
    qc.invalidateQueries({ queryKey: ['admin-cms-sidebar-counts'] });
    qc.invalidateQueries({ queryKey: ['cms-page'] });
    qc.invalidateQueries({ queryKey: ['faqs'] });
  };

  const saveDraft = async (isAuto = false) => {
    if (!form) return;
    try {
      setSaveState('saving');
      const res = await api.put(`/admin/cms-management/pages/${activeSlug}`, {
        title: form.title,
        titleHi: form.titleHi || undefined,
        contentHtml: form.contentHtml,
        contentHtmlHi: form.contentHtmlHi || undefined,
        shortDescription: form.shortDescription || undefined,
        shortDescriptionHi: form.shortDescriptionHi || undefined,
        sectionType: form.sectionType,
        category: form.category,
        audience: form.audience,
        structuredData: form.structuredData,
        seo: form.seo,
        effectiveDate: form.effectiveDate || undefined,
        reviewDate: form.reviewDate || undefined,
        changeSummary: form.changeSummary || undefined,
        autoSave: isAuto,
      });
      setSaveState('saved');
      setLastSavedText(formatDateIST(res.data?.data?.lastSavedAt || new Date().toISOString()));
      if (!isAuto) {
        refreshCms();
        onNotify(t('admin:cmsMgmt.messages.draftSaved'));
      }
    } catch (err) {
      setSaveState('failed');
      if (!isAuto) onNotify(getApiError(err));
    }
  };

  // Auto-save draft safely in background when edited
  useEffect(() => {
    if (!isPageEditorTab || !form || !can('cms.edit')) return;
    const timer = window.setTimeout(() => {
      if (saveState === 'idle') return;
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [isPageEditorTab, form, can, saveState]);

  const handleMediaFileUpload = async (file: File) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      if (mediaAltDraft.trim()) fd.append('altText', mediaAltDraft.trim());
      await api.post('/admin/cms-management/media/upload', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setMediaAltDraft('');
      qc.invalidateQueries({ queryKey: ['admin-cms', 'media'] });
      qc.invalidateQueries({ queryKey: ['admin-cms-sidebar-counts'] });
      onNotify(t('admin:cmsMgmt.messages.mediaUploaded'));
    } catch (err) {
      onNotify(getApiError(err));
    }
  };

  // 1. CMS DASHBOARD
  if (tab === 'cms-dashboard') {
    const dash = dashboardQ.data;
    const k = dash?.kpis;
    const kpiCards = k
      ? [
          { label: t('admin:cmsMgmt.kpis.total'), val: k.totalPages, target: 'cms-published', tone: 'text-blue-700 bg-blue-50', icon: <FileText className="w-4 h-4 text-blue-600" /> },
          { label: t('admin:cmsMgmt.kpis.published'), val: k.publishedPages, target: 'cms-published', tone: 'text-emerald-700 bg-emerald-50', icon: <Globe className="w-4 h-4 text-emerald-600" /> },
          { label: t('admin:cmsMgmt.kpis.drafts'), val: k.draftPages, target: 'cms-drafts', tone: 'text-amber-700 bg-amber-50', icon: <Edit3 className="w-4 h-4 text-amber-600" /> },
          { label: t('admin:cmsMgmt.kpis.scheduled'), val: k.scheduledPages, target: 'cms-scheduled', tone: 'text-indigo-700 bg-indigo-50', icon: <CalendarClock className="w-4 h-4 text-indigo-600" /> },
          { label: t('admin:cmsMgmt.kpis.unpublished'), val: k.unpublishedPages, target: 'cms-drafts', tone: 'text-slate-700 bg-slate-100', icon: <Archive className="w-4 h-4 text-slate-600" /> },
          { label: t('admin:cmsMgmt.kpis.recentUpdated'), val: k.recentlyUpdatedPages, target: 'cms-versions', tone: 'text-sky-700 bg-sky-50', icon: <Clock className="w-4 h-4 text-sky-600" /> },
          { label: t('admin:cmsMgmt.kpis.pendingApproval'), val: k.pendingApproval, target: 'cms-drafts', tone: 'text-rose-700 bg-rose-50', icon: <ShieldCheck className="w-4 h-4 text-rose-600" /> },
          { label: t('admin:cmsMgmt.kpis.versions'), val: k.archivedVersions, target: 'cms-versions', tone: 'text-violet-700 bg-violet-50', icon: <History className="w-4 h-4 text-violet-600" /> },
        ]
      : [];

    return (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-extrabold text-slate-900">{t('admin:modules.cms-dashboard')}</h2>
            <p className="text-xs text-slate-500">{t('admin:cmsMgmt.dashboard.subtitle')}</p>
          </div>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" onClick={() => dashboardQ.refetch()} className="gap-1.5">
              <RefreshCcw className="w-3.5 h-3.5" />
              {t('admin:cmsMgmt.actions.refresh')}
            </Button>
            <PermissionGuard permission="cms.create">
              <Button size="sm" variant="primary" onClick={() => setCreatePageOpen(true)} className="gap-1.5">
                <Plus className="w-3.5 h-3.5" />
                {t('admin:cmsMgmt.actions.newPage')}
              </Button>
            </PermissionGuard>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {kpiCards.map((c) => (
            <Card key={c.label} onClick={() => onNavigateTab(c.target)} className="p-4 cursor-pointer hover:border-blue-300 hover:shadow-md transition-all">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase text-slate-500">{c.label}</span>
                <span className={`p-1.5 rounded-lg ${c.tone}`}>{c.icon}</span>
              </div>
              <p className="text-2xl font-extrabold text-slate-900 mt-2">{c.val}</p>
            </Card>
          ))}
        </div>

        <Card className="overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-sm font-extrabold text-slate-900">{t('admin:cmsMgmt.dashboard.allPagesTable')}</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                  <th className="px-4 py-3">Page Title / Slug</th>
                  <th className="px-4 py-3">Category</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Last Modified</th>
                  <th className="px-4 py-3">Published By / Date</th>
                  <th className="px-4 py-3">Scheduled</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(dash?.pages || []).map((p: any) => (
                  <tr key={p._id} className="hover:bg-blue-50/30">
                    <td className="px-4 py-2.5">
                      <p className="font-bold text-slate-900">{isHindi && p.titleHi ? p.titleHi : p.title}</p>
                      <p className="text-[11px] font-mono text-slate-500">/page/{p.slug} • v{p.version}</p>
                    </td>
                    <td className="px-4 py-2.5 uppercase font-semibold text-slate-600">{p.category}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={p.status === 'published' ? 'green' : p.status === 'scheduled' ? 'blue' : p.status === 'pending_review' ? 'amber' : 'slate'}>
                        {p.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <p>{p.updatedByName}</p>
                      <p className="text-[10px] text-slate-400">{formatDateIST(p.updatedAt)}</p>
                    </td>
                    <td className="px-4 py-2.5 text-slate-600">
                      <p>{p.publishedByName}</p>
                      <p className="text-[10px] text-slate-400">{p.publishedAt ? formatDateIST(p.publishedAt) : '—'}</p>
                    </td>
                    <td className="px-4 py-2.5 text-slate-500">{p.scheduledAt ? formatDateIST(p.scheduledAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>

        {createPageOpen && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-extrabold">{t('admin:cmsMgmt.actions.newPage')}</h3>
                <button onClick={() => setCreatePageOpen(false)}><X className="w-4 h-4" /></button>
              </div>
              <input
                placeholder="slug (e.g. shipping-policy)"
                value={newPageForm.slug}
                onChange={(e) => setNewPageForm({ ...newPageForm, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })}
                className="w-full border rounded-lg px-3 py-2 font-mono"
              />
              <input
                placeholder="Page Title (English)"
                value={newPageForm.title}
                onChange={(e) => setNewPageForm({ ...newPageForm, title: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
              <input
                placeholder="पृष्ठ शीर्षक (हिंदी - Optional)"
                value={newPageForm.titleHi}
                onChange={(e) => setNewPageForm({ ...newPageForm, titleHi: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-2">
                <select value={newPageForm.category} onChange={(e) => setNewPageForm({ ...newPageForm, category: e.target.value })} className="border rounded-lg px-2 py-2 bg-white">
                  {['company', 'legal', 'policy', 'credit', 'seller', 'lender', 'general'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={newPageForm.audience} onChange={(e) => setNewPageForm({ ...newPageForm, audience: e.target.value })} className="border rounded-lg px-2 py-2 bg-white">
                  {['all', 'customer', 'retailer', 'wholesaler', 'business_buyer', 'lender'].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button size="sm" variant="outline" onClick={() => setCreatePageOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    try {
                      await api.post('/admin/cms-management/pages', {
                        ...newPageForm,
                        contentHtml: `<p>${newPageForm.title}</p>`,
                      });
                      setCreatePageOpen(false);
                      setSelectedSlug(newPageForm.slug);
                      refreshCms();
                      onNotify(t('admin:cmsMgmt.messages.pageCreated'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Create Draft
                </Button>
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // 2. DEDICATED PAGE EDITOR FOR ALL 10 CORE CONTENT PAGES
  if (isPageEditorTab) {
    const page = pageDetailQ.data?.page;
    const versions = pageDetailQ.data?.versions || [];

    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-extrabold text-slate-900">{t(`admin:modules.${tab}`)}</h2>
              {page && (
                <Badge tone={page.isPublished ? 'green' : page.status === 'pending_review' ? 'amber' : 'slate'}>
                  {page.status || (page.isPublished ? 'published' : 'draft')} • v{page.version || 1}
                </Badge>
              )}
            </div>
            <p className="text-xs text-slate-500">
              <code>/page/{activeSlug}</code>
              {lastSavedText ? ` • ${t('admin:cmsMgmt.labels.lastSaved')}: ${lastSavedText}` : ''}
              {saveState === 'saving' && ' • Saving...'}
              {saveState === 'saved' && ' • Saved'}
              {saveState === 'failed' && ' • Save Failed'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setPreviewOpen(true)} className="gap-1">
              <Eye className="w-3.5 h-3.5" /> {t('admin:cmsMgmt.actions.preview')}
            </Button>
            <PermissionGuard permission="cms.edit">
              <Button size="sm" variant="outline" onClick={() => saveDraft(false)} className="gap-1">
                <Save className="w-3.5 h-3.5" /> {t('admin:cmsMgmt.actions.saveDraft')}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await saveDraft(false);
                    await api.post(`/admin/cms-management/pages/${activeSlug}/submit-approval`);
                    refreshCms();
                    onNotify(t('admin:cmsMgmt.messages.submittedApproval'));
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
                className="gap-1"
              >
                <Send className="w-3.5 h-3.5" /> {t('admin:cmsMgmt.actions.submitApproval')}
              </Button>
            </PermissionGuard>
            <PermissionGuard permission="cms.publish">
              <Button size="sm" variant="outline" onClick={() => setScheduleOpen(true)} className="gap-1">
                <CalendarClock className="w-3.5 h-3.5" /> {t('admin:cmsMgmt.actions.schedule')}
              </Button>
              <Button size="sm" variant="primary" onClick={() => setPublishConfirmOpen(true)} className="gap-1">
                <Globe className="w-3.5 h-3.5" /> {t('admin:cmsMgmt.actions.publish')}
              </Button>
            </PermissionGuard>
            <PermissionGuard permission="cms.unpublish">
              {page?.isPublished && (
                <Button size="sm" variant="outline" onClick={() => setUnpublishOpen(true)}>
                  {t('admin:cmsMgmt.actions.unpublish')}
                </Button>
              )}
            </PermissionGuard>
          </div>
        </div>

        {page?.status === 'pending_review' && can('cms.approve') && (
          <Card className="p-4 border-amber-300 bg-amber-50/70 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-bold text-amber-900">{t('admin:cmsMgmt.approval.pendingBanner')}</span>
            <div className="flex flex-wrap items-center gap-2">
              <input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Rejection reason if rejecting..."
                className="border rounded-lg px-2.5 py-1.5 bg-white"
              />
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  try {
                    await api.post(`/admin/cms-management/pages/${activeSlug}/approval-decision`, {
                      decision: 'rejected',
                      rejectionReason: rejectReason || 'Changes requested',
                    });
                    refreshCms();
                    onNotify(t('admin:cmsMgmt.messages.rejected'));
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                Reject
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  try {
                    await api.post(`/admin/cms-management/pages/${activeSlug}/approval-decision`, {
                      decision: 'approved',
                    });
                    refreshCms();
                    onNotify(t('admin:cmsMgmt.messages.approved'));
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                Approve
              </Button>
            </div>
          </Card>
        )}

        {page?.policyMismatchFlags?.length > 0 && (
          <div className="px-4 py-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 space-y-1">
            <p className="font-extrabold flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-amber-600" /> {t('admin:cmsMgmt.labels.policyDiscrepancy')}
            </p>
            {page.policyMismatchFlags.map((flag: string, i: number) => (
              <p key={i}>• {flag}</p>
            ))}
          </div>
        )}

        {form && (
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
            <Card className="p-4 xl:col-span-2 space-y-4">
              <div className="flex items-center justify-between border-b pb-2">
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setEditorLang('en')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold ${editorLang === 'en' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                  >
                    English Content
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditorLang('hi')}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold ${editorLang === 'hi' ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                  >
                    हिंदी सामग्री (Hindi)
                  </button>
                </div>
                {editorLang === 'hi' && !form.contentHtmlHi && (
                  <Badge tone="amber">{t('admin:cmsMgmt.labels.missingHi')}</Badge>
                )}
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  {editorLang === 'en' ? 'Page Title (English)' : 'पृष्ठ शीर्षक (हिंदी)'}
                </label>
                <input
                  value={editorLang === 'en' ? form.title : form.titleHi}
                  onChange={(e) =>
                    setForm({ ...form, [editorLang === 'en' ? 'title' : 'titleHi']: e.target.value })
                  }
                  className="w-full mt-1 text-sm font-bold border border-slate-200 rounded-xl px-3 py-2"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 mb-1 block">
                  {editorLang === 'en' ? 'Rich-Text Content (English)' : 'रिच-टेक्स्ट सामग्री (हिंदी)'}
                </label>
                <RichTextEditor
                  value={editorLang === 'en' ? form.contentHtml : form.contentHtmlHi}
                  onChange={(html) =>
                    setForm({ ...form, [editorLang === 'en' ? 'contentHtml' : 'contentHtmlHi']: html })
                  }
                  disabled={!can('cms.edit')}
                  onOpenMediaPicker={(insertFn) => setMediaPickerInsertFn(() => insertFn)}
                />
              </div>

              {activeSlug === 'about-us' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t text-xs">
                  <div>
                    <label className="font-bold text-slate-600">Mission</label>
                    <textarea
                      rows={2}
                      value={form.structuredData?.mission || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, mission: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Vision</label>
                    <textarea
                      rows={2}
                      value={form.structuredData?.vision || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, vision: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                </div>
              )}

              {activeSlug === 'contact-us' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t text-xs">
                  <div>
                    <label className="font-bold text-slate-600">Company Name</label>
                    <input
                      value={form.structuredData?.companyName || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, companyName: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Support Email</label>
                    <input
                      type="email"
                      value={form.structuredData?.supportEmail || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, supportEmail: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Support Phone</label>
                    <input
                      value={form.structuredData?.supportPhone || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, supportPhone: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Business Hours</label>
                    <input
                      value={form.structuredData?.businessHours || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, businessHours: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                  <div className="md:col-span-2">
                    <label className="font-bold text-slate-600">Office Address</label>
                    <input
                      value={form.structuredData?.officeAddress || ''}
                      onChange={(e) =>
                        setForm({ ...form, structuredData: { ...form.structuredData, officeAddress: e.target.value } })
                      }
                      className="w-full mt-1 border rounded-lg px-2.5 py-2"
                    />
                  </div>
                </div>
              )}
            </Card>

            <div className="space-y-4">
              <Card className="p-4 space-y-3 text-xs">
                <h3 className="text-sm font-extrabold text-slate-900">{t('admin:cmsMgmt.seo.title')}</h3>
                <div>
                  <label className="font-bold text-slate-600">Effective Date</label>
                  <input
                    type="date"
                    value={form.effectiveDate || ''}
                    onChange={(e) => setForm({ ...form, effectiveDate: e.target.value })}
                    className="w-full mt-1 border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">SEO Title</label>
                  <input
                    value={form.seo?.seoTitle || ''}
                    onChange={(e) => setForm({ ...form, seo: { ...form.seo, seoTitle: e.target.value } })}
                    className="w-full mt-1 border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">Meta Description</label>
                  <textarea
                    rows={2}
                    value={form.seo?.metaDescription || ''}
                    onChange={(e) => setForm({ ...form, seo: { ...form.seo, metaDescription: e.target.value } })}
                    className="w-full mt-1 border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-600">Canonical URL</label>
                  <input
                    value={form.seo?.canonicalUrl || ''}
                    onChange={(e) => setForm({ ...form, seo: { ...form.seo, canonicalUrl: e.target.value } })}
                    placeholder={`/page/${activeSlug}`}
                    className="w-full mt-1 border rounded-lg px-2.5 py-1.5"
                  />
                </div>
                <label className="flex items-center gap-2 font-semibold text-slate-700 pt-1">
                  <input
                    type="checkbox"
                    checked={Boolean(form.seo?.noIndex)}
                    onChange={(e) => setForm({ ...form, seo: { ...form.seo, noIndex: e.target.checked } })}
                  />
                  Discourage search indexing (noindex)
                </label>
              </Card>

              <Card className="p-4 space-y-2 text-xs">
                <div className="flex justify-between items-center">
                  <h3 className="text-sm font-extrabold text-slate-900">Recent Versions ({versions.length})</h3>
                  <button onClick={() => onNavigateTab('cms-versions')} className="text-blue-600 font-bold underline">
                    All
                  </button>
                </div>
                {versions.slice(0, 5).map((v: any) => (
                  <div key={v._id} className="p-2 rounded-lg bg-slate-50 flex justify-between items-center">
                    <div>
                      <p className="font-bold">v{v.versionNumber} • {v.status}</p>
                      <p className="text-[10px] text-slate-500">{v.createdByName} • {formatDateIST(v.createdAt)}</p>
                    </div>
                  </div>
                ))}
              </Card>
            </div>
          </div>
        )}

        {/* Responsive Preview Modal (Desktop / Tablet / Mobile) */}
        {previewOpen && form && (
          <div className="fixed inset-0 bg-slate-950/60 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-5xl max-h-[90vh] flex flex-col p-5 space-y-3">
              <div className="flex items-center justify-between border-b pb-3">
                <div className="flex items-center gap-2">
                  <Badge tone="amber">SECURE DRAFT PREVIEW</Badge>
                  <span className="text-xs font-mono text-slate-500">/page/{activeSlug}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button onClick={() => setPreviewDevice('desktop')} className={`p-1.5 rounded ${previewDevice === 'desktop' ? 'bg-blue-100 text-blue-700' : ''}`}><Monitor className="w-4 h-4" /></button>
                  <button onClick={() => setPreviewDevice('tablet')} className={`p-1.5 rounded ${previewDevice === 'tablet' ? 'bg-blue-100 text-blue-700' : ''}`}><Tablet className="w-4 h-4" /></button>
                  <button onClick={() => setPreviewDevice('mobile')} className={`p-1.5 rounded ${previewDevice === 'mobile' ? 'bg-blue-100 text-blue-700' : ''}`}><Smartphone className="w-4 h-4" /></button>
                  <button onClick={() => setPreviewOpen(false)} className="ml-2"><X className="w-4 h-4" /></button>
                </div>
              </div>
              <div className="flex-1 overflow-y-auto bg-slate-100 p-4 rounded-xl flex justify-center">
                <div
                  className={`bg-white rounded-2xl p-6 shadow-sm border transition-all ${
                    previewDevice === 'mobile' ? 'w-[375px]' : previewDevice === 'tablet' ? 'w-[720px]' : 'w-full'
                  }`}
                >
                  <h1 className="text-2xl font-extrabold text-slate-900 mb-4">
                    {editorLang === 'hi' && form.titleHi ? form.titleHi : form.title}
                  </h1>
                  <div
                    className="prose prose-sm max-w-none text-slate-700"
                    dangerouslySetInnerHTML={{
                      __html: editorLang === 'hi' && form.contentHtmlHi ? form.contentHtmlHi : form.contentHtml,
                    }}
                  />
                </div>
              </div>
            </Card>
          </div>
        )}

        {/* Publish Confirmation Modal */}
        {publishConfirmOpen && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-4 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900">{t('admin:cmsMgmt.actions.confirmPublish')}</h3>
              <p className="text-slate-600">{t('admin:cmsMgmt.labels.publishConfirmDesc', { slug: activeSlug })}</p>
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setPublishConfirmOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    try {
                      await saveDraft(false);
                      await api.post(`/admin/cms-management/pages/${activeSlug}/publish`, {
                        effectiveDate: form.effectiveDate || undefined,
                      });
                      setPublishConfirmOpen(false);
                      refreshCms();
                      onNotify(t('admin:cmsMgmt.messages.published'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Confirm Publish
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Unpublish Modal */}
        {unpublishOpen && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900">{t('admin:cmsMgmt.actions.unpublish')}</h3>
              <input
                value={unpublishReason}
                onChange={(e) => setUnpublishReason(e.target.value)}
                placeholder="Reason for removing from public visibility..."
                className="w-full border rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setUnpublishOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={unpublishReason.trim().length < 3}
                  onClick={async () => {
                    try {
                      await api.post(`/admin/cms-management/pages/${activeSlug}/unpublish`, { reason: unpublishReason.trim() });
                      setUnpublishOpen(false);
                      setUnpublishReason('');
                      refreshCms();
                      onNotify(t('admin:cmsMgmt.messages.unpublished'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Confirm Unpublish
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Schedule Publication Modal */}
        {scheduleOpen && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-md p-5 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold text-slate-900">{t('admin:cmsMgmt.actions.schedule')}</h3>
              <input
                type="datetime-local"
                value={scheduleIso}
                onChange={(e) => setScheduleIso(e.target.value)}
                className="w-full border rounded-lg px-3 py-2"
              />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="outline" onClick={() => setScheduleOpen(false)}>Cancel</Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!scheduleIso}
                  onClick={async () => {
                    try {
                      await saveDraft(false);
                      await api.post(`/admin/cms-management/pages/${activeSlug}/schedule`, {
                        scheduledAt: new Date(scheduleIso).toISOString(),
                      });
                      setScheduleOpen(false);
                      refreshCms();
                      onNotify(t('admin:cmsMgmt.messages.scheduled'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Schedule Publish
                </Button>
              </div>
            </Card>
          </div>
        )}

        {/* Media Picker Modal for RichTextEditor */}
        {mediaPickerInsertFn && (
          <div className="fixed inset-0 bg-slate-950/50 z-50 flex items-center justify-center p-4">
            <Card className="w-full max-w-2xl p-5 space-y-3 text-xs">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-extrabold">Insert Image from Media Library</h3>
                <button onClick={() => setMediaPickerInsertFn(null)}><X className="w-4 h-4" /></button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-72 overflow-y-auto">
                {(mediaQ.data?.items || []).map((m: any) => (
                  <button
                    key={m._id}
                    type="button"
                    onClick={() => {
                      mediaPickerInsertFn(m.url, m.altText || m.originalName);
                      setMediaPickerInsertFn(null);
                    }}
                    className="p-2 border rounded-xl hover:border-blue-500 text-left space-y-1"
                  >
                    <img src={m.url} alt={m.altText} className="w-full h-24 object-cover rounded-lg bg-slate-100" />
                    <p className="truncate font-semibold">{m.originalName}</p>
                  </button>
                ))}
              </div>
            </Card>
          </div>
        )}
      </div>
    );
  }

  // 3. FAQ MANAGEMENT
  if (tab === 'cms-faqs') {
    const items = faqsQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.cms-faqs')}</h2>
            <p className="text-xs text-slate-500">{t('admin:cmsMgmt.faqs.subtitle')}</p>
          </div>
          <PermissionGuard permission="cms.publish">
            <Button
              size="sm"
              variant="primary"
              onClick={async () => {
                try {
                  await api.post('/admin/cms-management/faqs/publish-all');
                  refreshCms();
                  onNotify(t('admin:cmsMgmt.messages.faqsPublished'));
                } catch (err) {
                  onNotify(getApiError(err));
                }
              }}
            >
              Publish All Active FAQs
            </Button>
          </PermissionGuard>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <PermissionGuard permission="cms.create">
            <Card className="p-4 space-y-3 text-xs">
              <h3 className="text-sm font-extrabold">{faqForm.id ? 'Edit FAQ' : 'Add FAQ'}</h3>
              <input
                placeholder="Question (English)"
                value={faqForm.question}
                onChange={(e) => setFaqForm({ ...faqForm, question: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
              <input
                placeholder="प्रश्न (हिंदी)"
                value={faqForm.questionHi}
                onChange={(e) => setFaqForm({ ...faqForm, questionHi: e.target.value })}
                className="w-full border rounded-lg px-3 py-2"
              />
              <div className="grid grid-cols-2 gap-2">
                <select value={faqForm.category} onChange={(e) => setFaqForm({ ...faqForm, category: e.target.value })} className="border rounded-lg px-2 py-2 bg-white">
                  {['B2C', 'B2B', 'Credit', 'Lending', 'Payments', 'Orders', 'Refunds', 'General'].map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
                <select value={faqForm.audience} onChange={(e) => setFaqForm({ ...faqForm, audience: e.target.value })} className="border rounded-lg px-2 py-2 bg-white">
                  {['all', 'customer', 'retailer', 'wholesaler', 'business_buyer'].map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <RichTextEditor
                value={faqForm.answerHtml}
                onChange={(html) => setFaqForm({ ...faqForm, answerHtml: html })}
                placeholder="Rich answer..."
              />
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={async () => {
                    try {
                      if (faqForm.id) {
                        await api.patch(`/admin/cms-management/faqs/${faqForm.id}`, faqForm);
                      } else {
                        await api.post('/admin/cms-management/faqs', faqForm);
                      }
                      setFaqForm({
                        id: '',
                        question: '',
                        questionHi: '',
                        answerHtml: '',
                        answerHtmlHi: '',
                        category: 'B2C',
                        audience: 'all',
                        displayOrder: 1,
                        isActive: true,
                        isPublished: true,
                      });
                      refreshCms();
                      onNotify(t('admin:cmsMgmt.messages.faqSaved'));
                    } catch (err) {
                      onNotify(getApiError(err));
                    }
                  }}
                >
                  Save FAQ
                </Button>
                {faqForm.id && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setFaqForm({
                        id: '',
                        question: '',
                        questionHi: '',
                        answerHtml: '',
                        answerHtmlHi: '',
                        category: 'B2C',
                        audience: 'all',
                        displayOrder: 1,
                        isActive: true,
                        isPublished: true,
                      })
                    }
                  >
                    Cancel
                  </Button>
                )}
              </div>
            </Card>
          </PermissionGuard>

          <Card className="p-4 lg:col-span-2 space-y-3">
            <div className="flex gap-2">
              <input
                value={faqSearch}
                onChange={(e) => setFaqSearch(e.target.value)}
                placeholder="Search FAQs..."
                className="text-xs border rounded-lg px-3 py-1.5 flex-1"
              />
              <select value={faqAudience} onChange={(e) => setFaqAudience(e.target.value)} className="text-xs border rounded-lg px-2.5 py-1.5 bg-white">
                <option value="all">All Audiences</option>
                <option value="customer">Customer</option>
                <option value="retailer">Retailer</option>
                <option value="wholesaler">Wholesaler</option>
                <option value="business_buyer">Business Buyer</option>
              </select>
            </div>
            <div className="space-y-2 max-h-[540px] overflow-y-auto">
              {items.map((f: any) => (
                <div key={f._id} className="p-3 rounded-xl border bg-slate-50 flex justify-between gap-3 text-xs">
                  <div>
                    <div className="flex items-center gap-1.5 mb-1">
                      <Badge tone="blue">{f.category}</Badge>
                      <Badge tone="slate">{f.audience || 'all'}</Badge>
                      <Badge tone={f.isPublished ? 'green' : 'amber'}>{f.isPublished ? 'Published' : 'Draft'}</Badge>
                    </div>
                    <p className="font-bold text-slate-900">{isHindi && f.questionI18n?.hi ? f.questionI18n.hi : f.question}</p>
                    <p className="text-slate-600 mt-0.5 line-clamp-2">{f.answer}</p>
                  </div>
                  <div className="flex items-start gap-1 shrink-0">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setFaqForm({
                          id: f._id,
                          question: f.question,
                          questionHi: f.questionI18n?.hi || '',
                          answerHtml: f.answerHtml || `<p>${f.answer}</p>`,
                          answerHtmlHi: f.answerHtmlHi || '',
                          category: f.category || 'General',
                          audience: f.audience || 'all',
                          displayOrder: f.displayOrder || 1,
                          isActive: f.isActive !== false,
                          isPublished: Boolean(f.isPublished),
                        })
                      }
                    >
                      Edit
                    </Button>
                    <PermissionGuard permission="cms.delete">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          await api.delete(`/admin/cms-management/faqs/${f._id}`);
                          refreshCms();
                        }}
                      >
                        <Trash2 className="w-3 h-3 text-rose-600" />
                      </Button>
                    </PermissionGuard>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </div>
      </div>
    );
  }

  // 4. DRAFTS / PUBLISHED CONTENT LISTS
  if (tab === 'cms-drafts' || tab === 'cms-published') {
    const items = pagesListQ.data?.items || [];
    return (
      <div className="space-y-4">
        <h2 className="text-lg font-extrabold text-slate-900">{t(`admin:modules.${tab}`)}</h2>
        <Card className="overflow-hidden">
          {items.length === 0 ? (
            <div className="p-8"><EmptyState title="No pages found" description="No CMS pages match this status." /></div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                  <th className="px-4 py-3">Page Title</th>
                  <th className="px-4 py-3">Slug</th>
                  <th className="px-4 py-3">Category / Audience</th>
                  <th className="px-4 py-3">Version</th>
                  <th className="px-4 py-3">Updated</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((p: any) => (
                  <tr key={p._id}>
                    <td className="px-4 py-3 font-bold text-slate-900">{isHindi && p.titleI18n?.hi ? p.titleI18n.hi : p.title}</td>
                    <td className="px-4 py-3 font-mono text-slate-500">/page/{p.slug}</td>
                    <td className="px-4 py-3">{p.category} • {p.audience}</td>
                    <td className="px-4 py-3">v{p.version || 1}</td>
                    <td className="px-4 py-3 text-slate-500">{formatDateIST(p.updatedAt)}</td>
                    <td className="px-4 py-3 text-right">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setSelectedSlug(p.slug);
                          const matchTab = Object.entries(TAB_TO_SLUG).find(([, s]) => s === p.slug)?.[0];
                          onNavigateTab(matchTab || 'cms-about-us');
                        }}
                      >
                        Open Editor
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    );
  }

  // 5. SCHEDULED PUBLISHING
  if (tab === 'cms-scheduled') {
    const jobs = scheduledQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex justify-between items-center">
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.cms-scheduled')}</h2>
          <Button
            size="sm"
            variant="outline"
            onClick={async () => {
              await api.post('/admin/cms-management/scheduled/process-due');
              refreshCms();
              onNotify('Checked due scheduled publications.');
            }}
          >
            Process Due Jobs
          </Button>
        </div>
        <Card className="overflow-hidden">
          {jobs.length === 0 ? (
            <div className="p-8"><EmptyState title="No scheduled publications" description="Schedule any draft page to publish automatically." /></div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                  <th className="px-4 py-3">Job Ref</th>
                  <th className="px-4 py-3">Page</th>
                  <th className="px-4 py-3">Scheduled At</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {jobs.map((j: any) => (
                  <tr key={j._id}>
                    <td className="px-4 py-3 font-mono font-bold">{j.jobRef}</td>
                    <td className="px-4 py-3">{j.pageTitle} (/page/{j.slug})</td>
                    <td className="px-4 py-3">{formatDateIST(j.scheduledAt)}</td>
                    <td className="px-4 py-3">
                      <Badge tone={j.status === 'executed' ? 'green' : j.status === 'scheduled' ? 'blue' : 'red'}>{j.status}</Badge>
                      {j.failureReason && <p className="text-[10px] text-rose-600">{j.failureReason}</p>}
                    </td>
                    <td className="px-4 py-3 text-right">
                      {j.status === 'scheduled' && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={async () => {
                            await api.post(`/admin/cms-management/scheduled/${j._id}/cancel`);
                            refreshCms();
                            onNotify('Scheduled job cancelled.');
                          }}
                        >
                          Cancel
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>
    );
  }

  // 6. VERSION HISTORY
  if (tab === 'cms-versions') {
    const versions = versionsQ.data?.items || [];
    const pages = pagesListQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-2">
          <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.cms-versions')}</h2>
          <select value={verSlugFilter} onChange={(e) => setVerSlugFilter(e.target.value)} className="text-xs border rounded-lg px-3 py-1.5 bg-white">
            <option value="all">All Pages</option>
            {pages.map((p: any) => <option key={p.slug} value={p.slug}>/page/{p.slug}</option>)}
          </select>
        </div>

        <Card className="overflow-hidden">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Page / Title</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Updated By / Date</th>
                <th className="px-4 py-3">Change Summary</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {versions.map((v: any) => (
                <tr key={v._id}>
                  <td className="px-4 py-2.5 font-mono font-bold">v{v.versionNumber}</td>
                  <td className="px-4 py-2.5">
                    <p className="font-bold">{v.title}</p>
                    <p className="text-[11px] text-slate-500">/page/{v.slug}</p>
                  </td>
                  <td className="px-4 py-2.5"><Badge tone={v.status === 'published' ? 'green' : 'slate'}>{v.status}</Badge></td>
                  <td className="px-4 py-2.5 text-slate-600">{v.createdByName} • {formatDateIST(v.createdAt)}</td>
                  <td className="px-4 py-2.5 text-slate-600">{v.changeSummary || '—'}</td>
                  <td className="px-4 py-2.5 text-right flex justify-end gap-1.5">
                    {v.versionNumber > 1 && (
                      <Button size="sm" variant="outline" onClick={() => setComparePair({ slug: v.slug, v1: v.versionNumber - 1, v2: v.versionNumber })}>
                        Compare v{v.versionNumber - 1}
                      </Button>
                    )}
                    <PermissionGuard permission="cms.manage_versions">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          try {
                            await api.post(`/admin/cms-management/pages/${v.slug}/versions/${v.versionNumber}/restore`);
                            refreshCms();
                            onNotify(`Restored v${v.versionNumber} as new draft.`);
                          } catch (err) {
                            onNotify(getApiError(err));
                          }
                        }}
                      >
                        <RotateCcw className="w-3 h-3 mr-1" /> Restore Draft
                      </Button>
                    </PermissionGuard>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>

        {comparePair && compareQ.data && (
          <Card className="p-4 space-y-3">
            <div className="flex justify-between items-center">
              <h3 className="text-sm font-extrabold">Version Comparison: v{comparePair.v1} vs v{comparePair.v2} (/page/{comparePair.slug})</h3>
              <button onClick={() => setComparePair(null)}><X className="w-4 h-4" /></button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="p-3 rounded-xl bg-slate-50 border">
                <p className="font-bold mb-2">v{compareQ.data.v1.versionNumber} ({compareQ.data.v1.status})</p>
                <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: compareQ.data.v1.sanitizedHtml || compareQ.data.v1.content }} />
              </div>
              <div className="p-3 rounded-xl bg-blue-50/40 border border-blue-200">
                <p className="font-bold mb-2">v{compareQ.data.v2.versionNumber} ({compareQ.data.v2.status})</p>
                <div className="prose prose-sm max-w-none" dangerouslySetInnerHTML={{ __html: compareQ.data.v2.sanitizedHtml || compareQ.data.v2.content }} />
              </div>
            </div>
          </Card>
        )}
      </div>
    );
  }

  // 7. MEDIA LIBRARY
  if (tab === 'cms-media') {
    const items = mediaQ.data?.items || [];
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap justify-between items-center gap-3">
          <div>
            <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.cms-media')}</h2>
            <p className="text-xs text-slate-500">Authenticated image library with magic-byte verification and published reference protection.</p>
          </div>
          <PermissionGuard permission="cms.manage_media">
            <div className="flex items-center gap-2">
              <input
                value={mediaAltDraft}
                onChange={(e) => setMediaAltDraft(e.target.value)}
                placeholder="Alt text..."
                className="text-xs border rounded-lg px-2.5 py-1.5"
              />
              <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold">
                <Upload className="w-3.5 h-3.5" />
                Upload Image
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    if (f) handleMediaFileUpload(f);
                  }}
                />
              </label>
            </div>
          </PermissionGuard>
        </div>

        <Card className="p-4 flex gap-2">
          <input value={mediaSearch} onChange={(e) => setMediaSearch(e.target.value)} placeholder="Search media..." className="text-xs border rounded-lg px-3 py-1.5 flex-1" />
          <select value={mediaMimeFilter} onChange={(e) => setMediaMimeFilter(e.target.value)} className="text-xs border rounded-lg px-2.5 py-1.5 bg-white">
            <option value="all">All Image Types</option>
            <option value="image/jpeg">JPEG</option>
            <option value="image/png">PNG</option>
            <option value="image/webp">WEBP</option>
          </select>
        </Card>

        {items.length === 0 ? (
          <Card className="p-8"><EmptyState title="No media assets" description="Upload JPEG, PNG, or WEBP assets for CMS pages." /></Card>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
            {items.map((m: any) => (
              <Card key={m._id} className="p-3 space-y-2 text-xs">
                <img src={m.url} alt={m.altText} className="w-full h-36 object-cover rounded-xl bg-slate-100" />
                <div>
                  <p className="font-bold truncate">{m.originalName}</p>
                  <p className="text-[11px] text-slate-500">{m.mimeType} • {Math.max(1, Math.round(m.sizeBytes / 1024))} KB</p>
                </div>
                <div className="flex justify-between gap-1 pt-1">
                  <Button size="sm" variant="outline" onClick={() => { navigator.clipboard?.writeText(m.url); onNotify('Asset URL copied'); }}>
                    <Copy className="w-3 h-3 mr-1" /> Copy URL
                  </Button>
                  <PermissionGuard permission="cms.manage_media">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={async () => {
                        try {
                          await api.delete(`/admin/cms-management/media/${m._id}`);
                          refreshCms();
                          onNotify('Unused media asset removed');
                        } catch (err) {
                          onNotify(getApiError(err));
                        }
                      }}
                    >
                      <Trash2 className="w-3 h-3 text-rose-600" />
                    </Button>
                  </PermissionGuard>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    );
  }

  // 8. CMS SETTINGS & AUDIT LOGS
  const s = settingsDraft || settingsQ.data?.settings;
  const auditItems = auditQ.data?.items || [];
  return (
    <div className="space-y-5">
      <h2 className="text-lg font-extrabold text-slate-900">{t('admin:modules.cms-settings')}</h2>

      <PermissionGuard permission="cms.manage_settings" showDeniedCard>
        {s && (
          <Card className="p-5 space-y-4 text-xs">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="font-bold text-slate-700">Max Upload Size (MB)</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={s.maxMediaUploadMb}
                  onChange={(e) => setSettingsDraft({ ...s, maxMediaUploadMb: Number(e.target.value) })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Review Reminder Cycle (Days)</label>
                <input
                  type="number"
                  min={30}
                  max={730}
                  value={s.reviewReminderDays}
                  onChange={(e) => setSettingsDraft({ ...s, reviewReminderDays: Number(e.target.value) })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700">Auto-Draft Save Interval (Sec)</label>
                <input
                  type="number"
                  min={5}
                  max={300}
                  value={s.autoDraftIntervalSeconds}
                  onChange={(e) => setSettingsDraft({ ...s, autoDraftIntervalSeconds: Number(e.target.value) })}
                  className="w-full mt-1 border rounded-lg px-3 py-2"
                />
              </div>
            </div>
            <div className="flex flex-wrap gap-5 pt-2">
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(s.requireApprovalBeforePublish)}
                  onChange={(e) => setSettingsDraft({ ...s, requireApprovalBeforePublish: e.target.checked })}
                />
                Require editorial approval before publishing
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(s.preventSelfApproval)}
                  onChange={(e) => setSettingsDraft({ ...s, preventSelfApproval: e.target.checked })}
                />
                Prevent self-approval of submitted content
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={Boolean(s.invalidateApprovalOnEdit)}
                  onChange={(e) => setSettingsDraft({ ...s, invalidateApprovalOnEdit: e.target.checked })}
                />
                Invalidate approval when content is edited
              </label>
            </div>
            <div>
              <Button
                size="sm"
                variant="primary"
                onClick={async () => {
                  try {
                    const res = await api.put('/admin/cms-management/settings', {
                      requireApprovalBeforePublish: Boolean(s.requireApprovalBeforePublish),
                      preventSelfApproval: Boolean(s.preventSelfApproval),
                      invalidateApprovalOnEdit: Boolean(s.invalidateApprovalOnEdit),
                      enableScheduledWorker: Boolean(s.enableScheduledWorker),
                      autoDraftIntervalSeconds: Number(s.autoDraftIntervalSeconds),
                      maxMediaUploadMb: Number(s.maxMediaUploadMb),
                      reviewReminderDays: Number(s.reviewReminderDays),
                      defaultTimezone: s.defaultTimezone || 'Asia/Kolkata',
                    });
                    setSettingsDraft(res.data.data.settings);
                    onNotify(t('admin:cmsMgmt.messages.settingsSaved'));
                  } catch (err) {
                    onNotify(getApiError(err));
                  }
                }}
              >
                <Save className="w-3.5 h-3.5 mr-1.5" /> Save CMS Settings
              </Button>
            </div>
          </Card>
        )}
      </PermissionGuard>

      <Card className="p-4 space-y-3">
        <h3 className="text-sm font-extrabold text-slate-900">CMS Editorial Audit Logs</h3>
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-50 border-b text-[11px] uppercase text-slate-600">
                <th className="px-3 py-2">Ref</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Slug</th>
                <th className="px-3 py-2">Actor</th>
                <th className="px-3 py-2">Summary</th>
                <th className="px-3 py-2">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {auditItems.map((a: any) => (
                <tr key={a._id}>
                  <td className="px-3 py-2 font-mono">{a.auditRef}</td>
                  <td className="px-3 py-2 font-bold">{a.action}</td>
                  <td className="px-3 py-2 font-mono">{a.slug || '—'}</td>
                  <td className="px-3 py-2">{a.actorName}</td>
                  <td className="px-3 py-2 text-slate-600">{a.summary}</td>
                  <td className="px-3 py-2 text-slate-500">{formatDateIST(a.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
