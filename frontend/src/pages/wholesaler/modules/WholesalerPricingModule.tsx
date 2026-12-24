import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BarChart3,
  CalendarClock,
  Calculator,
  Copy,
  Download,
  Edit3,
  FileCheck2,
  History,
  Layers,
  Percent,
  Plus,
  RefreshCcw,
  Search,
  Settings,
  ShieldCheck,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export type PricingSubmenuMode =
  | 'pricing_dashboard'
  | 'pricing_all'
  | 'pricing_slabs'
  | 'pricing_retailers'
  | 'pricing_contracts'
  | 'pricing_promotions'
  | 'pricing_bulk'
  | 'pricing_scheduled'
  | 'pricing_history'
  | 'pricing_rules'
  | 'pricing_analytics'
  | 'pricing_settings';

interface SlabDraft {
  minQty: string;
  maxQty: string;
  unlimited: boolean;
  priceRupees: string;
}

export function WholesalerPricingModule({
  mode,
  onNavigateTab,
  notify,
}: {
  mode: PricingSubmenuMode;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const accessToken = useAppStore((s) => s.accessToken);

  const [viewMode, setViewMode] = useState<PricingSubmenuMode>(mode);
  useEffect(() => {
    setViewMode(mode);
  }, [mode]);

  const [search, setSearch] = useState('');
  const [pricingTypeFilter, setPricingTypeFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [page, setPage] = useState(1);
  const [errMsg, setErrMsg] = useState('');

  // Quick Quote Tester state
  const [quoteProductId, setQuoteProductId] = useState('');
  const [quoteQty, setQuoteQty] = useState('25');
  const [quoteResult, setQuoteResult] = useState<Record<string, unknown> | null>(null);
  const [quoteBusy, setQuoteBusy] = useState(false);

  // Edit default price modal
  const [editProd, setEditProd] = useState<{
    _id: string;
    name: string;
    mrpPaise: number;
    wholesalePricePaise: number;
    bulkPricePaise?: number | null;
  } | null>(null);
  const [editWsRupees, setEditWsRupees] = useState('');
  const [editBulkRupees, setEditBulkRupees] = useState('');
  const [editReason, setEditReason] = useState('');

  // Slabs state
  const [slabProductId, setSlabProductId] = useState('');
  const [copyTargetId, setCopyTargetId] = useState('');
  const [slabsDraft, setSlabsDraft] = useState<SlabDraft[]>([
    { minQty: '1', maxQty: '5', unlimited: false, priceRupees: '' },
    { minQty: '6', maxQty: '20', unlimited: false, priceRupees: '' },
  ]);

  // Retailer-specific form
  const [retForm, setRetForm] = useState({
    buyerId: '',
    productId: '',
    unitPriceRupees: '',
    minOrderQty: '1',
    maxOrderQty: '',
    effectiveFrom: '',
    effectiveTo: '',
    notes: '',
  });

  // Contract form
  const [ctrForm, setCtrForm] = useState({
    buyerId: '',
    productId: '',
    contractPriceRupees: '',
    minPurchaseQty: '1',
    maxPurchaseQty: '',
    effectiveFrom: '',
    effectiveTo: '',
    terms: '',
  });

  // Promotional form
  const [promoForm, setPromoForm] = useState({
    name: '',
    productId: '',
    discountType: 'fixed_price' as 'fixed_price' | 'flat' | 'percentage',
    value: '',
    minPurchaseQty: '1',
    maxPurchaseQty: '500',
    totalPromoStock: '250',
    startsAt: '',
    endsAt: '',
    saveAsDraft: false,
  });

  // Bulk discount form
  const [bulkForm, setBulkForm] = useState({
    name: '',
    scope: 'product' as 'product' | 'all_wholesale',
    productId: '',
    startsAt: '',
    endsAt: '',
    stackable: false,
    slabs: [
      { minQty: '10', maxQty: '24', discountType: 'percentage' as 'percentage' | 'flat', discountValue: '3', maxDiscountRupees: '' },
      { minQty: '25', maxQty: '', discountType: 'percentage' as 'percentage' | 'flat', discountValue: '5', maxDiscountRupees: '' },
    ],
  });

  // Scheduled price form
  const [schedForm, setSchedForm] = useState({
    productId: '',
    retailerId: '',
    title: '',
    scheduleType: 'scheduled' as 'scheduled' | 'promotional' | 'retailer_specific',
    priceRupees: '',
    minQty: '1',
    startsAt: '',
    endsAt: '',
  });

  // History filters
  const [histType, setHistType] = useState('all');
  const [histProductId, setHistProductId] = useState('');
  const [histSearch, setHistSearch] = useState('');

  // Settings draft
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown> | null>(null);

  const invalidateAll = () => {
    void qc.invalidateQueries({ queryKey: ['ws-pricing'] });
    void qc.invalidateQueries({ queryKey: ['ws-products'] });
    void qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
  };

  const overviewQs = new URLSearchParams({
    ...(search.trim() ? { search: search.trim() } : {}),
    ...(pricingTypeFilter ? { pricingType: pricingTypeFilter } : {}),
    ...(statusFilter ? { status: statusFilter } : {}),
    ...(fromDate ? { from: fromDate } : {}),
    ...(toDate ? { to: toDate } : {}),
    page: String(page),
    limit: '25',
  }).toString();

  const { data: overviewRes, isLoading, isError, error, refetch } = useQuery({
    queryKey: ['ws-pricing', 'overview', overviewQs],
    queryFn: async () => (await api.get(`/wholesaler/pricing?${overviewQs}`)).data.data,
    refetchOnWindowFocus: true,
  });

  const products: Array<any> = overviewRes?.items || [];
  const summary = overviewRes?.summary || {};
  const pagination = overviewRes?.pagination || { page: 1, pages: 1, total: 0 };
  const connectedRetailers: Array<{ buyerId: string; businessName: string; mobile: string; city?: string }> =
    overviewRes?.connectedRetailers || [];
  const pricingSettings = overviewRes?.settings;

  const activeProdIdForSlabs = slabProductId || products[0]?._id || '';
  const { data: singleProdPricing } = useQuery({
    queryKey: ['ws-pricing', 'single', activeProdIdForSlabs],
    queryFn: async () => (await api.get(`/wholesaler/pricing/${activeProdIdForSlabs}`)).data.data,
    enabled: Boolean(activeProdIdForSlabs) && viewMode === 'pricing_slabs',
  });

  useEffect(() => {
    if (singleProdPricing?.slabs?.length) {
      setSlabsDraft(
        (singleProdPricing.slabs as Array<{ minQty: number; maxQty?: number; pricePaise: number }>).map((s) => ({
          minQty: String(s.minQty),
          maxQty: s.maxQty ? String(s.maxQty) : '',
          unlimited: !s.maxQty,
          priceRupees: (s.pricePaise / 100).toFixed(2),
        }))
      );
    }
  }, [singleProdPricing]);

  const { data: retailerPrices = [] } = useQuery({
    queryKey: ['ws-pricing', 'retailer-specific'],
    queryFn: async () => (await api.get('/wholesaler/pricing/retailer-specific')).data.data,
    enabled: viewMode === 'pricing_retailers',
  });

  const { data: contracts = [] } = useQuery({
    queryKey: ['ws-pricing', 'contracts'],
    queryFn: async () => (await api.get('/wholesaler/pricing/contracts')).data.data,
    enabled: viewMode === 'pricing_contracts',
  });

  const { data: promotions = [] } = useQuery({
    queryKey: ['ws-pricing', 'promotions'],
    queryFn: async () => (await api.get('/wholesaler/pricing/promotions')).data.data,
    enabled: viewMode === 'pricing_promotions',
  });

  const { data: bulkRules = [] } = useQuery({
    queryKey: ['ws-pricing', 'bulk-discounts'],
    queryFn: async () => (await api.get('/wholesaler/pricing/bulk-discounts')).data.data,
    enabled: viewMode === 'pricing_bulk',
  });

  const { data: scheduledList = [] } = useQuery({
    queryKey: ['ws-pricing', 'scheduled'],
    queryFn: async () => (await api.get('/wholesaler/pricing/scheduled')).data.data,
    enabled: viewMode === 'pricing_scheduled',
  });

  const histQs = new URLSearchParams({
    ...(histType !== 'all' ? { pricingType: histType } : {}),
    ...(histProductId ? { productId: histProductId } : {}),
    ...(histSearch.trim() ? { search: histSearch.trim() } : {}),
  }).toString();

  const { data: historyList = [] } = useQuery({
    queryKey: ['ws-pricing', 'history', histQs],
    queryFn: async () => (await api.get(`/wholesaler/pricing/history?${histQs}`)).data.data,
    enabled: viewMode === 'pricing_history',
  });

  const { data: rulesData } = useQuery({
    queryKey: ['ws-pricing', 'rules'],
    queryFn: async () => (await api.get('/wholesaler/pricing/rules')).data.data,
    enabled: viewMode === 'pricing_rules',
  });

  const { data: analyticsData } = useQuery({
    queryKey: ['ws-pricing', 'analytics'],
    queryFn: async () => (await api.get('/wholesaler/pricing/analytics')).data.data,
    enabled: viewMode === 'pricing_analytics',
  });

  const switchTab = (tab: PricingSubmenuMode, filterType = '') => {
    setErrMsg('');
    setPricingTypeFilter(filterType);
    setViewMode(tab);
    onNavigateTab(tab);
  };

  // Quote Tester
  const handleRunQuote = async () => {
    const pid = quoteProductId || products[0]?._id;
    if (!pid) return;
    setQuoteBusy(true);
    setErrMsg('');
    try {
      const res = await api.post('/pricing/quote', { productId: pid, quantity: Math.max(1, Number(quoteQty || 1)) });
      setQuoteResult(res.data.data);
    } catch (err) {
      setErrMsg(getApiError(err));
    } finally {
      setQuoteBusy(false);
    }
  };

  const handleSaveDefaultPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editProd) return;
    setErrMsg('');
    try {
      await api.put(`/wholesaler/pricing/${editProd._id}/default`, {
        wholesalePricePaise: toPaiseInput(Number(editWsRupees || 0)),
        ...(editBulkRupees ? { bulkPricePaise: toPaiseInput(Number(editBulkRupees)) } : { bulkPricePaise: null }),
        reason: editReason.trim() || undefined,
      });
      setEditProd(null);
      invalidateAll();
      notify(isHindi ? 'थोक मूल्य अपडेट किया गया।' : 'Wholesale price updated & synchronized.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSaveSlabs = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeProdIdForSlabs) return;
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/quantity-slabs', {
        productId: activeProdIdForSlabs,
        slabs: slabsDraft.map((s) => ({
          minQty: Number(s.minQty),
          maxQty: s.unlimited || !s.maxQty ? null : Number(s.maxQty),
          pricePaise: toPaiseInput(Number(s.priceRupees || 0)),
        })),
      });
      invalidateAll();
      notify(isHindi ? 'मात्रा मूल्य स्लैब सहेजे गए।' : 'Quantity price slabs validated & saved.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleCopySlabs = async () => {
    if (!activeProdIdForSlabs || !copyTargetId) return;
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/quantity-slabs/copy', {
        sourceProductId: activeProdIdForSlabs,
        targetProductId: copyTargetId,
      });
      invalidateAll();
      notify(isHindi ? 'मूल्य स्लैब कॉपी किए गए।' : 'Quantity slabs copied cleanly.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSaveRetailerPrice = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/retailer-specific', {
        buyerId: retForm.buyerId,
        productId: retForm.productId,
        unitPricePaise: toPaiseInput(Number(retForm.unitPriceRupees || 0)),
        minOrderQty: Math.max(1, Number(retForm.minOrderQty || 1)),
        maxOrderQty: retForm.maxOrderQty ? Number(retForm.maxOrderQty) : null,
        effectiveFrom: retForm.effectiveFrom || undefined,
        effectiveTo: retForm.effectiveTo || undefined,
        notes: retForm.notes || undefined,
      });
      setRetForm({ buyerId: '', productId: '', unitPriceRupees: '', minOrderQty: '1', maxOrderQty: '', effectiveFrom: '', effectiveTo: '', notes: '' });
      invalidateAll();
      notify(isHindi ? 'खुदरा-विशिष्ट मूल्य सहेजा गया।' : 'Retailer-specific price assigned.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSaveContract = async (action: 'draft' | 'submit' | 'activate') => {
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/contracts', {
        buyerId: ctrForm.buyerId,
        productId: ctrForm.productId,
        contractPricePaise: toPaiseInput(Number(ctrForm.contractPriceRupees || 0)),
        minPurchaseQty: Math.max(1, Number(ctrForm.minPurchaseQty || 1)),
        maxPurchaseQty: ctrForm.maxPurchaseQty ? Number(ctrForm.maxPurchaseQty) : null,
        effectiveFrom: ctrForm.effectiveFrom || undefined,
        effectiveTo: ctrForm.effectiveTo,
        terms: ctrForm.terms || undefined,
        action,
      });
      setCtrForm({ buyerId: '', productId: '', contractPriceRupees: '', minPurchaseQty: '1', maxPurchaseQty: '', effectiveFrom: '', effectiveTo: '', terms: '' });
      invalidateAll();
      notify(isHindi ? `अनुबंध सहेजा गया (${action})।` : `Contract ${action} saved cleanly.`);
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSavePromotion = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      const valNum = Number(promoForm.value || 0);
      await api.post('/wholesaler/pricing/promotions', {
        name: promoForm.name.trim(),
        productId: promoForm.productId,
        discountType: promoForm.discountType,
        ...(promoForm.discountType === 'fixed_price'
          ? { promotionalPricePaise: toPaiseInput(valNum), discountValue: 0 }
          : promoForm.discountType === 'flat'
          ? { discountValue: toPaiseInput(valNum) }
          : { discountValue: Math.round(valNum * 100) }),
        minPurchaseQty: Math.max(1, Number(promoForm.minPurchaseQty || 1)),
        maxPurchaseQty: Math.max(1, Number(promoForm.maxPurchaseQty || 500)),
        totalPromoStock: Math.max(1, Number(promoForm.totalPromoStock || 250)),
        startsAt: promoForm.startsAt,
        endsAt: promoForm.endsAt,
        saveAsDraft: promoForm.saveAsDraft,
      });
      setPromoForm({ name: '', productId: '', discountType: 'fixed_price', value: '', minPurchaseQty: '1', maxPurchaseQty: '500', totalPromoStock: '250', startsAt: '', endsAt: '', saveAsDraft: false });
      invalidateAll();
      notify(isHindi ? 'प्रमोशनल मूल्य सहेजा गया।' : 'Promotional pricing created.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSaveBulkDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/bulk-discounts', {
        name: bulkForm.name.trim(),
        scope: bulkForm.scope,
        productId: bulkForm.scope === 'product' ? bulkForm.productId : undefined,
        startsAt: bulkForm.startsAt,
        endsAt: bulkForm.endsAt,
        stackable: bulkForm.stackable,
        slabs: bulkForm.slabs.map((s) => ({
          minQty: Number(s.minQty),
          maxQty: s.maxQty ? Number(s.maxQty) : null,
          discountType: s.discountType,
          discountValue:
            s.discountType === 'percentage' ? Math.round(Number(s.discountValue) * 100) : toPaiseInput(Number(s.discountValue)),
          ...(s.maxDiscountRupees ? { maxDiscountPaise: toPaiseInput(Number(s.maxDiscountRupees)) } : {}),
        })),
      });
      invalidateAll();
      notify(isHindi ? 'बल्क छूट नियम बनाया गया।' : 'Bulk discount rule saved.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleSaveScheduled = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrMsg('');
    try {
      await api.post('/wholesaler/pricing/scheduled', {
        productId: schedForm.productId,
        retailerId: schedForm.retailerId || undefined,
        title: schedForm.title.trim(),
        scheduleType: schedForm.scheduleType,
        pricePaise: toPaiseInput(Number(schedForm.priceRupees || 0)),
        minQty: Math.max(1, Number(schedForm.minQty || 1)),
        startsAt: schedForm.startsAt,
        endsAt: schedForm.endsAt,
      });
      setSchedForm({ productId: '', retailerId: '', title: '', scheduleType: 'scheduled', priceRupees: '', minQty: '1', startsAt: '', endsAt: '' });
      invalidateAll();
      notify(isHindi ? 'निर्धारित मूल्य नियम सहेजा गया।' : 'Scheduled price rule saved.');
    } catch (err) {
      setErrMsg(getApiError(err));
    }
  };

  const handleExportHistory = async () => {
    const res = await fetch(`${api.defaults.baseURL}/wholesaler/pricing/history?${histQs}&export=csv`, {
      headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'wholesaler-price-history.csv';
    a.click();
    URL.revokeObjectURL(url);
  };

  const subTabs: Array<{ id: PricingSubmenuMode }> = [
    { id: 'pricing_dashboard' },
    { id: 'pricing_all' },
    { id: 'pricing_slabs' },
    { id: 'pricing_retailers' },
    { id: 'pricing_contracts' },
    { id: 'pricing_promotions' },
    { id: 'pricing_bulk' },
    { id: 'pricing_scheduled' },
    { id: 'pricing_history' },
    { id: 'pricing_rules' },
    { id: 'pricing_analytics' },
    { id: 'pricing_settings' },
  ];

  const kpiCards: Array<{ title: string; value: number; filter: string; target: PricingSubmenuMode; tone: 'blue' | 'emerald' | 'amber' | 'rose' }> = [
    { title: isHindi ? 'मूल्य निर्धारण वाले उत्पाद' : 'Total Products with Pricing', value: summary.totalProductsWithPricing ?? 0, filter: '', target: 'pricing_all', tone: 'blue' },
    { title: isHindi ? 'मात्रा-आधारित स्लैब' : 'Quantity-Based Pricing', value: summary.productsWithQuantityPricing ?? 0, filter: 'quantity_slab', target: 'pricing_slabs', tone: 'blue' },
    { title: isHindi ? 'खुदरा-विशिष्ट मूल्य' : 'Retailer-Specific Pricing', value: summary.productsWithRetailerPricing ?? 0, filter: 'retailer_specific', target: 'pricing_retailers', tone: 'emerald' },
    { title: isHindi ? 'अनुबंध मूल्य' : 'Contract Pricing', value: summary.productsWithContractPricing ?? 0, filter: 'contract', target: 'pricing_contracts', tone: 'emerald' },
    { title: isHindi ? 'सक्रिय प्रमोशन' : 'Active Promotions', value: summary.productsWithActivePromotions ?? 0, filter: 'promotional', target: 'pricing_promotions', tone: 'amber' },
    { title: isHindi ? 'निर्धारित मूल्य बदलाव' : 'Scheduled Price Changes', value: summary.productsWithScheduledChanges ?? 0, filter: 'scheduled', target: 'pricing_scheduled', tone: 'blue' },
    { title: isHindi ? 'समाप्त नियम' : 'Expired Pricing Rules', value: summary.productsWithExpiredRules ?? 0, filter: 'expired', target: 'pricing_all', tone: 'rose' },
    { title: isHindi ? 'अपूर्ण मूल्य' : 'Missing Pricing', value: summary.productsWithMissingPricing ?? 0, filter: 'missing', target: 'pricing_all', tone: 'rose' },
    { title: isHindi ? 'सक्रिय मूल्य नियम' : 'Active Pricing Rules', value: summary.activePricingRules ?? 0, filter: '', target: 'pricing_rules', tone: 'emerald' },
    { title: isHindi ? 'हालिया अपडेट (7 दिन)' : 'Recently Updated Prices', value: summary.recentlyUpdatedPrices ?? 0, filter: '', target: 'pricing_history', tone: 'amber' },
  ];

  return (
    <div className="space-y-5">
      {/* Submenu Pill Bar */}
      <Card className="p-3 bg-white border-slate-200 flex flex-wrap gap-1.5">
        {subTabs.map((st) => {
          const active = viewMode === st.id;
          return (
            <button
              key={st.id}
              type="button"
              onClick={() => switchTab(st.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                active ? 'bg-blue-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-blue-50'
              }`}
            >
              {t(`wholesaler:erp.modules.${st.id}`)}
            </button>
          );
        })}
      </Card>

      {errMsg && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs font-bold text-rose-800 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600" />
          <span>{errMsg}</span>
        </div>
      )}

      {/* 1. PRICING DASHBOARD */}
      {viewMode === 'pricing_dashboard' && (
        <div className="space-y-5">
          {isLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">Loading pricing dashboard...</Card>
          ) : isError ? (
            <Card className="p-6 text-center space-y-2 border-rose-200">
              <p className="text-xs font-bold text-rose-700">{getApiError(error)}</p>
              <Button size="sm" onClick={() => refetch()}>
                <RefreshCcw className="w-3.5 h-3.5 mr-1" /> Refresh
              </Button>
            </Card>
          ) : (
            <>
              <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
                {kpiCards.map((k) => (
                  <button
                    key={k.title}
                    type="button"
                    onClick={() => switchTab(k.target, k.filter)}
                    className="text-left p-4 rounded-2xl border border-slate-200 bg-white hover:border-blue-400 hover:shadow-md transition"
                  >
                    <div className="text-[11px] font-bold text-slate-500">{k.title}</div>
                    <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{k.value}</div>
                    <Badge tone={k.tone === 'rose' ? 'red' : k.tone === 'emerald' ? 'green' : k.tone} className="mt-2">
                      Click to inspect
                    </Badge>
                  </button>
                ))}
              </div>

              {/* Authoritative Backend Price Quote Tester */}
              <Card className="p-4 border-blue-200 bg-blue-50/40 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                    <Calculator className="w-4 h-4 text-blue-600" />
                    {isHindi ? 'रीयल-टाइम बैकएंड मूल्य गणना जाँचें' : 'Live Authoritative Backend Price Quote Simulator'}
                  </h3>
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <select
                    value={quoteProductId || products[0]?._id || ''}
                    onChange={(e) => setQuoteProductId(e.target.value)}
                    className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white min-w-[220px]"
                  >
                    {products.map((p) => (
                      <option key={p._id} value={p._id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                  <input
                    type="number"
                    min={1}
                    value={quoteQty}
                    onChange={(e) => setQuoteQty(e.target.value)}
                    placeholder="Qty"
                    className="h-9 w-24 px-2.5 rounded-xl border border-slate-300 bg-white"
                  />
                  <Button size="sm" loading={quoteBusy} onClick={() => void handleRunQuote()}>
                    {isHindi ? 'मूल्य गणना करें' : 'Calculate Backend Price'}
                  </Button>
                </div>
                {quoteResult && (
                  <div className="p-3 rounded-xl bg-white border border-blue-200 text-xs flex flex-wrap gap-4">
                    <span>
                      Rule Type: <Badge tone="blue">{String(quoteResult.pricingType)}</Badge>
                    </span>
                    <span>
                      Unit Price: <b>{formatINR(Number(quoteResult.finalUnitPricePaise || 0))}</b>
                    </span>
                    <span>
                      Subtotal: <b>{formatINR(Number(quoteResult.subtotalPaise || 0))}</b>
                    </span>
                    <span>
                      GST ({Number(quoteResult.taxBps || 0) / 100}%): <b>{formatINR(Number(quoteResult.taxPaise || 0))}</b>
                    </span>
                    <span>
                      Total: <b className="text-blue-700">{formatINR(Number(quoteResult.totalPaise || 0))}</b>
                    </span>
                  </div>
                )}
              </Card>

              <Card className="p-4 space-y-2">
                <h3 className="text-xs font-black text-slate-900">
                  {isHindi ? 'हालिया मूल्य परिवर्तन' : 'Recently Updated Prices'}
                </h3>
                {(overviewRes?.recentlyUpdated || []).slice(0, 8).map((h: any) => (
                  <div key={h._id} className="p-2.5 rounded-xl bg-slate-50 border flex items-center justify-between text-xs">
                    <div>
                      <b>{h.productId?.name || 'Product'}</b> · <Badge tone="blue">{h.priceType}</Badge>{' '}
                      {formatINR(h.previousPricePaise)} → <b>{formatINR(h.newPricePaise)}</b>
                    </div>
                    <span className="text-[11px] text-slate-500">{formatDateIST(h.createdAt)}</span>
                  </div>
                ))}
              </Card>
            </>
          )}
        </div>
      )}

      {/* 2. ALL PRODUCT PRICES */}
      {viewMode === 'pricing_all' && (
        <div className="space-y-4">
          <Card className="p-4 flex flex-wrap items-center gap-2 text-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => { setSearch(e.target.value); setPage(1); }}
                placeholder={isHindi ? 'उत्पाद या SKU खोजें...' : 'Search product name, SKU, brand...'}
                className="w-full h-9 pl-9 pr-3 rounded-xl border border-slate-300"
              />
            </div>
            <select
              value={pricingTypeFilter}
              onChange={(e) => { setPricingTypeFilter(e.target.value); setPage(1); }}
              className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
            >
              <option value="">All Pricing Types</option>
              <option value="quantity_slab">Quantity Slabs</option>
              <option value="retailer_specific">Retailer-Specific</option>
              <option value="contract">Contract Pricing</option>
              <option value="promotional">Active Promotions</option>
              <option value="scheduled">Scheduled Changes</option>
              <option value="expired">Expired Rules</option>
              <option value="missing">Missing Pricing</option>
            </select>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="h-9 px-2.5 rounded-xl border border-slate-300 bg-white"
            >
              <option value="">All Status</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive / Draft</option>
            </select>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="h-9 px-2 rounded-xl border border-slate-300" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="h-9 px-2 rounded-xl border border-slate-300" />
          </Card>

          <Card className="p-0 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b text-[11px] font-black text-slate-600 uppercase">
                  <tr>
                    <th className="p-3">Product / SKU</th>
                    <th className="p-3">MRP</th>
                    <th className="p-3">Default Wholesale</th>
                    <th className="p-3">Slabs / Rules Configured</th>
                    <th className="p-3">GST / MOQ</th>
                    <th className="p-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {products.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        {t('wholesaler:erp.common.noRecords')}
                      </td>
                    </tr>
                  ) : (
                    products.map((p) => (
                      <tr key={p._id} className="border-b border-slate-100 hover:bg-blue-50/30">
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{p.name}</div>
                          <div className="text-[11px] font-mono text-slate-500">{p.sku} · {p.unit}</div>
                        </td>
                        <td className="p-3">{formatINR(p.mrpPaise)}</td>
                        <td className="p-3 font-black text-blue-700">{formatINR(p.wholesalePricePaise)}</td>
                        <td className="p-3">
                          <div className="flex flex-wrap gap-1">
                            {p.slabsCount > 0 && <Badge tone="blue">{p.slabsCount} Slabs</Badge>}
                            {p.retailerPricesCount > 0 && <Badge tone="green">{p.retailerPricesCount} Retailer</Badge>}
                            {p.contractsCount > 0 && <Badge tone="green">{p.contractsCount} Contract</Badge>}
                            {p.activePromosCount > 0 && <Badge tone="amber">{p.activePromosCount} Promo</Badge>}
                            {p.scheduledCount > 0 && <Badge tone="blue">{p.scheduledCount} Scheduled</Badge>}
                          </div>
                        </td>
                        <td className="p-3">GST {(p.gstBps || 0) / 100}% · MOQ {p.moq}</td>
                        <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setEditProd(p);
                              setEditWsRupees((p.wholesalePricePaise / 100).toFixed(2));
                              setEditBulkRupees(p.bulkPricePaise ? (p.bulkPricePaise / 100).toFixed(2) : '');
                              setEditReason('');
                            }}
                          >
                            <Edit3 className="w-3 h-3 mr-1" /> Edit Price
                          </Button>
                          <Button
                            size="sm"
                            onClick={() => {
                              setSlabProductId(p._id);
                              switchTab('pricing_slabs');
                            }}
                          >
                            Slabs
                          </Button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
            {pagination.pages > 1 && (
              <div className="p-3 border-t flex items-center justify-between text-xs">
                <span>Page {pagination.page} / {pagination.pages} ({pagination.total})</span>
                <div className="flex gap-1.5">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((v) => v - 1)}>Prev</Button>
                  <Button size="sm" variant="outline" disabled={page >= pagination.pages} onClick={() => setPage((v) => v + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>

          {editProd && (
            <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
              <Card className="w-full max-w-md p-5 space-y-4">
                <h4 className="text-sm font-black text-slate-900">Update Default Price: {editProd.name}</h4>
                <form onSubmit={handleSaveDefaultPrice} className="space-y-3 text-xs">
                  <div>
                    <label className="block font-bold mb-1">Default Wholesale Price (₹) (MRP {formatINR(editProd.mrpPaise)})</label>
                    <input type="number" step="0.01" required value={editWsRupees} onChange={(e) => setEditWsRupees(e.target.value)} className="w-full h-10 px-3 rounded-xl border" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Optional Bulk Tier Price (₹)</label>
                    <input type="number" step="0.01" value={editBulkRupees} onChange={(e) => setEditBulkRupees(e.target.value)} className="w-full h-10 px-3 rounded-xl border" />
                  </div>
                  <div>
                    <label className="block font-bold mb-1">Change Reason (Audit Log)</label>
                    <input type="text" value={editReason} onChange={(e) => setEditReason(e.target.value)} placeholder="Seasonal rate revision" className="w-full h-10 px-3 rounded-xl border" />
                  </div>
                  <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={() => setEditProd(null)}>Cancel</Button>
                    <Button type="submit">Save & Sync</Button>
                  </div>
                </form>
              </Card>
            </div>
          )}
        </div>
      )}

      {/* 3. QUANTITY-BASED PRICING */}
      {viewMode === 'pricing_slabs' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
                <Layers className="w-4 h-4 text-blue-600" />
                {isHindi ? 'मात्रा-आधारित थोक मूल्य स्लैब' : 'Quantity-Based Wholesale Price Slabs'}
              </h3>
              <p className="text-xs text-slate-500">Server-validated non-overlapping quantity tiers synced live to B2B cart & checkout.</p>
            </div>
            <select
              value={activeProdIdForSlabs}
              onChange={(e) => setSlabProductId(e.target.value)}
              className="h-10 px-3 rounded-xl border border-slate-300 text-xs bg-white min-w-[240px]"
            >
              {products.map((p) => (
                <option key={p._id} value={p._id}>
                  {p.name} ({p.sku})
                </option>
              ))}
            </select>
          </div>

          <form onSubmit={handleSaveSlabs} className="space-y-2.5 text-xs">
            {slabsDraft.map((row, idx) => (
              <div key={idx} className="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center p-2.5 rounded-xl bg-slate-50 border">
                <input
                  type="number"
                  min={1}
                  required
                  value={row.minQty}
                  onChange={(e) => setSlabsDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, minQty: e.target.value } : r)))}
                  placeholder="Min Qty"
                  className="h-9 px-2.5 rounded-lg border bg-white"
                />
                <input
                  type="number"
                  min={1}
                  disabled={row.unlimited}
                  value={row.unlimited ? '' : row.maxQty}
                  onChange={(e) => setSlabsDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, maxQty: e.target.value } : r)))}
                  placeholder={row.unlimited ? 'Unlimited (+)' : 'Max Qty'}
                  className="h-9 px-2.5 rounded-lg border bg-white disabled:bg-slate-100"
                />
                <label className="inline-flex items-center gap-1.5 font-semibold">
                  <input
                    type="checkbox"
                    checked={row.unlimited}
                    onChange={(e) => setSlabsDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, unlimited: e.target.checked } : r)))}
                  />
                  <span>Unlimited+</span>
                </label>
                <input
                  type="number"
                  step="0.01"
                  required
                  value={row.priceRupees}
                  onChange={(e) => setSlabsDraft((prev) => prev.map((r, i) => (i === idx ? { ...r, priceRupees: e.target.value } : r)))}
                  placeholder="Price / Unit (₹)"
                  className="h-9 px-2.5 rounded-lg border bg-white font-bold"
                />
                <div className="flex items-center gap-1 col-span-2 sm:col-span-2 justify-end">
                  {idx > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => {
                      const next = [...slabsDraft];
                      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
                      setSlabsDraft(next);
                    }}>
                      <ArrowUp className="w-3 h-3" />
                    </Button>
                  )}
                  {idx < slabsDraft.length - 1 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => {
                      const next = [...slabsDraft];
                      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
                      setSlabsDraft(next);
                    }}>
                      <ArrowDown className="w-3 h-3" />
                    </Button>
                  )}
                  <Button type="button" size="sm" variant="danger" onClick={() => setSlabsDraft((prev) => prev.filter((_, i) => i !== idx))}>
                    <Trash2 className="w-3 h-3" />
                  </Button>
                </div>
              </div>
            ))}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setSlabsDraft((prev) => [...prev, { minQty: '', maxQty: '', unlimited: false, priceRupees: '' }])}
              >
                <Plus className="w-3.5 h-3.5 mr-1" /> Add Slab Row
              </Button>
              <Button type="submit">Validate & Save Slabs</Button>
            </div>
          </form>

          <div className="border-t pt-3 flex flex-wrap items-center gap-2 text-xs">
            <select value={copyTargetId} onChange={(e) => setCopyTargetId(e.target.value)} className="h-9 px-2.5 rounded-xl border bg-white min-w-[220px]">
              <option value="">Copy slabs to another product...</option>
              {products.filter((p) => p._id !== activeProdIdForSlabs).map((p) => (
                <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
              ))}
            </select>
            <Button size="sm" variant="outline" onClick={() => void handleCopySlabs()}>
              <Copy className="w-3.5 h-3.5 mr-1" /> Copy Slabs
            </Button>
          </div>
        </Card>
      )}

      {/* 4. RETAILER-SPECIFIC PRICING */}
      {viewMode === 'pricing_retailers' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Users className="w-4 h-4 text-blue-600" />
              {isHindi ? 'खुदरा-विशिष्ट निजी मूल्य निर्धारण' : 'Retailer-Specific Private Pricing'}
            </h3>
            <form onSubmit={handleSaveRetailerPrice} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <select required value={retForm.buyerId} onChange={(e) => setRetForm({ ...retForm, buyerId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Connected Retailer...</option>
                {connectedRetailers.map((r) => (
                  <option key={r.buyerId} value={r.buyerId}>{r.businessName} ({r.mobile})</option>
                ))}
              </select>
              <select required value={retForm.productId} onChange={(e) => setRetForm({ ...retForm, productId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Product...</option>
                {products.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
                ))}
              </select>
              <input required type="number" step="0.01" value={retForm.unitPriceRupees} onChange={(e) => setRetForm({ ...retForm, unitPriceRupees: e.target.value })} placeholder="Special Unit Price (₹) *" className="h-10 px-3 rounded-xl border" />
              <input type="number" min={1} value={retForm.minOrderQty} onChange={(e) => setRetForm({ ...retForm, minOrderQty: e.target.value })} placeholder="Min Order Qty" className="h-10 px-3 rounded-xl border" />
              <input type="number" min={1} value={retForm.maxOrderQty} onChange={(e) => setRetForm({ ...retForm, maxOrderQty: e.target.value })} placeholder="Max Order Qty (optional)" className="h-10 px-3 rounded-xl border" />
              <input type="datetime-local" value={retForm.effectiveFrom} onChange={(e) => setRetForm({ ...retForm, effectiveFrom: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <input type="datetime-local" value={retForm.effectiveTo} onChange={(e) => setRetForm({ ...retForm, effectiveTo: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <Button type="submit">Assign Retailer Price</Button>
            </form>
          </Card>

          <Card className="p-4 space-y-2">
            {(retailerPrices as any[]).map((rp) => (
              <div key={rp._id} className="p-3 rounded-xl bg-slate-50 border flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <b>{rp.buyerId?.fullName || 'Retailer'}</b> · {rp.productId?.name} ({rp.productId?.sku}) —{' '}
                  <b className="text-emerald-700">{formatINR(rp.unitPricePaise)}</b>
                  <Badge tone={rp.status === 'active' ? 'green' : 'amber'} className="ml-2">{rp.status}</Badge>
                </div>
                {rp.isActive && (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      await api.delete(`/wholesaler/pricing/retailer-specific/${rp._id}`);
                      invalidateAll();
                    }}
                  >
                    Deactivate
                  </Button>
                )}
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 5. CONTRACT PRICING */}
      {viewMode === 'pricing_contracts' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <FileCheck2 className="w-4 h-4 text-blue-600" />
              {isHindi ? 'अनुबंध आधारित थोक मूल्य (Contract Pricing)' : 'Create B2B Pricing Contract'}
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <select required value={ctrForm.buyerId} onChange={(e) => setCtrForm({ ...ctrForm, buyerId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Connected Retailer *</option>
                {connectedRetailers.map((r) => (
                  <option key={r.buyerId} value={r.buyerId}>{r.businessName} ({r.mobile})</option>
                ))}
              </select>
              <select required value={ctrForm.productId} onChange={(e) => setCtrForm({ ...ctrForm, productId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Product *</option>
                {products.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
                ))}
              </select>
              <input required type="number" step="0.01" value={ctrForm.contractPriceRupees} onChange={(e) => setCtrForm({ ...ctrForm, contractPriceRupees: e.target.value })} placeholder="Contract Price (₹) *" className="h-10 px-3 rounded-xl border" />
              <input type="date" required value={ctrForm.effectiveTo} onChange={(e) => setCtrForm({ ...ctrForm, effectiveTo: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <input type="number" min={1} value={ctrForm.minPurchaseQty} onChange={(e) => setCtrForm({ ...ctrForm, minPurchaseQty: e.target.value })} placeholder="Min Qty" className="h-10 px-3 rounded-xl border" />
              <input type="number" min={1} value={ctrForm.maxPurchaseQty} onChange={(e) => setCtrForm({ ...ctrForm, maxPurchaseQty: e.target.value })} placeholder="Max Qty" className="h-10 px-3 rounded-xl border" />
              <input type="text" value={ctrForm.terms} onChange={(e) => setCtrForm({ ...ctrForm, terms: e.target.value })} placeholder="Contract terms & conditions" className="sm:col-span-2 h-10 px-3 rounded-xl border" />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="outline" onClick={() => void handleSaveContract('draft')}>Save Draft</Button>
              <Button type="button" size="sm" variant="outline" onClick={() => void handleSaveContract('submit')}>Submit</Button>
              <Button type="button" size="sm" onClick={() => void handleSaveContract('activate')}>Activate Contract</Button>
            </div>
          </Card>

          <Card className="p-4 space-y-2">
            {(contracts as any[]).map((c) => (
              <div key={c._id} className="p-3 rounded-xl bg-slate-50 border flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <span className="font-mono font-bold text-blue-700 mr-2">{c.contractNumber || 'CTR'}</span>
                  <b>{c.buyerId?.fullName}</b> · {c.productId?.name} — <b>{formatINR(c.contractPricePaise)}</b>
                  <Badge tone={c.status === 'active' ? 'green' : c.status === 'expired' ? 'red' : 'amber'} className="ml-2">{c.status}</Badge>
                </div>
                <div className="flex gap-1.5">
                  {c.status !== 'active' && c.status !== 'expired' && (
                    <Button size="sm" onClick={async () => { await api.patch(`/wholesaler/pricing/contracts/${c._id}/status`, { status: 'active' }); invalidateAll(); }}>Activate</Button>
                  )}
                  {c.status === 'active' && (
                    <Button size="sm" variant="danger" onClick={async () => { await api.patch(`/wholesaler/pricing/contracts/${c._id}/status`, { status: 'terminated' }); invalidateAll(); }}>Terminate</Button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 6. PROMOTIONAL PRICING */}
      {viewMode === 'pricing_promotions' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Tag className="w-4 h-4 text-blue-600" />
              {isHindi ? 'प्रमोशनल मूल्य कॉन्फ़िगरेशन' : 'Product & Retailer Promotional Pricing'}
            </h3>
            <form onSubmit={handleSavePromotion} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <input required value={promoForm.name} onChange={(e) => setPromoForm({ ...promoForm, name: e.target.value })} placeholder="Promotion Name *" className="h-10 px-3 rounded-xl border" />
              <select required value={promoForm.productId} onChange={(e) => setPromoForm({ ...promoForm, productId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Product *</option>
                {products.map((p) => (<option key={p._id} value={p._id}>{p.name} ({p.sku})</option>))}
              </select>
              <select value={promoForm.discountType} onChange={(e) => setPromoForm({ ...promoForm, discountType: e.target.value as any })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="fixed_price">Promo Price (₹)</option>
                <option value="flat">Flat Discount (₹ off)</option>
                <option value="percentage">% Percentage Off</option>
              </select>
              <input required type="number" step="0.01" value={promoForm.value} onChange={(e) => setPromoForm({ ...promoForm, value: e.target.value })} placeholder="Value (₹ or %) *" className="h-10 px-3 rounded-xl border" />
              <input required type="datetime-local" value={promoForm.startsAt} onChange={(e) => setPromoForm({ ...promoForm, startsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <input required type="datetime-local" value={promoForm.endsAt} onChange={(e) => setPromoForm({ ...promoForm, endsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <label className="inline-flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={promoForm.saveAsDraft} onChange={(e) => setPromoForm({ ...promoForm, saveAsDraft: e.target.checked })} />
                <span>Save as Draft</span>
              </label>
              <Button type="submit">Create Promotion</Button>
            </form>
          </Card>

          <Card className="p-4 space-y-2">
            {(promotions as any[]).map((pr) => (
              <div key={pr._id} className="p-3 rounded-xl bg-slate-50 border flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <b>{pr.name}</b> ({pr.code}) · {pr.productId?.name} — <b>{formatINR(pr.promotionalPricePaise)}</b>
                  <Badge tone={pr.lifecycleStatus === 'active' ? 'green' : pr.lifecycleStatus === 'expired' ? 'red' : 'amber'} className="ml-2">{pr.lifecycleStatus}</Badge>
                </div>
                <div className="flex gap-1.5">
                  {pr.lifecycleStatus !== 'cancelled' && (
                    <Button size="sm" variant="outline" onClick={async () => {
                      await api.patch(`/wholesaler/pricing/promotions/${pr._id}/status`, { status: pr.isActive ? 'paused' : 'active' });
                      invalidateAll();
                    }}>
                      {pr.isActive ? 'Pause' : 'Activate'}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 7. BULK DISCOUNTS */}
      {viewMode === 'pricing_bulk' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <Percent className="w-4 h-4 text-blue-600" />
              {isHindi ? 'बल्क छूट नियम प्रबंधन' : 'Bulk Purchase Discount Rules'}
            </h3>
            <form onSubmit={handleSaveBulkDiscount} className="space-y-3 text-xs">
              <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2">
                <input required value={bulkForm.name} onChange={(e) => setBulkForm({ ...bulkForm, name: e.target.value })} placeholder="Rule Name *" className="h-10 px-3 rounded-xl border" />
                <select value={bulkForm.scope} onChange={(e) => setBulkForm({ ...bulkForm, scope: e.target.value as any })} className="h-10 px-3 rounded-xl border bg-white">
                  <option value="product">Single Product</option>
                  <option value="all_wholesale">All Wholesale Catalog</option>
                </select>
                {bulkForm.scope === 'product' && (
                  <select required value={bulkForm.productId} onChange={(e) => setBulkForm({ ...bulkForm, productId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                    <option value="">Select Product *</option>
                    {products.map((p) => (<option key={p._id} value={p._id}>{p.name}</option>))}
                  </select>
                )}
                <input required type="datetime-local" value={bulkForm.startsAt} onChange={(e) => setBulkForm({ ...bulkForm, startsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
                <input required type="datetime-local" value={bulkForm.endsAt} onChange={(e) => setBulkForm({ ...bulkForm, endsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
              </div>
              {bulkForm.slabs.map((s, idx) => (
                <div key={idx} className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-2.5 rounded-xl bg-slate-50 border">
                  <input required type="number" min={1} value={s.minQty} onChange={(e) => setBulkForm((p) => ({ ...p, slabs: p.slabs.map((r, i) => i === idx ? { ...r, minQty: e.target.value } : r) }))} placeholder="Min Qty" className="h-9 px-2.5 rounded-lg border bg-white" />
                  <input type="number" min={1} value={s.maxQty} onChange={(e) => setBulkForm((p) => ({ ...p, slabs: p.slabs.map((r, i) => i === idx ? { ...r, maxQty: e.target.value } : r) }))} placeholder="Max Qty (blank=+)" className="h-9 px-2.5 rounded-lg border bg-white" />
                  <select value={s.discountType} onChange={(e) => setBulkForm((p) => ({ ...p, slabs: p.slabs.map((r, i) => i === idx ? { ...r, discountType: e.target.value as any } : r) }))} className="h-9 px-2.5 rounded-lg border bg-white">
                    <option value="percentage">% Percentage</option>
                    <option value="flat">₹ Flat Off</option>
                  </select>
                  <input required type="number" step="0.01" value={s.discountValue} onChange={(e) => setBulkForm((p) => ({ ...p, slabs: p.slabs.map((r, i) => i === idx ? { ...r, discountValue: e.target.value } : r) }))} placeholder="Value *" className="h-9 px-2.5 rounded-lg border bg-white" />
                  <input type="number" step="0.01" value={s.maxDiscountRupees} onChange={(e) => setBulkForm((p) => ({ ...p, slabs: p.slabs.map((r, i) => i === idx ? { ...r, maxDiscountRupees: e.target.value } : r) }))} placeholder="Cap (₹)" className="h-9 px-2.5 rounded-lg border bg-white" />
                </div>
              ))}
              <Button type="submit">Create Bulk Discount Rule</Button>
            </form>
          </Card>

          <Card className="p-4 space-y-2">
            {(bulkRules as any[]).map((r) => (
              <div key={r._id} className="p-3 rounded-xl bg-slate-50 border flex items-center justify-between text-xs">
                <div>
                  <b>{r.name}</b> ({r.code}) · {r.slabs?.length || 0} tiers
                  <Badge tone={r.isActive ? 'green' : 'amber'} className="ml-2">{r.lifecycleStatus}</Badge>
                </div>
                <Button size="sm" variant="outline" onClick={async () => {
                  await api.patch(`/wholesaler/pricing/bulk-discounts/${r._id}/status`, { isActive: !r.isActive });
                  invalidateAll();
                }}>
                  {r.isActive ? 'Disable' : 'Enable'}
                </Button>
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 8. SCHEDULED PRICES */}
      {viewMode === 'pricing_scheduled' && (
        <div className="space-y-4">
          <Card className="p-5 space-y-4">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-blue-600" />
              {isHindi ? 'निर्धारित भविष्य मूल्य परिवर्तन' : 'Schedule Future Price Changes (Server-Automated)'}
            </h3>
            <form onSubmit={handleSaveScheduled} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <input required value={schedForm.title} onChange={(e) => setSchedForm({ ...schedForm, title: e.target.value })} placeholder="Schedule Title *" className="h-10 px-3 rounded-xl border" />
              <select required value={schedForm.productId} onChange={(e) => setSchedForm({ ...schedForm, productId: e.target.value })} className="h-10 px-3 rounded-xl border bg-white">
                <option value="">Select Product *</option>
                {products.map((p) => (<option key={p._id} value={p._id}>{p.name}</option>))}
              </select>
              <input required type="number" step="0.01" value={schedForm.priceRupees} onChange={(e) => setSchedForm({ ...schedForm, priceRupees: e.target.value })} placeholder="Effective Price (₹) *" className="h-10 px-3 rounded-xl border" />
              <input required type="number" min={1} value={schedForm.minQty} onChange={(e) => setSchedForm({ ...schedForm, minQty: e.target.value })} placeholder="Min Qty" className="h-10 px-3 rounded-xl border" />
              <input required type="datetime-local" value={schedForm.startsAt} onChange={(e) => setSchedForm({ ...schedForm, startsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <input required type="datetime-local" value={schedForm.endsAt} onChange={(e) => setSchedForm({ ...schedForm, endsAt: e.target.value })} className="h-10 px-3 rounded-xl border" />
              <Button type="submit" className="lg:col-span-2">Schedule Price Rule</Button>
            </form>
          </Card>

          <Card className="p-4 space-y-2">
            {(scheduledList as any[]).map((sc) => (
              <div key={sc._id} className="p-3 rounded-xl bg-slate-50 border flex flex-wrap items-center justify-between gap-2 text-xs">
                <div>
                  <b>{sc.title}</b> · {sc.productId?.name} — <b>{formatINR(sc.pricePaise)}</b> ({formatDateIST(sc.startsAt)} → {formatDateIST(sc.endsAt)})
                  <Badge tone={sc.status === 'active' ? 'green' : sc.status === 'scheduled' ? 'blue' : 'amber'} className="ml-2">{sc.status}</Badge>
                </div>
                {['scheduled', 'active'].includes(sc.status) && (
                  <Button size="sm" variant="outline" onClick={async () => { await api.patch(`/wholesaler/pricing/scheduled/${sc._id}/cancel`, {}); invalidateAll(); }}>
                    Cancel
                  </Button>
                )}
              </div>
            ))}
          </Card>
        </div>
      )}

      {/* 9. PRICE HISTORY */}
      {viewMode === 'pricing_history' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
              <History className="w-4 h-4 text-blue-600" />
              {isHindi ? 'अपेंड-ओनली मूल्य परिवर्तन ऑडिट लॉग' : 'Append-Only Price History & Audit Trail'}
            </h3>
            <Button size="sm" variant="outline" onClick={() => void handleExportHistory()}>
              <Download className="w-3.5 h-3.5 mr-1" /> Export CSV
            </Button>
          </div>
          <div className="grid sm:grid-cols-3 gap-2 text-xs">
            <input type="text" value={histSearch} onChange={(e) => setHistSearch(e.target.value)} placeholder="Search product, SKU, reason..." className="h-9 px-3 rounded-xl border" />
            <select value={histProductId} onChange={(e) => setHistProductId(e.target.value)} className="h-9 px-2.5 rounded-xl border bg-white">
              <option value="">All Products</option>
              {products.map((p) => (<option key={p._id} value={p._id}>{p.name}</option>))}
            </select>
            <select value={histType} onChange={(e) => setHistType(e.target.value)} className="h-9 px-2.5 rounded-xl border bg-white">
              <option value="all">All Pricing Types</option>
              <option value="wholesale">Default Wholesale</option>
              <option value="slab">Quantity Slabs</option>
              <option value="retailer_specific">Retailer-Specific</option>
              <option value="contract">Contract Pricing</option>
              <option value="promotional">Promotional</option>
              <option value="scheduled">Scheduled</option>
            </select>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead>
                <tr className="border-b text-[11px] font-black text-slate-500 uppercase">
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Prev → New</th>
                  <th className="py-2 pr-3">Ref / Retailer</th>
                  <th className="py-2">Reason</th>
                </tr>
              </thead>
              <tbody>
                {(historyList as any[]).map((h) => (
                  <tr key={h._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 whitespace-nowrap">{formatDateIST(h.createdAt)}</td>
                    <td className="py-2 pr-3 font-bold">{h.productId?.name || 'Product'} ({h.productId?.sku || ''})</td>
                    <td className="py-2 pr-3"><Badge tone="blue">{h.priceType}</Badge></td>
                    <td className="py-2 pr-3">{formatINR(h.previousPricePaise)} → <b>{formatINR(h.newPricePaise)}</b></td>
                    <td className="py-2 pr-3">{h.contractRef || h.promotionRef || h.retailerName || h.slabLabel || '—'}</td>
                    <td className="py-2 text-slate-600">{h.reason || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 10. PRICING RULES & PRECEDENCE */}
      {viewMode === 'pricing_rules' && rulesData && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-blue-600" />
            {isHindi ? 'मूल्य प्राथमिकता व संघर्ष-रोधी इंजन' : 'Authoritative Pricing Precedence & Conflict Engine'}
          </h3>
          <div className="grid sm:grid-cols-5 gap-2 text-xs">
            {(rulesData.precedenceOrder as string[] || []).map((step, i) => (
              <div key={step} className="p-3 rounded-xl bg-blue-50/70 border border-blue-200">
                <div className="text-[10px] font-black text-blue-700">PRIORITY {i + 1}</div>
                <div className="font-bold text-slate-900 capitalize mt-0.5">{step.replace(/_/g, ' ')}</div>
              </div>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border">Contracts: <b>{rulesData.counts?.contracts ?? 0}</b></div>
            <div className="p-3 rounded-xl bg-slate-50 border">Retailer Specific: <b>{rulesData.counts?.retailerSpecific ?? 0}</b></div>
            <div className="p-3 rounded-xl bg-slate-50 border">Promotions: <b>{rulesData.counts?.promotions ?? 0}</b></div>
            <div className="p-3 rounded-xl bg-slate-50 border">Qty Slabs: <b>{rulesData.counts?.quantitySlabs ?? 0}</b></div>
            <div className="p-3 rounded-xl bg-slate-50 border">Bulk Rules: <b>{rulesData.counts?.bulkDiscounts ?? 0}</b></div>
            <div className="p-3 rounded-xl bg-slate-50 border">Scheduled: <b>{rulesData.counts?.scheduled ?? 0}</b></div>
          </div>
        </Card>
      )}

      {/* 11. PRICING ANALYTICS */}
      {viewMode === 'pricing_analytics' && analyticsData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <Card className="p-4"><div className="text-slate-500">Active Pricing Products</div><div className="text-2xl font-black mt-1">{analyticsData.productsWithActivePricing}</div></Card>
            <Card className="p-4"><div className="text-slate-500">Scheduled Rules</div><div className="text-2xl font-black mt-1">{analyticsData.productsWithScheduledPrices}</div></Card>
            <Card className="p-4"><div className="text-slate-500">Active Promotions</div><div className="text-2xl font-black mt-1">{analyticsData.productsWithPromotionalPricing}</div></Card>
            <Card className="p-4"><div className="text-slate-500">Avg Wholesale Price</div><div className="text-2xl font-black text-blue-700 mt-1">{formatINR(analyticsData.avgWholesalePricePaise)}</div></Card>
          </div>
          <Card className="p-4 space-y-2 text-xs">
            <h4 className="font-black text-slate-900 flex items-center gap-1.5"><BarChart3 className="w-4 h-4 text-blue-600" /> Pricing Tier Usage (Actual B2B Order Snapshots)</h4>
            {(analyticsData.tierUsage as any[]).length === 0 ? (
              <p className="text-slate-500">{t('wholesaler:erp.common.noRecords')}</p>
            ) : (
              (analyticsData.tierUsage as any[]).map((u) => (
                <div key={u.pricingType} className="p-2.5 rounded-xl bg-slate-50 border flex flex-wrap justify-between">
                  <span className="font-bold">{u.pricingType}</span>
                  <span>Orders: <b>{u.ordersCount}</b> · Units: <b>{u.unitsSold}</b> · Revenue: <b>{formatINR(u.revenuePaise)}</b> · Discount Impact: <b>{formatINR(u.discountImpactPaise)}</b></span>
                </div>
              ))
            )}
          </Card>
        </div>
      )}

      {/* 12. PRICING SETTINGS */}
      {viewMode === 'pricing_settings' && pricingSettings && (
        <Card className="p-5 max-w-2xl space-y-4">
          <h3 className="text-sm font-black text-slate-900 flex items-center gap-1.5">
            <Settings className="w-4 h-4 text-blue-600" />
            {isHindi ? 'थोक मूल्य और स्टैकिंग नीति सेटिंग्स' : 'Wholesale Pricing Engine & Stacking Policy'}
          </h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.put('/wholesaler/pricing/settings', settingsDraft || pricingSettings);
                setSettingsDraft(null);
                invalidateAll();
                notify(isHindi ? 'मूल्य सेटिंग्स सहेजी गईं।' : 'Pricing engine settings saved.');
              } catch (err) {
                setErrMsg(getApiError(err));
              }
            }}
            className="space-y-3 text-xs"
          >
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean((settingsDraft || pricingSettings).enforceSlabContinuity)}
                onChange={(e) => setSettingsDraft({ ...(settingsDraft || pricingSettings), enforceSlabContinuity: e.target.checked })}
              />
              <span>Require contiguous quantity slab ranges (reject gaps)</span>
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean((settingsDraft || pricingSettings).allowBulkDiscountWithSlab)}
                onChange={(e) => setSettingsDraft({ ...(settingsDraft || pricingSettings), allowBulkDiscountWithSlab: e.target.checked })}
              />
              <span>Allow Bulk Discount rules on Quantity-Slab priced orders</span>
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean((settingsDraft || pricingSettings).allowPromotionStacking)}
                onChange={(e) => setSettingsDraft({ ...(settingsDraft || pricingSettings), allowPromotionStacking: e.target.checked })}
              />
              <span>Allow promotional stacking over negotiated/contract rates</span>
            </label>
            <label className="flex items-center gap-2 font-semibold">
              <input
                type="checkbox"
                checked={Boolean((settingsDraft || pricingSettings).contractRequiresLegalApproval)}
                onChange={(e) => setSettingsDraft({ ...(settingsDraft || pricingSettings), contractRequiresLegalApproval: e.target.checked })}
              />
              <span>Require linked Signed Legal Agreement before activating Contract Pricing</span>
            </label>
            <Button type="submit">{t('wholesaler:erp.common.saveChanges')}</Button>
          </form>
        </Card>
      )}
    </div>
  );
}
