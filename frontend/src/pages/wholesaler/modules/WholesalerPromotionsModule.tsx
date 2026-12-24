import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Archive,
  Calendar,
  Copy,
  Download,
  Eye,
  FileSpreadsheet,
  Flame,
  PauseCircle,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Tag,
  X,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { useLanguage } from '../../../hooks/useLanguage';

export type PromoSubmenuMode =
  | 'promos_dashboard'
  | 'promos_all'
  | 'promos_create'
  | 'promos_discounts'
  | 'promos_bulk'
  | 'promos_coupons'
  | 'promos_flash_sales'
  | 'promos_categories'
  | 'promos_products'
  | 'promos_conditions'
  | 'promos_schedule'
  | 'promos_active'
  | 'promos_scheduled'
  | 'promos_expired'
  | 'promos_paused'
  | 'promos_history'
  | 'promos_analytics'
  | 'promos_settings';

const SUBMENU_TABS: Array<{ id: PromoSubmenuMode; en: string; hi: string }> = [
  { id: 'promos_dashboard', en: 'Promotion Dashboard', hi: 'प्रमोशन डैशबोर्ड' },
  { id: 'promos_all', en: 'All Promotions', hi: 'सभी प्रमोशन' },
  { id: 'promos_create', en: 'Create Promotion', hi: 'नया प्रमोशन बनाएँ' },
  { id: 'promos_discounts', en: 'Wholesale Discounts', hi: 'थोक छूट' },
  { id: 'promos_bulk', en: 'Bulk Purchase Offers', hi: 'बल्क खरीदारी ऑफ़र' },
  { id: 'promos_coupons', en: 'Retailer Coupons', hi: 'खुदरा कूपन' },
  { id: 'promos_flash_sales', en: 'Flash Sales', hi: 'फ़्लैश सेल' },
  { id: 'promos_categories', en: 'Category Promotions', hi: 'श्रेणी प्रमोशन' },
  { id: 'promos_products', en: 'Product Promotions', hi: 'उत्पाद प्रमोशन' },
  { id: 'promos_conditions', en: 'Min Order Conditions', hi: 'न्यूनतम ऑर्डर शर्तें' },
  { id: 'promos_schedule', en: 'Promotion Schedule', hi: 'प्रमोशन शेड्यूल' },
  { id: 'promos_active', en: 'Active', hi: 'सक्रिय' },
  { id: 'promos_scheduled', en: 'Scheduled', hi: 'निर्धारित' },
  { id: 'promos_expired', en: 'Expired', hi: 'समाप्त' },
  { id: 'promos_paused', en: 'Paused', hi: 'रोके गए' },
  { id: 'promos_history', en: 'Usage History', hi: 'उपयोग इतिहास' },
  { id: 'promos_analytics', en: 'Analytics', hi: 'एनालिटिक्स' },
  { id: 'promos_settings', en: 'Settings', hi: 'सेटिंग्स' },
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

function PromoBadge({ status }: { status?: string }) {
  const s = (status || 'active').toLowerCase();
  const cls =
    s === 'active'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : s === 'scheduled'
        ? 'bg-blue-50 text-blue-700 border-blue-200'
        : s === 'paused'
          ? 'bg-amber-50 text-amber-800 border-amber-200'
          : 'bg-slate-100 text-slate-600 border-slate-200';
  return (
    <span className={`px-2 py-0.5 rounded-full text-[11px] font-bold border uppercase ${cls}`}>
      {s.replace(/_/g, ' ')}
    </span>
  );
}

export function WholesalerPromotionsModule({
  mode,
  onNavigateTab,
  notify,
}: {
  mode: PromoSubmenuMode;
  onNavigateTab: (next: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('all');
  const [calendarView, setCalendarView] = useState<'daily' | 'weekly' | 'monthly'>('monthly');
  const [detailPromo, setDetailPromo] = useState<Record<string, unknown> | null>(null);

  const [createForm, setCreateForm] = useState({
    promotionType: 'retailer_coupon',
    name: '',
    description: '',
    couponCode: '',
    discountType: 'percentage',
    discountVal: '10',
    maxDiscountRupees: '',
    minPurchaseRupees: '0',
    minQuantity: '1',
    productId: '',
    categoryId: '',
    retailerId: '',
    totalPromoStock: '100',
    usageLimit: '500',
    perRetailerLimit: '5',
    startsAt: new Date().toISOString().slice(0, 16),
    endsAt: new Date(Date.now() + 7 * 86400000).toISOString().slice(0, 16),
    firstOrderOnly: false,
    stackable: false,
    saveAsDraft: false,
  });

  const [bulkSlabs, setBulkSlabs] = useState([
    { minQty: '6', maxQty: '20', discountType: 'percentage', discountPctOrRs: '5' },
    { minQty: '21', maxQty: '50', discountType: 'percentage', discountPctOrRs: '10' },
  ]);

  const [condForm, setCondForm] = useState({
    name: '',
    conditionOperator: 'AND',
    minOrderValueRupees: '5000',
    minProductQty: '0',
    minCategoryQty: '0',
    minDistinctProducts: '0',
    firstOrderOnly: false,
  });

  const invalidateAllPromos = async () => {
    await qc.invalidateQueries({ queryKey: ['ws-promos'] });
    await qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
  };

  const downloadFile = async (path: string, filename: string) => {
    try {
      const res = await fetch(`${api.defaults.baseURL}${path}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Download failed');
    }
  };

  const listStatus =
    mode === 'promos_active'
      ? 'active'
      : mode === 'promos_scheduled'
        ? 'scheduled'
        : mode === 'promos_expired'
          ? 'expired'
          : mode === 'promos_paused'
            ? 'paused'
            : 'all';

  const { data: dashData, refetch: refetchDash } = useQuery({
    queryKey: ['ws-promos', 'dashboard'],
    queryFn: async () => (await api.get('/wholesaler/promotions/dashboard')).data.data,
  });

  const { data: allPromos = [] } = useQuery({
    queryKey: ['ws-promos', 'list', listStatus, typeFilter, search],
    queryFn: async () =>
      (
        await api.get('/wholesaler/promotions', {
          params: {
            status: listStatus,
            type: typeFilter,
            ...(search.trim() ? { search: search.trim() } : {}),
          },
        })
      ).data.data,
    enabled:
      ['promos_all', 'promos_active', 'promos_scheduled', 'promos_expired', 'promos_paused', 'promos_discounts'].includes(
        mode
      ),
  });

  const { data: prodBundle } = useQuery({
    queryKey: ['ws-promos', 'products'],
    queryFn: async () => (await api.get('/wholesaler/promotions/products')).data.data,
  });

  const { data: catBundle } = useQuery({
    queryKey: ['ws-promos', 'categories'],
    queryFn: async () => (await api.get('/wholesaler/promotions/categories')).data.data,
    enabled: mode === 'promos_categories' || mode === 'promos_create',
  });

  const { data: bulkOffers = [] } = useQuery({
    queryKey: ['ws-promos', 'bulk'],
    queryFn: async () => (await api.get('/wholesaler/promotions/bulk-offers')).data.data,
    enabled: mode === 'promos_bulk',
  });

  const { data: coupons = [] } = useQuery({
    queryKey: ['ws-promos', 'coupons'],
    queryFn: async () => (await api.get('/wholesaler/promotions/coupons')).data.data,
    enabled: mode === 'promos_coupons',
  });

  const { data: flashSales = [] } = useQuery({
    queryKey: ['ws-promos', 'flash'],
    queryFn: async () => (await api.get('/wholesaler/promotions/flash-sales')).data.data,
    enabled: mode === 'promos_flash_sales',
  });

  const { data: conditions = [] } = useQuery({
    queryKey: ['ws-promos', 'conditions'],
    queryFn: async () => (await api.get('/wholesaler/promotions/min-conditions')).data.data,
    enabled: mode === 'promos_conditions',
  });

  const { data: scheduleData } = useQuery({
    queryKey: ['ws-promos', 'schedule'],
    queryFn: async () => (await api.get('/wholesaler/promotions/schedule')).data.data,
    enabled: mode === 'promos_schedule',
  });

  const { data: redemptionsData } = useQuery({
    queryKey: ['ws-promos', 'redemptions'],
    queryFn: async () => (await api.get('/wholesaler/promotions/redemptions')).data.data,
    enabled: mode === 'promos_history',
  });

  const { data: analyticsData } = useQuery({
    queryKey: ['ws-promos', 'analytics'],
    queryFn: async () => (await api.get('/wholesaler/promotions/analytics')).data.data,
    enabled: mode === 'promos_analytics',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['ws-promos', 'settings'],
    queryFn: async () => (await api.get('/wholesaler/promotions/settings')).data.data,
    enabled: mode === 'promos_settings',
  });

  const handlePromoAction = async (id: string, action: 'activate' | 'pause' | 'resume' | 'expire' | 'archive' | 'duplicate') => {
    try {
      const res = await api.post(`/wholesaler/promotions/${id}/${action}`, {});
      await invalidateAllPromos();
      notify(res.data.message);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const k = dashData?.kpis || {};
  const approvedProducts = (prodBundle?.products || []) as Array<{ _id: string; name: string; sku: string; wholesalePricePaise: number; availableStock: number }>;
  const retailersList = (prodBundle?.retailers || []) as Array<{ buyerId: string; businessName: string; mobile: string }>;
  const categoriesList = (catBundle?.categories || []) as Array<{ _id: string; name: string }>;

  const visiblePromoList = useMemo(() => {
    if (mode === 'promos_discounts') {
      return (allPromos as Array<Record<string, unknown>>).filter((p) =>
        ['product_promotion', 'category_offer', 'retailer_offer'].includes(String(p.kind))
      );
    }
    return allPromos as Array<Record<string, unknown>>;
  }, [allPromos, mode]);

  return (
    <div className="space-y-5">
      {/* 18-Submenu Navigation Bar */}
      <div className="bg-white/90 backdrop-blur border border-slate-200/80 rounded-2xl p-2 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onNavigateTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                mode === t.id
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {isHindi ? t.hi : t.en}
            </button>
          ))}
        </div>
      </div>

      {/* 1. PROMOTION DASHBOARD */}
      {mode === 'promos_dashboard' && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            {[
              { labelEn: 'Total Promotions', labelHi: 'कुल प्रमोशन', val: k.totalPromotions || 0, nav: 'promos_all', cls: 'from-blue-600 to-indigo-600 text-white' },
              { labelEn: 'Active', labelHi: 'सक्रिय', val: k.activePromotions || 0, nav: 'promos_active', cls: 'bg-emerald-50 text-emerald-900 border-emerald-200' },
              { labelEn: 'Scheduled', labelHi: 'निर्धारित', val: k.scheduledPromotions || 0, nav: 'promos_scheduled', cls: 'bg-blue-50 text-blue-900 border-blue-200' },
              { labelEn: 'Expired', labelHi: 'समाप्त', val: k.expiredPromotions || 0, nav: 'promos_expired', cls: 'bg-slate-50 text-slate-800 border-slate-200' },
              { labelEn: 'Paused', labelHi: 'रोके गए', val: k.pausedPromotions || 0, nav: 'promos_paused', cls: 'bg-amber-50 text-amber-900 border-amber-200' },
              { labelEn: 'Drafts', labelHi: 'ड्राफ़्ट', val: k.draftPromotions || 0, nav: 'promos_all', cls: 'bg-white text-slate-800 border-slate-200' },
            ].map((c, idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => onNavigateTab(c.nav)}
                className={`text-left rounded-2xl p-4 border shadow-xs ${c.cls.startsWith('from-') ? `bg-gradient-to-br ${c.cls} border-transparent` : c.cls}`}
              >
                <div className="text-[11px] font-bold opacity-80">{isHindi ? c.labelHi : c.labelEn}</div>
                <div className="text-xl font-black mt-1">{c.val}</div>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div className="bg-white border rounded-2xl p-4"><b>{isHindi ? 'कुल दी गई छूट' : 'Total Discount Given'}</b><div className="text-lg font-black text-rose-700 mt-1">{fmtInr(k.totalDiscountGivenPaise)}</div></div>
            <div className="bg-white border rounded-2xl p-4"><b>{isHindi ? 'प्रमोशन ऑर्डर व रिडेम्पशन' : 'Promo Orders / Redemptions'}</b><div className="text-lg font-black mt-1">{k.totalOrdersUsingPromotions || 0} / {k.totalRedemptions || 0}</div></div>
            <div className="bg-white border rounded-2xl p-4"><b>{isHindi ? 'लाभान्वित खुदरा विक्रेता' : 'Retailers Benefiting'}</b><div className="text-lg font-black text-blue-700 mt-1">{k.totalRetailersBenefiting || 0}</div></div>
            <div className="bg-white border rounded-2xl p-4"><b>{isHindi ? 'औसत छूट / रूपांतरण दर' : 'Avg Discount / Conversion'}</b><div className="text-lg font-black text-emerald-700 mt-1">{fmtInr(k.avgDiscountPerOrderPaise)} · {k.conversionRatePct || 0}%</div></div>
          </div>

          <div className="grid lg:grid-cols-2 gap-4 text-xs">
            <div className="bg-white border rounded-2xl p-4 space-y-2">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? 'शीर्ष प्रदर्शन करने वाले प्रमोशन' : 'Top Performing Promotions'}</h3>
                <button type="button" onClick={() => onNavigateTab('promos_create')} className="px-3 py-1 rounded-xl bg-blue-600 text-white font-bold flex items-center gap-1"><Plus className="w-3.5 h-3.5" /> Create</button>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border">
                Most Used: <b>{k.mostUsedPromotion ? `${k.mostUsedPromotion.code} (${k.mostUsedPromotion.redemptions} uses)` : 'No redemptions yet'}</b>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border">
                Highest Revenue: <b>{k.highestPerformingPromotion ? `${k.highestPerformingPromotion.code} (${fmtInr(k.highestPerformingPromotion.revenuePaise)})` : 'No sales yet'}</b>
              </div>
            </div>
            <div className="bg-white border rounded-2xl p-4 space-y-2">
              <div className="flex justify-between items-center">
                <h3 className="text-sm font-black text-slate-900">{isHindi ? 'हाल के प्रमोशन' : 'Recent Promotions'}</h3>
                <button type="button" onClick={() => refetchDash()} className="text-blue-600 font-bold flex items-center gap-1"><RefreshCw className="w-3.5 h-3.5" /> Refresh</button>
              </div>
              {(dashData?.recentPromotions || []).map((p: Record<string, unknown>) => (
                <div key={String(p._id)} className="p-2.5 rounded-xl border flex justify-between items-center">
                  <div><b className="font-mono text-blue-700">{String(p.code)}</b> · {String(p.name)}</div>
                  <PromoBadge status={String(p.lifecycleStatus)} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 2 & 12-15. ALL PROMOTIONS / DISCOUNTS / ACTIVE / SCHEDULED / EXPIRED / PAUSED */}
      {['promos_all', 'promos_discounts', 'promos_active', 'promos_scheduled', 'promos_expired', 'promos_paused'].includes(mode) && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={isHindi ? 'नाम या कोड खोजें...' : 'Search name or code...'} className="h-8 pl-8 pr-3 border rounded-xl bg-slate-50" />
              </div>
              <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-8 px-2 border rounded-xl bg-white">
                <option value="all">All Types</option>
                <option value="product_promotion">Product Promotion</option>
                <option value="category_offer">Category Promotion</option>
                <option value="bulk_discount">Bulk Purchase Offer</option>
                <option value="retailer_offer">Wholesale / Retailer Offer</option>
                <option value="coupon">Retailer Coupon</option>
                <option value="flash_sale">Flash Sale</option>
              </select>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/promotions?export=csv', 'promotions.csv')} className="px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1"><Download className="w-3.5 h-3.5" /> CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/promotions?export=xlsx', 'promotions.xlsx')} className="px-3 py-1.5 rounded-xl border font-bold flex items-center gap-1"><FileSpreadsheet className="w-3.5 h-3.5" /> Excel</button>
              <button type="button" onClick={() => onNavigateTab('promos_create')} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">+ Create</button>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b text-slate-500 uppercase text-[11px]">
                <tr>
                  <th className="py-2 pr-3">Code / Name</th>
                  <th className="pr-3">Type</th>
                  <th className="pr-3">Discount</th>
                  <th className="pr-3">Usage / Limit</th>
                  <th className="pr-3">Validity</th>
                  <th className="pr-3">Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visiblePromoList.map((p) => (
                  <tr key={String(p._id)}>
                    <td className="py-2.5 pr-3">
                      <b className="font-mono text-blue-700">{String(p.code)}</b>
                      <div className="font-bold text-slate-900">{String(p.name)}</div>
                    </td>
                    <td className="pr-3">{String(p.kind).replace(/_/g, ' ')}</td>
                    <td className="pr-3 font-bold">
                      {p.discountType === 'percentage' ? `${(Number(p.discountValue) / 100).toFixed(2)}%` : fmtInr(Number(p.discountValue))}
                    </td>
                    <td className="pr-3">{String(p.usedCount || 0)} / {p.usageLimit ? String(p.usageLimit) : '∞'}</td>
                    <td className="pr-3">{fmtDate(String(p.startsAt))} → {fmtDate(String(p.endsAt))}</td>
                    <td className="pr-3"><PromoBadge status={String(p.lifecycleStatus)} /></td>
                    <td className="space-x-1">
                      <button type="button" onClick={() => setDetailPromo(p)} className="px-2 py-1 rounded border font-bold" title="View"><Eye className="w-3 h-3 inline" /></button>
                      <button type="button" onClick={() => handlePromoAction(String(p._id), 'duplicate')} className="px-2 py-1 rounded border font-bold" title="Duplicate"><Copy className="w-3 h-3 inline" /></button>
                      {p.lifecycleStatus === 'active' ? (
                        <button type="button" onClick={() => handlePromoAction(String(p._id), 'pause')} className="px-2 py-1 rounded bg-amber-100 text-amber-800 font-bold" title="Pause"><PauseCircle className="w-3 h-3 inline" /></button>
                      ) : ['paused', 'draft', 'scheduled'].includes(String(p.lifecycleStatus)) ? (
                        <button type="button" onClick={() => handlePromoAction(String(p._id), 'activate')} className="px-2 py-1 rounded bg-emerald-600 text-white font-bold" title="Activate"><PlayCircle className="w-3 h-3 inline" /></button>
                      ) : null}
                      {p.lifecycleStatus !== 'archived' && (
                        <button type="button" onClick={() => handlePromoAction(String(p._id), 'archive')} className="px-2 py-1 rounded border text-slate-600 font-bold" title="Archive"><Archive className="w-3 h-3 inline" /></button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* 3. CREATE PROMOTION */}
      {mode === 'promos_create' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-black text-slate-900">{isHindi ? 'बहु-स्तरीय थोक प्रमोशन निर्माण फॉर्म' : 'Create Promotion / Coupon / Flash Sale / Bulk Offer'}</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const discVal =
                  createForm.discountType === 'percentage'
                    ? Math.round(Number(createForm.discountVal) * 100)
                    : Math.round(Number(createForm.discountVal) * 100);
                const payload: Record<string, unknown> = {
                  promotionType: createForm.promotionType,
                  name: createForm.name,
                  description: createForm.description || undefined,
                  couponCode: createForm.couponCode || undefined,
                  discountType: createForm.discountType,
                  discountValue: discVal,
                  ...(createForm.maxDiscountRupees ? { maxDiscountPaise: Math.round(Number(createForm.maxDiscountRupees) * 100) } : {}),
                  minPurchasePaise: Math.round(Number(createForm.minPurchaseRupees || 0) * 100),
                  minQuantity: Number(createForm.minQuantity || 1),
                  productIds: createForm.productId ? [createForm.productId] : [],
                  categoryIds: createForm.categoryId ? [createForm.categoryId] : [],
                  retailerIds: createForm.retailerId ? [createForm.retailerId] : [],
                  retailerScope: createForm.retailerId ? 'selected' : 'all',
                  totalPromoStock: Number(createForm.totalPromoStock || 100),
                  usageLimit: Number(createForm.usageLimit || 500),
                  perRetailerLimit: Number(createForm.perRetailerLimit || 5),
                  startsAt: new Date(createForm.startsAt).toISOString(),
                  endsAt: new Date(createForm.endsAt).toISOString(),
                  firstOrderOnly: createForm.firstOrderOnly,
                  stackable: createForm.stackable,
                  saveAsDraft: createForm.saveAsDraft,
                };
                if (createForm.promotionType === 'bulk_offer') {
                  payload.slabs = bulkSlabs.map((s) => ({
                    minQty: Number(s.minQty),
                    ...(s.maxQty ? { maxQty: Number(s.maxQty) } : {}),
                    discountType: s.discountType,
                    discountValue: Math.round(Number(s.discountPctOrRs) * 100),
                  }));
                }
                const res = await api.post('/wholesaler/promotions', payload);
                await invalidateAllPromos();
                notify(res.data.message);
                onNavigateTab('promos_all');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-3 gap-3"
          >
            <div>
              <label className="block font-bold mb-1">Promotion Type</label>
              <select value={createForm.promotionType} onChange={(e) => setCreateForm({ ...createForm, promotionType: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="retailer_coupon">Retailer-Specific Coupon</option>
                <option value="product_promotion">Product Promotion</option>
                <option value="category_promotion">Category Promotion</option>
                <option value="bulk_offer">Bulk Purchase Offer</option>
                <option value="flash_sale">Flash Sale</option>
                <option value="wholesale_discount">Wholesale Order Discount</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Promotion Name *</label>
              <input required value={createForm.name} onChange={(e) => setCreateForm({ ...createForm, name: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Promo / Coupon Code</label>
              <input value={createForm.couponCode} onChange={(e) => setCreateForm({ ...createForm, couponCode: e.target.value.toUpperCase() })} placeholder="Auto-generated if blank" className="w-full h-9 px-3 border rounded-xl uppercase font-mono" />
            </div>
            <div>
              <label className="block font-bold mb-1">Discount Type</label>
              <select value={createForm.discountType} onChange={(e) => setCreateForm({ ...createForm, discountType: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="percentage">Percentage (%)</option>
                <option value="flat">Flat Amount (₹)</option>
                <option value="fixed_price">Fixed Promotional Unit Price (₹)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">{createForm.discountType === 'percentage' ? 'Discount (%)' : 'Amount (₹)'}</label>
              <input required type="number" step="0.01" min="0.01" value={createForm.discountVal} onChange={(e) => setCreateForm({ ...createForm, discountVal: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Max Discount Cap (₹)</label>
              <input type="number" min="1" value={createForm.maxDiscountRupees} onChange={(e) => setCreateForm({ ...createForm, maxDiscountRupees: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Product (Optional / Approved Only)</label>
              <select value={createForm.productId} onChange={(e) => setCreateForm({ ...createForm, productId: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="">All / Multi-Product</option>
                {approvedProducts.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} ({fmtInr(p.wholesalePricePaise)} · Stock {p.availableStock})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Category</label>
              <select value={createForm.categoryId} onChange={(e) => setCreateForm({ ...createForm, categoryId: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="">All Categories</option>
                {categoriesList.map((c) => (
                  <option key={c._id} value={c._id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Eligible Retailer</label>
              <select value={createForm.retailerId} onChange={(e) => setCreateForm({ ...createForm, retailerId: e.target.value })} className="w-full h-9 px-2 border rounded-xl bg-white">
                <option value="">All Approved Retailers</option>
                {retailersList.map((r) => (
                  <option key={r.buyerId} value={r.buyerId}>{r.businessName} ({r.mobile})</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Min Order Value (₹)</label>
              <input type="number" min="0" value={createForm.minPurchaseRupees} onChange={(e) => setCreateForm({ ...createForm, minPurchaseRupees: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Start Date & Time</label>
              <input required type="datetime-local" value={createForm.startsAt} onChange={(e) => setCreateForm({ ...createForm, startsAt: e.target.value })} className="w-full h-9 px-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">End Date & Time</label>
              <input required type="datetime-local" value={createForm.endsAt} onChange={(e) => setCreateForm({ ...createForm, endsAt: e.target.value })} className="w-full h-9 px-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Total Usage / Stock Limit</label>
              <input type="number" min="1" value={createForm.usageLimit} onChange={(e) => setCreateForm({ ...createForm, usageLimit: e.target.value, totalPromoStock: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Per-Retailer Limit</label>
              <input type="number" min="1" value={createForm.perRetailerLimit} onChange={(e) => setCreateForm({ ...createForm, perRetailerLimit: e.target.value })} className="w-full h-9 px-3 border rounded-xl" />
            </div>
            <div className="flex flex-wrap items-center gap-3 pt-5">
              <label className="flex items-center gap-1.5 font-bold"><input type="checkbox" checked={createForm.firstOrderOnly} onChange={(e) => setCreateForm({ ...createForm, firstOrderOnly: e.target.checked })} /> First Order Only</label>
              <label className="flex items-center gap-1.5 font-bold"><input type="checkbox" checked={createForm.stackable} onChange={(e) => setCreateForm({ ...createForm, stackable: e.target.checked })} /> Stackable</label>
              <label className="flex items-center gap-1.5 font-bold"><input type="checkbox" checked={createForm.saveAsDraft} onChange={(e) => setCreateForm({ ...createForm, saveAsDraft: e.target.checked })} /> Save as Draft</label>
            </div>

            {createForm.promotionType === 'bulk_offer' && (
              <div className="sm:col-span-3 p-3 rounded-xl border bg-slate-50 space-y-2">
                <div className="flex justify-between items-center font-bold">
                  <span>Quantity Discount Slabs (Must not overlap)</span>
                  <button type="button" onClick={() => setBulkSlabs([...bulkSlabs, { minQty: '', maxQty: '', discountType: 'percentage', discountPctOrRs: '' }])} className="text-blue-600">+ Add Slab</button>
                </div>
                {bulkSlabs.map((s, idx) => (
                  <div key={idx} className="grid grid-cols-4 gap-2">
                    <input placeholder="Min Qty" type="number" value={s.minQty} onChange={(e) => setBulkSlabs(bulkSlabs.map((x, i) => (i === idx ? { ...x, minQty: e.target.value } : x)))} className="h-8 px-2 border rounded-lg" />
                    <input placeholder="Max Qty (blank = +)" type="number" value={s.maxQty} onChange={(e) => setBulkSlabs(bulkSlabs.map((x, i) => (i === idx ? { ...x, maxQty: e.target.value } : x)))} className="h-8 px-2 border rounded-lg" />
                    <select value={s.discountType} onChange={(e) => setBulkSlabs(bulkSlabs.map((x, i) => (i === idx ? { ...x, discountType: e.target.value } : x)))} className="h-8 px-2 border rounded-lg bg-white">
                      <option value="percentage">% Off</option>
                      <option value="flat">₹ Off / Unit</option>
                    </select>
                    <input placeholder="Value" type="number" value={s.discountPctOrRs} onChange={(e) => setBulkSlabs(bulkSlabs.map((x, i) => (i === idx ? { ...x, discountPctOrRs: e.target.value } : x)))} className="h-8 px-2 border rounded-lg" />
                  </div>
                ))}
              </div>
            )}

            <div className="sm:col-span-3">
              <button type="submit" className="px-5 py-2 rounded-xl bg-blue-600 text-white font-bold">
                {isHindi ? 'प्रमोशन सहेजें व प्रकाशित करें' : 'Validate & Publish Promotion'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* 5-9. SPECIALIZED VIEWS */}
      {mode === 'promos_bulk' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'बल्क मात्रा छूट नियम' : 'Bulk Purchase Quantity Slabs'}</h2>
            <button type="button" onClick={() => { setCreateForm({ ...createForm, promotionType: 'bulk_offer' }); onNavigateTab('promos_create'); }} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">+ New Bulk Offer</button>
          </div>
          {(bulkOffers as Array<Record<string, unknown>>).map((b) => (
            <div key={String(b._id)} className="p-3.5 rounded-2xl border flex flex-wrap justify-between items-center gap-2">
              <div>
                <b className="font-mono text-blue-700">{String(b.code)}</b> · <b>{String(b.name)}</b>
                <div className="text-slate-600 mt-1">
                  {((b.slabs as Array<{ minQty: number; maxQty?: number; discountType: string; discountValue: number }>) || []).map((s, i) => (
                    <span key={i} className="inline-block mr-2 px-2 py-0.5 rounded bg-slate-100">
                      {s.minQty}{s.maxQty ? `-${s.maxQty}` : '+'} qty: {s.discountType === 'percentage' ? `${(s.discountValue / 100).toFixed(1)}%` : fmtInr(s.discountValue)}
                    </span>
                  ))}
                </div>
              </div>
              <PromoBadge status={String(b.lifecycleStatus)} />
            </div>
          ))}
        </div>
      )}

      {mode === 'promos_coupons' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'खुदरा-विशिष्ट थोक कूपन' : 'Retailer-Specific B2B Coupons'}</h2>
            <button type="button" onClick={() => { setCreateForm({ ...createForm, promotionType: 'retailer_coupon' }); onNavigateTab('promos_create'); }} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">+ Create Coupon</button>
          </div>
          {(coupons as Array<Record<string, unknown>>).map((c) => (
            <div key={String(c._id)} className="p-3.5 rounded-2xl border flex flex-wrap justify-between items-center gap-2">
              <div>
                <b className="font-mono text-blue-700">{String(c.code)}</b> · <b>{String(c.name)}</b> · {c.discountType === 'percentage' ? `${(Number(c.discountValue) / 100).toFixed(1)}%` : fmtInr(Number(c.discountValue))}
                <div className="text-slate-600 mt-0.5">
                  Min Order {fmtInr(Number(c.minPurchasePaise))} · Scope {String(c.retailerScope)} · Used {String(c.usedCount)}/{String(c.usageLimit)}
                </div>
              </div>
              <div className="flex gap-1.5 items-center">
                <PromoBadge status={String(c.lifecycleStatus)} />
                {c.lifecycleStatus === 'active' ? (
                  <button type="button" onClick={() => handlePromoAction(String(c._id), 'pause')} className="px-2 py-1 rounded border font-bold">Pause</button>
                ) : (
                  <button type="button" onClick={() => handlePromoAction(String(c._id), 'activate')} className="px-2 py-1 rounded bg-emerald-600 text-white font-bold">Activate</button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {mode === 'promos_flash_sales' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2"><Flame className="w-4 h-4 text-orange-600" /> {isHindi ? 'समय-सीमित फ़्लैश सेल' : 'Wholesale Flash Sales & Stock Caps'}</h2>
            <button type="button" onClick={() => { setCreateForm({ ...createForm, promotionType: 'flash_sale' }); onNavigateTab('promos_create'); }} className="px-3 py-1.5 rounded-xl bg-orange-600 text-white font-bold">+ Schedule Flash Sale</button>
          </div>
          {(flashSales as Array<Record<string, unknown>>).map((fs) => (
            <div key={String(fs._id)} className="p-3.5 rounded-2xl border space-y-1.5">
              <div className="flex justify-between items-center">
                <div><b className="font-mono text-orange-700">{String(fs.code)}</b> · <b>{String(fs.name)}</b></div>
                <PromoBadge status={String(fs.lifecycleStatus)} />
              </div>
              <div className="text-slate-600">Window: {fmtDate(String(fs.startsAt))} → {fmtDate(String(fs.endsAt))}</div>
              {((fs.products as Array<{ productId?: { name?: string }; promotionalWholesalePricePaise: number; remainingPromoQty: number; totalPromoQty: number }>) || []).map((fp, i) => (
                <div key={i} className="p-2 rounded-lg bg-slate-50 flex justify-between">
                  <span>{fp.productId?.name || 'SKU'} @ <b>{fmtInr(fp.promotionalWholesalePricePaise)}</b></span>
                  <span>Remaining Stock: <b>{fp.remainingPromoQty}/{fp.totalPromoQty}</b></span>
                </div>
              ))}
            </div>
          ))}
        </div>
      )}

      {mode === 'promos_categories' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'श्रेणी-वार प्रमोशन' : 'Category Promotions (Central Catalogue Sync)'}</h2>
            <button type="button" onClick={() => { setCreateForm({ ...createForm, promotionType: 'category_promotion' }); onNavigateTab('promos_create'); }} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">+ New Category Offer</button>
          </div>
          {(catBundle?.offers || []).map((co: Record<string, unknown>) => (
            <div key={String(co._id)} className="p-3 rounded-xl border flex justify-between items-center">
              <div><b className="font-mono">{String(co.code)}</b> · <b>{String(co.name)}</b> · {co.discountType === 'percentage' ? `${(Number(co.discountValue) / 100).toFixed(1)}%` : fmtInr(Number(co.discountValue))}</div>
              <PromoBadge status={String(co.lifecycleStatus)} />
            </div>
          ))}
        </div>
      )}

      {mode === 'promos_products' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'उत्पाद-स्तरीय प्रमोशन व स्टॉक जांच' : 'Product-Level Promotions (Approved & In-Stock SKUs)'}</h2>
            <button type="button" onClick={() => { setCreateForm({ ...createForm, promotionType: 'product_promotion' }); onNavigateTab('promos_create'); }} className="px-3 py-1.5 rounded-xl bg-blue-600 text-white font-bold">+ Promote Product</button>
          </div>
          {(prodBundle?.promotions || []).map((pp: Record<string, unknown>) => {
            const pr = pp.productId as { name?: string; sku?: string; wholesalePricePaise?: number } | undefined;
            return (
              <div key={String(pp._id)} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                <div>
                  <b className="font-mono text-blue-700">{String(pp.code)}</b> · <b>{pr?.name || String(pp.name)}</b>
                  <div className="text-slate-600">Wholesale {fmtInr(Number(pp.originalWholesalePricePaise))} → Promo <b>{fmtInr(Number(pp.promotionalPricePaise))}</b> · Stock Rem {String(pp.remainingPromoStock)}/{String(pp.totalPromoStock)}</div>
                </div>
                <PromoBadge status={String(pp.lifecycleStatus)} />
              </div>
            );
          })}
        </div>
      )}

      {/* 10. MINIMUM ORDER CONDITIONS */}
      {mode === 'promos_conditions' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white border rounded-2xl p-5 space-y-3">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'न्यूनतम ऑर्डर शर्तें (AND / OR तर्क)' : 'Configurable Minimum Order Conditions (AND / OR Engine)'}</h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  await api.post('/wholesaler/promotions/min-conditions', {
                    name: condForm.name,
                    conditionOperator: condForm.conditionOperator,
                    minOrderValuePaise: Math.round(Number(condForm.minOrderValueRupees || 0) * 100),
                    minProductQty: Number(condForm.minProductQty || 0),
                    minCategoryQty: Number(condForm.minCategoryQty || 0),
                    minDistinctProducts: Number(condForm.minDistinctProducts || 0),
                    firstOrderOnly: condForm.firstOrderOnly,
                  });
                  setCondForm({ name: '', conditionOperator: 'AND', minOrderValueRupees: '5000', minProductQty: '0', minCategoryQty: '0', minDistinctProducts: '0', firstOrderOnly: false });
                  await invalidateAllPromos();
                  notify('Minimum order condition saved');
                } catch (err) {
                  notify(getApiError(err));
                }
              }}
              className="grid sm:grid-cols-4 gap-2.5 items-end"
            >
              <input required placeholder="Condition Rule Name" value={condForm.name} onChange={(e) => setCondForm({ ...condForm, name: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <select value={condForm.conditionOperator} onChange={(e) => setCondForm({ ...condForm, conditionOperator: e.target.value })} className="h-9 px-2 border rounded-xl bg-white">
                <option value="AND">ALL Conditions (AND)</option>
                <option value="OR">ANY Condition (OR)</option>
              </select>
              <input type="number" placeholder="Min Order Value (₹)" value={condForm.minOrderValueRupees} onChange={(e) => setCondForm({ ...condForm, minOrderValueRupees: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input type="number" placeholder="Min Total Qty" value={condForm.minProductQty} onChange={(e) => setCondForm({ ...condForm, minProductQty: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <input type="number" placeholder="Min Distinct SKUs" value={condForm.minDistinctProducts} onChange={(e) => setCondForm({ ...condForm, minDistinctProducts: e.target.value })} className="h-9 px-3 border rounded-xl" />
              <label className="flex items-center gap-1.5 font-bold"><input type="checkbox" checked={condForm.firstOrderOnly} onChange={(e) => setCondForm({ ...condForm, firstOrderOnly: e.target.checked })} /> First Order Only</label>
              <button type="submit" className="h-9 px-3 rounded-xl bg-blue-600 text-white font-bold">Add Condition</button>
            </form>
          </div>
          <div className="bg-white border rounded-2xl p-5 space-y-2">
            {(conditions as Array<Record<string, unknown>>).map((c) => (
              <div key={String(c._id)} className="p-3 rounded-xl border flex justify-between items-center">
                <div><b className="font-mono">{String(c.code)}</b> · <b>{String(c.name)}</b> ({String(c.conditionOperator)}) · Min Value {fmtInr(Number(c.minOrderValuePaise))} · Min Qty {String(c.minProductQty)}</div>
                <PromoBadge status={c.isActive ? 'active' : 'paused'} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 11. PROMOTION SCHEDULE & CONFLICT CALENDAR */}
      {mode === 'promos_schedule' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap justify-between items-center gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2"><Calendar className="w-4 h-4 text-blue-600" /> {isHindi ? 'प्रमोशन कैलेंडर व टकराव पहचान' : 'Promotion Schedule & Conflict Detector'}</h2>
            <div className="flex gap-1.5">
              {(['daily', 'weekly', 'monthly'] as const).map((v) => (
                <button key={v} type="button" onClick={() => setCalendarView(v)} className={`px-2.5 py-1 rounded-lg font-bold capitalize ${calendarView === v ? 'bg-blue-600 text-white' : 'bg-slate-100'}`}>{v}</button>
              ))}
            </div>
          </div>

          {(scheduleData?.conflicts || []).length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-1">
              <div className="font-black text-amber-900 flex items-center gap-1.5"><AlertTriangle className="w-4 h-4" /> Overlapping Schedules Detected ({scheduleData.conflicts.length})</div>
              {(scheduleData.conflicts as Array<{ promoA: string; promoB: string; reason: string }>).map((cf, i) => (
                <div key={i}>{cf.promoA} ↔ {cf.promoB}: <b>{cf.reason}</b></div>
              ))}
            </div>
          )}

          <div className="space-y-2">
            {(scheduleData?.items || []).map((p: Record<string, unknown>) => (
              <div key={String(p._id)} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
                <div><b className="font-mono text-blue-700">{String(p.code)}</b> · <b>{String(p.name)}</b> ({String(p.kind)})<div className="text-slate-500">{fmtDate(String(p.startsAt))} → {fmtDate(String(p.endsAt))}</div></div>
                <PromoBadge status={String(p.lifecycleStatus)} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 16. USAGE HISTORY */}
      {mode === 'promos_history' && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'प्रमोशन उपयोग व रिवर्सल इतिहास' : 'Promotion Usage & Reversal History'}</h2>
            <div className="flex gap-2">
              <button type="button" onClick={() => downloadFile('/wholesaler/promotions/redemptions?export=csv', 'redemptions.csv')} className="px-3 py-1.5 rounded-xl border font-bold">CSV</button>
              <button type="button" onClick={() => downloadFile('/wholesaler/promotions/redemptions?export=xlsx', 'redemptions.xlsx')} className="px-3 py-1.5 rounded-xl border font-bold">Excel</button>
            </div>
          </div>
          {(redemptionsData?.usages || []).map((u: Record<string, unknown>) => (
            <div key={String(u._id)} className="p-3 rounded-xl border flex flex-wrap justify-between items-center gap-2">
              <div>
                <b className="font-mono text-blue-700">{String(u.promotionCode)}</b> · Order {String(u.orderNumber)} · {String(u.retailerName)}
                <div className="text-slate-600">Original {fmtInr(Number(u.grossAmountPaise))} · Discount <b>-{fmtInr(Number(u.discountPaise))}</b> · Final {fmtInr(Number(u.finalPricePaise))}</div>
              </div>
              <PromoBadge status={String(u.status)} />
            </div>
          ))}
        </div>
      )}

      {/* 17. ANALYTICS */}
      {mode === 'promos_analytics' && analyticsData && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex justify-between items-center">
            <h2 className="text-base font-black text-slate-900">{isHindi ? 'प्रमोशन एनालिटिक्स और रूपांतरण' : 'Promotion Performance & Conversion Analytics'}</h2>
            <button type="button" onClick={() => downloadFile('/wholesaler/promotions/analytics?format=pdf', 'promotion-analytics.pdf')} className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-bold">Download PDF</button>
          </div>
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 rounded-xl border bg-slate-50"><b>Gross Sales:</b><div className="text-sm font-black mt-0.5">{fmtInr(analyticsData.summary?.grossSalesPaise)}</div></div>
            <div className="p-3 rounded-xl border bg-rose-50"><b>Total Discounts Given:</b><div className="text-sm font-black mt-0.5 text-rose-700">{fmtInr(analyticsData.summary?.totalDiscountGivenPaise)}</div></div>
            <div className="p-3 rounded-xl border bg-blue-50"><b>Discounted Sales:</b><div className="text-sm font-black mt-0.5 text-blue-900">{fmtInr(analyticsData.summary?.discountedSalesPaise)}</div></div>
            <div className="p-3 rounded-xl border bg-emerald-50"><b>Net Cash Collected:</b><div className="text-sm font-black mt-0.5 text-emerald-800">{fmtInr(analyticsData.summary?.netCollectedPaise)}</div></div>
          </div>
          <div className="space-y-2">
            {(analyticsData.promotionPerformance || []).map((p: { code: string; kind: string; redemptions: number; discountPaise: number; grossPaise: number }) => (
              <div key={p.code} className="p-3 rounded-xl border flex justify-between">
                <span><b className="font-mono text-blue-700">{p.code}</b> ({p.kind}) · {p.redemptions} orders</span>
                <span>Gross {fmtInr(p.grossPaise)} · Discount <b className="text-rose-700">-{fmtInr(p.discountPaise)}</b></span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 18. SETTINGS */}
      {mode === 'promos_settings' && settingsData && (
        <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4 text-xs">
          <h2 className="text-base font-black text-slate-900">{isHindi ? 'प्रमोशन स्टैकिंग व स्वचालन सेटिंग्स' : 'Promotion Stacking Precedence & Automation Settings'}</h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const fd = new FormData(e.currentTarget);
              try {
                await api.patch('/wholesaler/promotions/settings', {
                  allowCouponWithBulkDiscounts: fd.get('allowCouponWithBulkDiscounts') === 'on',
                  allowCouponWithCategoryOffers: fd.get('allowCouponWithCategoryOffers') === 'on',
                  allowFlashSaleWithCoupon: fd.get('allowFlashSaleWithCoupon') === 'on',
                  allowStackWithContractPricing: fd.get('allowStackWithContractPricing') === 'on',
                  notifyRetailersOnLaunch: fd.get('notifyRetailersOnLaunch') === 'on',
                  maxCombinedDiscountPct: Number(fd.get('maxCombinedDiscountPct') || 50),
                });
                await invalidateAllPromos();
                notify('Promotion settings updated');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 gap-3"
          >
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="allowCouponWithBulkDiscounts" defaultChecked={settingsData.allowCouponWithBulkDiscounts} /> Allow Coupon Stacking with Bulk Slab Discounts</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="allowCouponWithCategoryOffers" defaultChecked={settingsData.allowCouponWithCategoryOffers} /> Allow Coupon Stacking with Category Offers</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="allowFlashSaleWithCoupon" defaultChecked={settingsData.allowFlashSaleWithCoupon} /> Allow Flash Sale Stacking with Coupon</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="allowStackWithContractPricing" defaultChecked={settingsData.allowStackWithContractPricing} /> Allow Stacking Over Negotiated Contract Prices</label>
            <label className="flex items-center gap-2 font-bold"><input type="checkbox" name="notifyRetailersOnLaunch" defaultChecked={settingsData.notifyRetailersOnLaunch} /> Auto-Notify Targeted Retailers on Launch</label>
            <div>
              <label className="block font-bold mb-1">Max Combined Discount Cap (%)</label>
              <input name="maxCombinedDiscountPct" type="number" min="1" max="100" defaultValue={settingsData.maxCombinedDiscountPct} className="w-32 h-9 px-3 border rounded-xl" />
            </div>
            <div className="sm:col-span-2">
              <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold">Save Promotion Settings</button>
            </div>
          </form>
        </div>
      )}

      {detailPromo && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center border-b pb-2">
              <h3 className="text-sm font-black">{String(detailPromo.code)} · {String(detailPromo.name)}</h3>
              <button type="button" onClick={() => setDetailPromo(null)}><X className="w-4 h-4" /></button>
            </div>
            <div>Type: <b>{String(detailPromo.kind)}</b> · Status: <PromoBadge status={String(detailPromo.lifecycleStatus)} /></div>
            <div>Validity: {fmtDate(String(detailPromo.startsAt))} → {fmtDate(String(detailPromo.endsAt))}</div>
            <div>Used: <b>{String(detailPromo.usedCount)}</b> / {detailPromo.usageLimit ? String(detailPromo.usageLimit) : 'Unlimited'}</div>
            {Boolean(detailPromo.description) && <p className="text-slate-600">{String(detailPromo.description)}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
