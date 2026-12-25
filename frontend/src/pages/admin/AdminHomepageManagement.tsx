import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  CheckCircle2,
  Eye,
  Flame,
  GripVertical,
  Image as ImageIcon,
  Layers,
  LayoutDashboard,
  Monitor,
  Plus,
  RefreshCcw,
  Save,
  Smartphone,
  Sparkles,
  Store,
  Tag,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, API_BASE_URL, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const HOMEPAGE_SIDEBAR_TABS = new Set([
  'hm-dashboard',
  'hm-banners',
  'hm-categories',
  'hm-brands',
  'hm-featured',
  'hm-nearby-shops',
  'hm-best-sellers',
  'hm-special-offers',
  'hm-flash-sales',
  'hm-recommendations',
  'hm-visibility',
  'hm-layout',
  'hm-scheduling',
  'hm-preview',
  'hm-settings',
  'hm-history',
]);

interface Props {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab: (tab: string) => void;
}

export function AdminHomepageManagement({ tab, onNotify, onNavigateTab }: Props) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [previewDevice, setPreviewDevice] = useState<'desktop' | 'mobile'>('desktop');
  const [previewPincode, setPreviewPincode] = useState('462001');
  const [dragKey, setDragKey] = useState<string | null>(null);

  const label = (en: string, hi: string) => (isHindi ? hi : en);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['admin-homepage-dashboard'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-banners'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-categories'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-brands'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-featured'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-shops'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-offers'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-sections'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-preview'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-settings'] });
    void qc.invalidateQueries({ queryKey: ['admin-homepage-history'] });
    void qc.invalidateQueries({ queryKey: ['homepage-feed'] });
  };

  // Queries
  const dashQ = useQuery({
    queryKey: ['admin-homepage-dashboard'],
    queryFn: async () => (await api.get('/admin/homepage/dashboard')).data.data,
    enabled: tab === 'hm-dashboard',
  });

  const bannersQ = useQuery({
    queryKey: ['admin-homepage-banners'],
    queryFn: async () => (await api.get('/admin/homepage/banners')).data.data,
    enabled: tab === 'hm-banners',
  });

  const categoriesQ = useQuery({
    queryKey: ['admin-homepage-categories'],
    queryFn: async () => (await api.get('/admin/homepage/categories')).data.data,
    enabled: tab === 'hm-categories',
  });

  const brandsQ = useQuery({
    queryKey: ['admin-homepage-brands'],
    queryFn: async () => (await api.get('/admin/homepage/brands')).data.data,
    enabled: tab === 'hm-brands',
  });

  const featuredQ = useQuery({
    queryKey: ['admin-homepage-featured'],
    queryFn: async () => (await api.get('/admin/homepage/featured-products')).data.data,
    enabled: tab === 'hm-featured',
  });

  const shopsQ = useQuery({
    queryKey: ['admin-homepage-shops'],
    queryFn: async () => (await api.get('/admin/homepage/nearby-shops')).data.data,
    enabled: tab === 'hm-nearby-shops',
  });

  const offersQ = useQuery({
    queryKey: ['admin-homepage-offers'],
    queryFn: async () => (await api.get('/admin/homepage/offers-flash')).data.data,
    enabled: tab === 'hm-special-offers' || tab === 'hm-flash-sales',
  });

  const sectionsQ = useQuery({
    queryKey: ['admin-homepage-sections'],
    queryFn: async () => (await api.get('/admin/homepage/sections')).data.data,
    enabled: [
      'hm-visibility',
      'hm-layout',
      'hm-scheduling',
      'hm-best-sellers',
      'hm-recommendations',
      'hm-special-offers',
      'hm-flash-sales',
      'hm-featured',
      'hm-categories',
      'hm-brands',
      'hm-nearby-shops',
    ].includes(tab),
  });

  const previewQ = useQuery({
    queryKey: ['admin-homepage-preview', previewPincode],
    queryFn: async () => (await api.get(`/admin/homepage/preview?pincode=${previewPincode}`)).data.data,
    enabled: tab === 'hm-preview',
  });

  const settingsQ = useQuery({
    queryKey: ['admin-homepage-settings'],
    queryFn: async () => (await api.get('/admin/homepage/settings')).data.data,
    enabled: tab === 'hm-settings',
  });

  const historyQ = useQuery({
    queryKey: ['admin-homepage-history'],
    queryFn: async () => (await api.get('/admin/homepage/history')).data.data,
    enabled: tab === 'hm-history',
  });

  // Banner creation state
  const [bannerForm, setBannerForm] = useState({
    title: '',
    titleHi: '',
    subtitle: '',
    desktopImageUrl: '',
    mobileImageUrl: '',
    ctaText: 'Shop Now',
    ctaDestination: '/marketplace',
    displayPosition: 'hero',
    displayPriority: '10',
    targetPincodes: '',
    startsAt: new Date().toISOString().slice(0, 16),
    endsAt: new Date(Date.now() + 30 * 86400_000).toISOString().slice(0, 16),
  });

  // Layout order local state
  const [layoutOrder, setLayoutOrder] = useState<string[]>([]);
  useEffect(() => {
    const ord = sectionsQ.data?.config?.draftLayoutOrder;
    if (Array.isArray(ord)) setLayoutOrder(ord);
  }, [sectionsQ.data?.config?.draftLayoutOrder]);

  // Global settings local state
  const [globalSettings, setGlobalSettings] = useState({
    defaultGuestPincode: '462001',
    enableGuestCart: true,
    enableAnalyticsTracking: true,
    autoRefreshSeconds: '30',
    defaultRankingWindowDays: '30',
    heroAutoRotateMs: '5000',
  });
  useEffect(() => {
    if (settingsQ.data) {
      setGlobalSettings({
        defaultGuestPincode: settingsQ.data.defaultGuestPincode || '462001',
        enableGuestCart: settingsQ.data.enableGuestCart !== false,
        enableAnalyticsTracking: settingsQ.data.enableAnalyticsTracking !== false,
        autoRefreshSeconds: String(settingsQ.data.autoRefreshSeconds ?? 30),
        defaultRankingWindowDays: String(settingsQ.data.defaultRankingWindowDays ?? 30),
        heroAutoRotateMs: String(settingsQ.data.heroAutoRotateMs ?? 5000),
      });
    }
  }, [settingsQ.data]);

  const publishLive = async () => {
    setBusy(true);
    try {
      const res = await api.post('/admin/homepage/publish');
      onNotify(res.data.message || label('Homepage published live', 'होमपेज लाइव प्रकाशित किया गया'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const discardDraft = async () => {
    setBusy(true);
    try {
      await api.post('/admin/homepage/discard-draft');
      onNotify(label('Draft changes discarded', 'ड्राफ़्ट परिवर्तन रद्द किए गए'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const updateSectionDraft = async (key: string, patch: Record<string, unknown>) => {
    setBusy(true);
    try {
      await api.patch(`/admin/homepage/sections/${key}`, patch);
      onNotify(label(`Saved draft for ${key}`, `${key} का ड्राफ़्ट सहेजा गया`));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const uploadBannerFile = async (file: File, targetField: 'desktopImageUrl' | 'mobileImageUrl') => {
    setBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const res = await api.post('/admin/homepage/banners/upload-image', fd, {
        headers: { 'Content-Type': 'multipart/form-data' },
      });
      setBannerForm((p) => ({ ...p, [targetField]: res.data.data.url }));
      onNotify(label('Banner image uploaded', 'बैनर छवि अपलोड की गई'));
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const createBanner = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const pins = bannerForm.targetPincodes
        .split(',')
        .map((s) => s.trim())
        .filter((s) => /^\d{6}$/.test(s));
      await api.post('/admin/homepage/banners', {
        title: bannerForm.title,
        titleHi: bannerForm.titleHi || undefined,
        subtitle: bannerForm.subtitle || undefined,
        desktopImageUrl: bannerForm.desktopImageUrl,
        mobileImageUrl: bannerForm.mobileImageUrl || undefined,
        ctaText: bannerForm.ctaText || 'Shop Now',
        ctaDestination: bannerForm.ctaDestination || '/marketplace',
        displayPosition: bannerForm.displayPosition,
        displayPriority: Number(bannerForm.displayPriority) || 10,
        targetPincodes: pins,
        startsAt: new Date(bannerForm.startsAt).toISOString(),
        endsAt: new Date(bannerForm.endsAt).toISOString(),
        isActive: true,
      });
      setBannerForm({
        ...bannerForm,
        title: '',
        titleHi: '',
        subtitle: '',
        desktopImageUrl: '',
        mobileImageUrl: '',
      });
      onNotify(label('Promotional banner created and synced live', 'प्रमोशनल बैनर बनाया और लाइव सिंक किया गया'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const saveLayoutOrder = async (nextOrder: string[]) => {
    setLayoutOrder(nextOrder);
    setBusy(true);
    try {
      await api.patch('/admin/homepage/layout/reorder', { order: nextOrder });
      onNotify(label('Draft layout order saved — click Publish Live to push to storefront', 'ड्राफ़्ट लेआउट क्रम सहेजा गया'));
      invalidateAll();
    } catch (err) {
      onNotify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const sectionsList = (sectionsQ.data?.sections || []) as Array<any>;
  const findSec = (key: string) => sectionsList.find((s) => s.key === key);

  return (
    <div className="space-y-4">
      {/* Persistent Draft / Publish Control Header */}
      <Card className="p-3.5 border border-blue-200/80 bg-gradient-to-r from-white via-blue-50/50 to-amber-50/40 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-black text-slate-900">
              {label('Customer Homepage Command Center', 'ग्राहक होमपेज नियंत्रण केंद्र')}
            </h2>
            {sectionsQ.data?.config?.hasUnpublishedChanges || dashQ.data?.config?.hasUnpublishedChanges ? (
              <Badge tone="amber">{label('Unpublished Draft Changes', 'अप्रकाशित ड्राफ़्ट')}</Badge>
            ) : (
              <Badge tone="green">{label('Live Synced', 'लाइव सिंक')}</Badge>
            )}
          </div>
          <p className="text-xs text-slate-600">
            {label(
              'Configure sections, banners, layout order, visibility & preview before publishing to customers in real time.',
              'ग्राहक होमपेज के सेक्शन, बैनर, क्रम और दृश्यता को ड्राफ़्ट में जांचें और लाइव प्रकाशित करें।'
            )}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="ghost" onClick={() => onNavigateTab('hm-preview')}>
            <Eye className="w-3.5 h-3.5 mr-1" /> {label('Preview', 'पूर्वावलोकन')}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={discardDraft}>
            {label('Discard Draft', 'ड्राफ़्ट रद्द')}
          </Button>
          <Button size="sm" disabled={busy} onClick={publishLive}>
            <CheckCircle2 className="w-3.5 h-3.5 mr-1" /> {label('Publish Live', 'लाइव प्रकाशित करें')}
          </Button>
        </div>
      </Card>

      {/* 1. HOMEPAGE DASHBOARD */}
      {tab === 'hm-dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              [label('Active Sections', 'सक्रिय सेक्शन'), `${dashQ.data?.kpis?.activeSections ?? 0}/${dashQ.data?.kpis?.totalSections ?? 10}`],
              [label('Published Banners', 'प्रकाशित बैनर'), dashQ.data?.kpis?.publishedBanners ?? 0],
              [label('Scheduled Banners', 'निर्धारित बैनर'), dashQ.data?.kpis?.scheduledBanners ?? 0],
              [label('Featured Products', 'विशेष उत्पाद'), dashQ.data?.kpis?.featuredProducts ?? 0],
              [label('Featured Brands', 'विशेष ब्रांड'), dashQ.data?.kpis?.featuredBrands ?? 0],
              [label('Active Promotions', 'सक्रिय प्रमोशन'), dashQ.data?.kpis?.activePromotions ?? 0],
              [label('Active Flash Sales', 'सक्रिय फ़्लैश सेल'), dashQ.data?.kpis?.activeFlashSales ?? 0],
              [label('Homepage Views (7d)', 'होमपेज व्यू (7d)'), dashQ.data?.kpis?.homepageViews ?? 0],
              [label('Banner Impressions', 'बैनर इम्प्रेशन'), dashQ.data?.kpis?.bannerImpressions ?? 0],
              [label('Product & Banner Clicks', 'कुल क्लिक'), dashQ.data?.kpis?.homepageClicks ?? 0],
              [label('Add-to-Cart Events', 'कार्ट इवेंट'), dashQ.data?.kpis?.addToCartEvents ?? 0],
              [label('Conversion Rate', 'रूपांतरण दर'), `${dashQ.data?.kpis?.conversionRatePct ?? 0}%`],
            ].map(([k, v], i) => (
              <Card key={i} className="p-3.5 border border-slate-200">
                <div className="text-[11px] font-bold uppercase text-slate-500">{k}</div>
                <div className="text-xl font-black text-slate-900 mt-1">{v}</div>
              </Card>
            ))}
          </div>

          <Card className="p-4 border border-slate-200">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-bold text-sm text-slate-900">{label('Recent Homepage Changes', 'हालिया होमपेज परिवर्तन')}</h3>
              <Button size="sm" variant="ghost" onClick={() => dashQ.refetch()}>
                <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {label('Refresh', 'रीफ़्रेश')}
              </Button>
            </div>
            {(dashQ.data?.recentActivity || []).length > 0 ? (
              <div className="divide-y divide-slate-100 text-xs">
                {(dashQ.data?.recentActivity || []).map((a: any) => (
                  <div key={a._id} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <span className="font-bold text-slate-800">{a.summary}</span>
                      <span className="ml-2 text-slate-500">• {a.actorName}</span>
                    </div>
                    <span className="text-slate-500 whitespace-nowrap">{formatDateIST(a.createdAt)}</span>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-xs text-slate-500 py-4 text-center">{label('No homepage activity recorded yet.', 'कोई गतिविधि दर्ज नहीं है।')}</div>
            )}
          </Card>
        </div>
      )}

      {/* 2. HERO BANNERS */}
      {tab === 'hm-banners' && (
        <div className="space-y-4">
          <Card className="p-4 border border-slate-200 space-y-3">
            <h3 className="font-bold text-sm text-slate-900">{label('Create Promotional Banner', 'प्रमोशनल बैनर बनाएँ')}</h3>
            <form onSubmit={createBanner} className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
              <input required placeholder="Banner Title (EN) *" value={bannerForm.title} onChange={(e) => setBannerForm((p) => ({ ...p, title: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder="Title (HI)" value={bannerForm.titleHi} onChange={(e) => setBannerForm((p) => ({ ...p, titleHi: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder="Subtitle / Offer text" value={bannerForm.subtitle} onChange={(e) => setBannerForm((p) => ({ ...p, subtitle: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <div className="flex gap-2 items-center">
                <input required placeholder="Desktop Image URL *" value={bannerForm.desktopImageUrl} onChange={(e) => setBannerForm((p) => ({ ...p, desktopImageUrl: e.target.value }))} className="flex-1 px-3 py-2 rounded-lg border border-slate-300" />
                <label className="px-2.5 py-2 rounded-lg bg-slate-100 hover:bg-blue-50 cursor-pointer font-bold inline-flex items-center gap-1">
                  <Upload className="w-3.5 h-3.5" />
                  <input type="file" accept=".jpg,.jpeg,.png,.webp" className="hidden" onChange={(e) => e.target.files?.[0] && uploadBannerFile(e.target.files[0], 'desktopImageUrl')} />
                </label>
              </div>
              <input placeholder="Mobile Image URL (optional)" value={bannerForm.mobileImageUrl} onChange={(e) => setBannerForm((p) => ({ ...p, mobileImageUrl: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder="CTA Destination (e.g. /marketplace)" value={bannerForm.ctaDestination} onChange={(e) => setBannerForm((p) => ({ ...p, ctaDestination: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input placeholder="Target PIN Codes (comma-separated)" value={bannerForm.targetPincodes} onChange={(e) => setBannerForm((p) => ({ ...p, targetPincodes: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input type="datetime-local" value={bannerForm.startsAt} onChange={(e) => setBannerForm((p) => ({ ...p, startsAt: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <input type="datetime-local" value={bannerForm.endsAt} onChange={(e) => setBannerForm((p) => ({ ...p, endsAt: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
              <div className="md:col-span-3 flex justify-end">
                <Button type="submit" disabled={busy}><Plus className="w-3.5 h-3.5 mr-1" /> {label('Create Banner', 'बैनर बनाएँ')}</Button>
              </div>
            </form>
          </Card>

          <Card className="p-4 border border-slate-200 space-y-2">
            <h3 className="font-bold text-sm text-slate-900">{label('Configured Banners', 'कॉन्फ़िगर किए गए बैनर')}</h3>
            {(bannersQ.data || []).map((b: any) => (
              <div key={b._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-3 min-w-0">
                  {b.desktopImageUrl && (
                    <img
                      src={b.desktopImageUrl.startsWith('/api') ? `${API_BASE_URL.replace(/\/api$/, '')}${b.desktopImageUrl}` : b.desktopImageUrl}
                      alt={b.title}
                      className="w-16 h-10 rounded-lg object-cover border border-slate-200"
                    />
                  )}
                  <div className="min-w-0">
                    <div className="font-bold text-slate-900 truncate">{b.title}</div>
                    <div className="text-slate-500">
                      {b.ctaDestination} • Priority {b.displayPriority} • {b.impressions || 0} views / {b.clicks || 0} clicks
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={b.lifecycleStatus === 'active' ? 'green' : b.lifecycleStatus === 'scheduled' ? 'blue' : 'amber'}>
                    {b.lifecycleStatus}
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/admin/homepage/banners/${b._id}`, { isActive: !b.isActive });
                      invalidateAll();
                    }}
                  >
                    {b.isActive ? label('Pause', 'रोकें') : label('Activate', 'सक्रिय करें')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.delete(`/admin/homepage/banners/${b._id}`);
                      invalidateAll();
                    }}
                  >
                    <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                  </Button>
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 3. CATEGORY SECTIONS */}
      {tab === 'hm-categories' && (
        <Card className="p-4 border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm text-slate-900">{label('Category Display & Ordering (Central Catalogue)', 'श्रेणी क्रम और दृश्यता')}</h3>
          <div className="space-y-2 text-xs">
            {(categoriesQ.data || []).map((cat: any) => (
              <div key={cat._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{cat.name}</div>
                  <div className="text-slate-500">Order: {cat.displayOrder} • Slug: {cat.slug}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={cat.isActive && cat.isVisible !== false ? 'green' : 'slate'}>
                    {cat.isActive && cat.isVisible !== false ? label('Visible', 'दृश्य') : label('Hidden', 'छिपा हुआ')}
                  </Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/admin/homepage/categories/${cat._id}`, { isActive: !cat.isActive, isVisible: !cat.isActive });
                      invalidateAll();
                    }}
                  >
                    {cat.isActive ? label('Disable', 'अक्षम करें') : label('Enable', 'सक्षम करें')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 4. POPULAR BRANDS */}
      {tab === 'hm-brands' && (
        <Card className="p-4 border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm text-slate-900">{label('Popular Brands Featured Control', 'लोकप्रिय ब्रांड प्रबंधन')}</h3>
          <div className="space-y-2 text-xs">
            {(brandsQ.data || []).map((br: any) => (
              <div key={br._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{br.name}</div>
                  <div className="text-slate-500">{br.description || br.code}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={br.isFeatured ? 'blue' : 'slate'}>{br.isFeatured ? label('Featured', 'विशेष') : label('Standard', 'सामान्य')}</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/admin/homepage/brands/${br._id}`, { isFeatured: !br.isFeatured });
                      invalidateAll();
                    }}
                  >
                    {br.isFeatured ? label('Unfeature', 'हटाएँ') : label('Mark Featured', 'विशेष चुनें')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 5. FEATURED PRODUCTS */}
      {tab === 'hm-featured' && (
        <Card className="p-4 border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm text-slate-900">{label('Featured Products Assignment', 'विशेष उत्पाद चयन')}</h3>
          <div className="space-y-2 text-xs">
            {(featuredQ.data || []).map((p: any) => (
              <div key={p._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{p.name} ({p.packSize})</div>
                  <div className="text-slate-500">{p.brand} • {formatINR(p.sellingPricePaise)}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={p.isFeatured ? 'green' : 'slate'}>{p.isFeatured ? label('Featured', 'विशेष') : label('Standard', 'सामान्य')}</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/admin/homepage/featured-products/${p._id}`, { isFeatured: !p.isFeatured });
                      invalidateAll();
                    }}
                  >
                    {p.isFeatured ? label('Remove Featured', 'हटाएँ') : label('Feature on Home', 'होम पर दिखाएँ')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 6. NEARBY SHOPS CONFIGURATION */}
      {tab === 'hm-nearby-shops' && (
        <Card className="p-4 border border-slate-200 space-y-3">
          <h3 className="font-bold text-sm text-slate-900">{label('Nearby Shops Homepage Priority', 'नज़दीकी दुकानें प्राथमिकता')}</h3>
          <div className="space-y-2 text-xs">
            {(shopsQ.data?.shops || []).map((s: any) => (
              <div key={s._id} className="p-3 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900">{s.name} ({s.pincode})</div>
                  <div className="text-slate-500">{s.city} • ETA {s.estimatedDeliveryMins || 25} mins • Status: {s.accountStatus}</div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={s.isFeatured ? 'blue' : 'slate'}>{s.isFeatured ? label('Pinned', 'पिन किया गया') : label('Normal', 'सामान्य')}</Badge>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy}
                    onClick={async () => {
                      await api.patch(`/admin/homepage/nearby-shops/${s._id}`, { isFeatured: !s.isFeatured });
                      invalidateAll();
                    }}
                  >
                    {s.isFeatured ? label('Unpin', 'अनपिन करें') : label('Pin Top', 'शीर्ष पिन करें')}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* 7. BEST-SELLING / 8. SPECIAL OFFERS / 9. FLASH SALES / 10. RECOMMENDATIONS CONFIG */}
      {(tab === 'hm-best-sellers' || tab === 'hm-special-offers' || tab === 'hm-flash-sales' || tab === 'hm-recommendations') && (
        <div className="space-y-4">
          {(() => {
            const keyMap: Record<string, string> = {
              'hm-best-sellers': 'best_selling',
              'hm-special-offers': 'special_offers',
              'hm-flash-sales': 'flash_sales',
              'hm-recommendations': 'recommended',
            };
            const sec = findSec(keyMap[tab]);
            if (!sec) return null;
            const d = sec.draft || sec;
            return (
              <SectionDraftCard key={sec.key} sec={sec} draft={d} busy={busy} onSave={(patch) => updateSectionDraft(sec.key, patch)} label={label} />
            );
          })()}

          {(tab === 'hm-special-offers' || tab === 'hm-flash-sales') && (
            <Card className="p-4 border border-slate-200 space-y-2 text-xs">
              <div className="font-bold text-sm text-slate-900">
                {tab === 'hm-flash-sales' ? label('Active & Scheduled Flash Sales', 'सक्रिय फ़्लैश सेल') : label('Linked Coupons & Discount Rules', 'सक्रिय कूपन व छूट नियम')}
              </div>
              {tab === 'hm-flash-sales'
                ? (offersQ.data?.flashSales || []).map((f: any) => (
                    <div key={f._id} className="p-2.5 rounded-lg border border-slate-200 flex justify-between">
                      <span className="font-bold">{f.name}</span>
                      <span>{f.lifecycleStatus} • Ends {formatDateIST(f.endsAt)}</span>
                    </div>
                  ))
                : (offersQ.data?.coupons || []).map((c: any) => (
                    <div key={c._id} className="p-2.5 rounded-lg border border-slate-200 flex justify-between">
                      <span className="font-bold">{c.code} — {c.title}</span>
                      <span>Min {formatINR(c.minOrderPaise || 0)}</span>
                    </div>
                  ))}
            </Card>
          )}
        </div>
      )}

      {/* 11. SECTION VISIBILITY & 13. SCHEDULING */}
      {(tab === 'hm-visibility' || tab === 'hm-scheduling') && (
        <div className="space-y-3">
          {sectionsList.map((sec) => (
            <SectionDraftCard
              key={sec.key}
              sec={sec}
              draft={sec.draft || sec}
              busy={busy}
              onSave={(patch) => updateSectionDraft(sec.key, patch)}
              label={label}
            />
          ))}
        </div>
      )}

      {/* 12. HOMEPAGE LAYOUT & DRAG-AND-DROP ORDERING */}
      {tab === 'hm-layout' && (
        <Card className="p-4 border border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-sm text-slate-900">{label('Drag-and-Drop Homepage Layout Ordering', 'होमपेज लेआउट और अनुभाग क्रम')}</h3>
              <p className="text-xs text-slate-500">
                {label('Drag rows or use arrows to reorder sections. Click Publish Live above when ready.', 'सेक्शन का क्रम बदलने के लिए ड्रैग करें या तीर बटन उपयोग करें।')}
              </p>
            </div>
            <Button size="sm" disabled={busy} onClick={() => saveLayoutOrder(layoutOrder)}>
              <Save className="w-3.5 h-3.5 mr-1" /> {label('Save Order Draft', 'क्रम सहेजें')}
            </Button>
          </div>
          <div className="space-y-2">
            {layoutOrder.map((key, idx) => {
              const sec = findSec(key);
              const title = sec?.draft?.title || key;
              const enabled = sec?.draft?.isEnabled ?? true;
              return (
                <div
                  key={key}
                  draggable
                  onDragStart={() => setDragKey(key)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => {
                    if (!dragKey || dragKey === key) return;
                    const next = layoutOrder.filter((k) => k !== dragKey);
                    next.splice(idx, 0, dragKey);
                    setDragKey(null);
                    setLayoutOrder(next);
                  }}
                  className="p-3 rounded-xl border border-slate-200 bg-white flex items-center justify-between gap-3 cursor-grab active:cursor-grabbing text-xs"
                >
                  <div className="flex items-center gap-2.5">
                    <GripVertical className="w-4 h-4 text-slate-400" />
                    <span className="w-6 h-6 rounded-lg bg-blue-50 text-blue-700 font-black flex items-center justify-center">
                      {idx + 1}
                    </span>
                    <div>
                      <div className="font-bold text-slate-900">{title}</div>
                      <div className="text-slate-500 font-mono">{key}</div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <Badge tone={enabled ? 'green' : 'slate'}>{enabled ? label('Enabled', 'सक्रिय') : label('Hidden', 'बंद')}</Badge>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={idx === 0}
                      onClick={() => {
                        const next = [...layoutOrder];
                        [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                        setLayoutOrder(next);
                      }}
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={idx === layoutOrder.length - 1}
                      onClick={() => {
                        const next = [...layoutOrder];
                        [next[idx + 1], next[idx]] = [next[idx], next[idx + 1]];
                        setLayoutOrder(next);
                      }}
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        </Card>
      )}

      {/* 14. HOMEPAGE PREVIEW (Desktop & Mobile) */}
      {tab === 'hm-preview' && (
        <div className="space-y-3">
          <Card className="p-3.5 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <Button size="sm" variant={previewDevice === 'desktop' ? 'primary' : 'ghost'} onClick={() => setPreviewDevice('desktop')}>
                <Monitor className="w-3.5 h-3.5 mr-1" /> Desktop
              </Button>
              <Button size="sm" variant={previewDevice === 'mobile' ? 'primary' : 'ghost'} onClick={() => setPreviewDevice('mobile')}>
                <Smartphone className="w-3.5 h-3.5 mr-1" /> Mobile
              </Button>
            </div>
            <div className="flex items-center gap-2">
              <input value={previewPincode} onChange={(e) => setPreviewPincode(e.target.value)} placeholder="Pincode" className="w-24 px-2.5 py-1.5 rounded-lg border border-slate-300" />
              <Button size="sm" variant="ghost" onClick={() => previewQ.refetch()}>
                <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {label('Refresh Preview', 'रीफ़्रेश')}
              </Button>
            </div>
          </Card>

          <div className={`mx-auto border-2 border-slate-300 rounded-2xl bg-slate-50 p-4 space-y-3 ${previewDevice === 'mobile' ? 'max-w-[400px]' : 'w-full'}`}>
            <div className="text-xs font-bold text-slate-600">
              {label('Draft Section Order & Live Data Simulation for PIN', 'ड्राफ़्ट पूर्वावलोकन पिनकोड')} {previewPincode}
            </div>
            {(previewQ.data?.sections || []).map((s: any, idx: number) => (
              <div key={s.key} className={`p-3 rounded-xl border ${s.isVisibleNow ? 'bg-white border-emerald-200' : 'bg-slate-100 border-slate-300 opacity-60'} text-xs`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold text-slate-900">{idx + 1}. {isHindi ? s.titleHi : s.title}</span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={s.isEnabled ? 'green' : 'red'}>{s.isEnabled ? 'Enabled' : 'Disabled'}</Badge>
                    {s.scheduledOutOfWindow && <Badge tone="amber">Outside Schedule</Badge>}
                  </div>
                </div>
                <div className="text-slate-500 mt-0.5">{s.subtitle} • Limit: {s.itemLimit} • Visibility: {s.visibilityRule}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 15. HOMEPAGE SETTINGS */}
      {tab === 'hm-settings' && (
        <Card className="p-4 border border-slate-200">
          <h3 className="font-bold text-sm text-slate-900 mb-3">{label('Global Homepage Settings', 'वैश्विक होमपेज सेटिंग्स')}</h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              try {
                await api.patch('/admin/homepage/settings', {
                  defaultGuestPincode: globalSettings.defaultGuestPincode,
                  enableGuestCart: globalSettings.enableGuestCart,
                  enableAnalyticsTracking: globalSettings.enableAnalyticsTracking,
                  autoRefreshSeconds: Number(globalSettings.autoRefreshSeconds) || 30,
                  defaultRankingWindowDays: Number(globalSettings.defaultRankingWindowDays) || 30,
                  heroAutoRotateMs: Number(globalSettings.heroAutoRotateMs) || 5000,
                });
                onNotify(label('Global settings saved', 'वैश्विक सेटिंग्स सहेजी गईं'));
                invalidateAll();
              } catch (err) {
                onNotify(getApiError(err));
              } finally {
                setBusy(false);
              }
            }}
            className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs"
          >
            <label className="space-y-1">
              <span className="font-bold text-slate-700">{label('Default Guest Pincode', 'डिफ़ॉल्ट गेस्ट पिनकोड')}</span>
              <input value={globalSettings.defaultGuestPincode} onChange={(e) => setGlobalSettings((p) => ({ ...p, defaultGuestPincode: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">{label('Auto Refresh Interval (s)', 'ऑटो-रीफ़्रेश समय (सेकंड)')}</span>
              <input type="number" value={globalSettings.autoRefreshSeconds} onChange={(e) => setGlobalSettings((p) => ({ ...p, autoRefreshSeconds: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700">{label('Best-Seller Window (Days)', 'बेस्ट-सेलर अवधि (दिन)')}</span>
              <input type="number" value={globalSettings.defaultRankingWindowDays} onChange={(e) => setGlobalSettings((p) => ({ ...p, defaultRankingWindowDays: e.target.value }))} className="w-full px-3 py-2 rounded-lg border border-slate-300" />
            </label>
            <label className="inline-flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={globalSettings.enableGuestCart} onChange={(e) => setGlobalSettings((p) => ({ ...p, enableGuestCart: e.target.checked }))} />
              {label('Enable Guest Cart Persistence', 'गेस्ट कार्ट सक्षम करें')}
            </label>
            <label className="inline-flex items-center gap-2 font-semibold">
              <input type="checkbox" checked={globalSettings.enableAnalyticsTracking} onChange={(e) => setGlobalSettings((p) => ({ ...p, enableAnalyticsTracking: e.target.checked }))} />
              {label('Enable Homepage Event Analytics', 'एनालिटिक्स ट्रैकिंग सक्षम करें')}
            </label>
            <div className="md:col-span-3 flex justify-end">
              <Button type="submit" disabled={busy}><Save className="w-3.5 h-3.5 mr-1" /> {label('Save Settings', 'सहेजें')}</Button>
            </div>
          </form>
        </Card>
      )}

      {/* 16. HOMEPAGE ACTIVITY HISTORY */}
      {tab === 'hm-history' && (
        <Card className="p-4 border border-slate-200 space-y-2">
          <h3 className="font-bold text-sm text-slate-900">{label('Homepage Configuration Audit Trail', 'होमपेज गतिविधि इतिहास')}</h3>
          <div className="divide-y divide-slate-100 text-xs">
            {(historyQ.data || []).map((log: any) => (
              <div key={log._id} className="py-2 flex items-center justify-between gap-2">
                <div>
                  <span className="font-bold text-slate-900">{log.summary}</span>
                  <div className="text-slate-500">{log.action} • {log.actorName}</div>
                </div>
                <span className="text-slate-500 whitespace-nowrap">{formatDateIST(log.createdAt)}</span>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

function SectionDraftCard({
  sec,
  draft,
  busy,
  onSave,
  label,
}: {
  sec: any;
  draft: any;
  busy: boolean;
  onSave: (patch: Record<string, unknown>) => void;
  label: (en: string, hi: string) => string;
}) {
  const [form, setForm] = useState({
    isEnabled: Boolean(draft.isEnabled),
    title: draft.title || '',
    titleHi: draft.titleHi || '',
    subtitle: draft.subtitle || '',
    subtitleHi: draft.subtitleHi || '',
    itemLimit: String(draft.itemLimit ?? 8),
    visibilityRule: draft.visibilityRule || 'all',
    rankingMethod: draft.rankingMethod || 'featured',
    bestSellerDays: String(draft.bestSellerDays ?? 30),
    targetPincodes: Array.isArray(draft.targetPincodes) ? draft.targetPincodes.join(', ') : '',
    startsAt: draft.startsAt ? String(draft.startsAt).slice(0, 16) : '',
    endsAt: draft.endsAt ? String(draft.endsAt).slice(0, 16) : '',
  });

  return (
    <Card className="p-4 border border-slate-200 space-y-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono font-bold px-2 py-0.5 rounded bg-slate-100 text-slate-700">{sec.key}</span>
          <Badge tone={form.isEnabled ? 'green' : 'slate'}>{form.isEnabled ? label('Enabled', 'सक्रिय') : label('Disabled', 'बंद')}</Badge>
        </div>
        <label className="inline-flex items-center gap-1.5 font-bold cursor-pointer">
          <input type="checkbox" checked={form.isEnabled} onChange={(e) => setForm((p) => ({ ...p, isEnabled: e.target.checked }))} />
          {label('Show Section', 'अनुभाग दिखाएँ')}
        </label>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
        <input value={form.title} onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))} placeholder="Title (EN)" className="px-3 py-2 rounded-lg border border-slate-300" />
        <input value={form.titleHi} onChange={(e) => setForm((p) => ({ ...p, titleHi: e.target.value }))} placeholder="Title (HI)" className="px-3 py-2 rounded-lg border border-slate-300" />
        <input type="number" min={1} max={32} value={form.itemLimit} onChange={(e) => setForm((p) => ({ ...p, itemLimit: e.target.value }))} placeholder="Item Limit" className="px-3 py-2 rounded-lg border border-slate-300" />
        <input value={form.subtitle} onChange={(e) => setForm((p) => ({ ...p, subtitle: e.target.value }))} placeholder="Subtitle (EN)" className="px-3 py-2 rounded-lg border border-slate-300" />
        <input value={form.subtitleHi} onChange={(e) => setForm((p) => ({ ...p, subtitleHi: e.target.value }))} placeholder="Subtitle (HI)" className="px-3 py-2 rounded-lg border border-slate-300" />
        <select value={form.visibilityRule} onChange={(e) => setForm((p) => ({ ...p, visibilityRule: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300 bg-white">
          <option value="all">All Visitors</option>
          <option value="authenticated">Logged-In Customers Only</option>
          <option value="guest">Guests Only</option>
        </select>
        <input value={form.targetPincodes} onChange={(e) => setForm((p) => ({ ...p, targetPincodes: e.target.value }))} placeholder="Target Pincodes (empty = all)" className="px-3 py-2 rounded-lg border border-slate-300" />
        <input type="datetime-local" value={form.startsAt} onChange={(e) => setForm((p) => ({ ...p, startsAt: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
        <input type="datetime-local" value={form.endsAt} onChange={(e) => setForm((p) => ({ ...p, endsAt: e.target.value }))} className="px-3 py-2 rounded-lg border border-slate-300" />
      </div>
      <div className="flex justify-end">
        <Button
          size="sm"
          disabled={busy}
          onClick={() =>
            onSave({
              isEnabled: form.isEnabled,
              title: form.title,
              titleHi: form.titleHi,
              subtitle: form.subtitle,
              subtitleHi: form.subtitleHi,
              itemLimit: Number(form.itemLimit) || 8,
              visibilityRule: form.visibilityRule,
              targetPincodes: String(form.targetPincodes || '')
                .split(',')
                .map((s: string) => s.trim())
                .filter((s: string) => /^\d{6}$/.test(s)),
              startsAt: form.startsAt ? new Date(form.startsAt).toISOString() : null,
              endsAt: form.endsAt ? new Date(form.endsAt).toISOString() : null,
            })
          }
        >
          <Save className="w-3.5 h-3.5 mr-1" /> {label('Save Section Draft', 'ड्राफ़्ट सहेजें')}
        </Button>
      </div>
    </Card>
  );
}
