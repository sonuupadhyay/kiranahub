import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  BadgePercent,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Eye,
  FileCheck2,
  History,
  Layers,
  Lock,
  MapPin,
  Package,
  PauseCircle,
  Percent,
  PlayCircle,
  Plus,
  ReceiptIndianRupee,
  RefreshCw,
  RotateCcw,
  Scale,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Store,
  Trash2,
  Upload,
  Wallet,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { useLanguage } from '../../hooks/useLanguage';
import { Badge, Button, Card, EmptyState } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';

export const COMMISSION_SIDEBAR_TABS = new Set([
  'comm-dashboard',
  'comm-rules',
  'comm-retailer',
  'comm-wholesaler',
  'comm-category',
  'comm-product',
  'comm-city',
  'comm-contracts',
  'comm-transactions',
  'comm-pending',
  'comm-eligible',
  'comm-earned',
  'comm-settled',
  'comm-reversals',
  'comm-adjustments',
  'comm-settlement-reports',
  'comm-history',
  'comm-settings',
]);

function statusTone(s?: string): 'green' | 'amber' | 'red' | 'blue' | 'slate' {
  if (['earned', 'settled', 'active', 'approved'].includes(s || '')) return 'green';
  if (['eligible', 'scheduled', 'processing', 'under_review'].includes(s || '')) return 'blue';
  if (['pending', 'pending_approval', 'draft', 'on_hold', 'paused', 'partially_reversed'].includes(s || '')) return 'amber';
  if (['reversed', 'not_eligible', 'disputed', 'rejected', 'failed', 'expired', 'terminated'].includes(s || '')) return 'red';
  return 'slate';
}

export function AdminCommissionManagement({
  tab,
  onNotify,
  onNavigateTab,
}: {
  tab: string;
  onNotify: (msg: string) => void;
  onNavigateTab?: (tabId: string) => void;
}) {
  const { t, isHindi } = useLanguage();
  const qc = useQueryClient();
  const c = (k: string) => t(`admin:commMgmt.${k}`);
  const stLabel = (s?: string) => (s ? t(`admin:commMgmt.statuses.${s}`, { defaultValue: s.replace(/_/g, ' ') }) : '—');

  // Filters & Pagination
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('all');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [commissionTypeFilter, setCommissionTypeFilter] = useState('all');
  const [txTypeFilter, setTxTypeFilter] = useState('all');
  const [retailerFilter, setRetailerFilter] = useState('');
  const [wholesalerFilter, setWholesalerFilter] = useState('');
  const [productFilter, setProductFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [cityFilter, setCityFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [periodType, setPeriodType] = useState<'daily' | 'weekly' | 'monthly' | 'custom'>('monthly');

  // Modals & Detail
  const [showModal, setShowModal] = useState<null | 'rule' | 'contract' | 'reversal' | 'adjustment' | 'hold' | 'preview'>(null);
  const [detailTxId, setDetailTxId] = useState<string | null>(null);
  const [versionsCode, setVersionsCode] = useState<string | null>(null);
  const [utrInputs, setUtrInputs] = useState<Record<string, string>>({});

  // Forms
  const [ruleForm, setRuleForm] = useState({
    code: '',
    name: '',
    description: '',
    commissionType: 'retailer' as 'retailer' | 'wholesaler' | 'category' | 'product' | 'city',
    channel: 'b2c' as 'b2c' | 'b2b' | 'both',
    sellerType: 'all' as 'all' | 'shop' | 'wholesaler',
    sellerId: '',
    productId: '',
    categoryId: '',
    city: '',
    feeMode: 'percentage' as 'percentage' | 'fixed' | 'tier',
    ratePct: '3.5',
    fixedRupees: '25',
    fixedApplyScope: 'per_transaction' as 'per_transaction' | 'per_line_item' | 'per_unit',
    tierMetric: 'transaction_amount' as 'transaction_amount' | 'product_quantity' | 'monthly_sales_volume' | 'transaction_count',
    tiers: [
      { label: 'Tier 1', minThreshold: '0', maxThreshold: '5000', ratePct: '3', fixedRupees: '0' },
      { label: 'Tier 2', minThreshold: '5001', maxThreshold: '', ratePct: '2', fixedRupees: '0' },
    ],
    baseType: 'product_subtotal' as 'product_subtotal' | 'line_item_value' | 'net_order_value',
    includeGst: false,
    includeDelivery: false,
    minTransactionRupees: '0',
    minFeeRupees: '0',
    maxFeeRupees: '',
    eligibilityEvent: 'order_delivered',
    combineMode: 'replace' as 'replace' | 'stack',
    priority: '50',
    effectiveFrom: new Date().toISOString().slice(0, 16),
    effectiveTo: '',
    changeReason: '',
  });

  const [contractForm, setContractForm] = useState({
    contractCode: '',
    contractName: '',
    sellerType: 'shop' as 'shop' | 'wholesaler',
    sellerId: '',
    contractType: 'retailer_custom' as 'retailer_custom' | 'wholesaler_custom' | 'strategic_partner' | 'volume_commitment',
    calculationMethod: 'percentage' as 'percentage' | 'fixed' | 'tier',
    ratePct: '2.5',
    fixedRupees: '30',
    transactionType: 'b2c' as 'b2c' | 'b2b' | 'both',
    eligibilityTrigger: 'order_delivered',
    citiesCsv: '',
    effectiveFrom: new Date().toISOString().slice(0, 16),
    effectiveTo: '',
    contractDocumentUrl: '',
    priority: '10',
    notes: '',
  });

  const [revForm, setRevForm] = useState({
    orderNumber: '',
    triggerEvent: 'calculation_correction',
    affectedRupees: '',
    reason: '',
  });

  const [adjForm, setAdjForm] = useState({
    commissionTransactionId: '',
    sellerType: 'shop' as 'shop' | 'wholesaler',
    sellerId: '',
    transactionType: 'b2c' as 'b2c' | 'b2b',
    adjustmentType: 'credit' as 'credit' | 'debit' | 'correction',
    amountRupees: '50',
    reason: '',
    evidenceUrl: '',
  });

  const [holdForm, setHoldForm] = useState({
    commissionTransactionId: '',
    reason: '',
    evidenceUrl: '',
  });

  const [previewForm, setPreviewForm] = useState({
    channel: 'b2c' as 'b2c' | 'b2b',
    sellerId: '',
    city: 'Bhopal',
    productId: '',
    categoryId: '',
    quantity: '2',
    grossRupees: '1000',
    discountRupees: '0',
    taxRupees: '50',
    deliveryRupees: '30',
  });
  const [previewResult, setPreviewResult] = useState<Record<string, unknown> | null>(null);

  // Queries
  const lookupsQ = useQuery({
    queryKey: ['admin-comm-lookups'],
    queryFn: async () => (await api.get('/admin/commission-management/lookups')).data.data,
    staleTime: 60_000,
  });

  const dashboardQ = useQuery({
    queryKey: [
      'admin-comm-dashboard',
      range,
      fromDate,
      toDate,
      commissionTypeFilter,
      txTypeFilter,
      retailerFilter,
      wholesalerFilter,
      productFilter,
      categoryFilter,
      cityFilter,
      statusFilter,
    ],
    enabled: tab === 'comm-dashboard',
    queryFn: async () =>
      (
        await api.get('/admin/commission-management/dashboard', {
          params: {
            range,
            from: fromDate || undefined,
            to: toDate || undefined,
            commissionType: commissionTypeFilter,
            transactionType: txTypeFilter,
            retailerId: retailerFilter || undefined,
            wholesalerId: wholesalerFilter || undefined,
            productId: productFilter || undefined,
            categoryId: categoryFilter || undefined,
            city: cityFilter || undefined,
            status: statusFilter,
          },
        })
      ).data.data,
  });

  const ruleScopedType =
    tab === 'comm-retailer'
      ? 'retailer'
      : tab === 'comm-wholesaler'
        ? 'wholesaler'
        : tab === 'comm-category'
          ? 'category'
          : tab === 'comm-product'
            ? 'product'
            : tab === 'comm-city'
              ? 'city'
              : commissionTypeFilter;

  const isRuleView = ['comm-rules', 'comm-retailer', 'comm-wholesaler', 'comm-category', 'comm-product', 'comm-city'].includes(tab);

  const rulesQ = useQuery({
    queryKey: ['admin-comm-rules', ruleScopedType, txTypeFilter, statusFilter, search],
    enabled: isRuleView,
    queryFn: async () =>
      (
        await api.get('/admin/commission-management/rules', {
          params: {
            commissionType: ruleScopedType,
            channel: txTypeFilter,
            status: statusFilter,
            search: search || undefined,
          },
        })
      ).data.data,
  });

  const contractsQ = useQuery({
    queryKey: ['admin-comm-contracts'],
    enabled: tab === 'comm-contracts',
    queryFn: async () => (await api.get('/admin/commission-management/contracts')).data.data,
  });

  const txStatusFixed =
    tab === 'comm-pending'
      ? 'pending'
      : tab === 'comm-eligible'
        ? 'eligible'
        : tab === 'comm-earned'
          ? 'earned'
          : tab === 'comm-settled'
            ? 'settled'
            : statusFilter;

  const isTxView =
    ['comm-transactions', 'comm-pending', 'comm-eligible', 'comm-earned', 'comm-settled'].includes(tab) ||
    ['comm-retailer', 'comm-wholesaler', 'comm-category', 'comm-product', 'comm-city'].includes(tab);

  const txQ = useQuery({
    queryKey: ['admin-comm-txs', tab, txStatusFixed, txTypeFilter, ruleScopedType, search, page, fromDate, toDate, cityFilter],
    enabled: isTxView,
    queryFn: async () =>
      (
        await api.get('/admin/commission-management/transactions', {
          params: {
            status: txStatusFixed,
            transactionType: txTypeFilter,
            commissionType: ['comm-retailer', 'comm-wholesaler', 'comm-category', 'comm-product', 'comm-city'].includes(tab)
              ? ruleScopedType
              : undefined,
            city: cityFilter || undefined,
            search: search || undefined,
            from: fromDate || undefined,
            to: toDate || undefined,
            page,
            limit: 20,
          },
        })
      ).data.data,
  });

  const detailTxQ = useQuery({
    queryKey: ['admin-comm-tx-detail', detailTxId],
    enabled: Boolean(detailTxId),
    queryFn: async () => (await api.get(`/admin/commission-management/transactions/${detailTxId}`)).data.data,
  });

  const versionsQ = useQuery({
    queryKey: ['admin-comm-rule-versions', versionsCode],
    enabled: Boolean(versionsCode),
    queryFn: async () => (await api.get(`/admin/commission-management/rules/${versionsCode}/versions`)).data.data,
  });

  const reversalsQ = useQuery({
    queryKey: ['admin-comm-reversals'],
    enabled: tab === 'comm-reversals',
    queryFn: async () => (await api.get('/admin/commission-management/reversals')).data.data,
  });

  const adjustmentsQ = useQuery({
    queryKey: ['admin-comm-adjustments'],
    enabled: tab === 'comm-adjustments',
    queryFn: async () => (await api.get('/admin/commission-management/adjustments')).data.data,
  });

  const settlementReportsQ = useQuery({
    queryKey: ['admin-comm-settlements', periodType, fromDate, toDate, statusFilter],
    enabled: tab === 'comm-settlement-reports',
    queryFn: async () =>
      (
        await api.get('/admin/commission-management/settlement-reports', {
          params: {
            periodType,
            from: fromDate || undefined,
            to: toDate || undefined,
            status: statusFilter,
          },
        })
      ).data.data,
  });

  const historyQ = useQuery({
    queryKey: ['admin-comm-history', search],
    enabled: tab === 'comm-history',
    queryFn: async () => (await api.get('/admin/commission-management/history', { params: { search: search || undefined } })).data.data,
  });

  const settingsQ = useQuery({
    queryKey: ['admin-comm-settings'],
    enabled: tab === 'comm-settings',
    queryFn: async () => (await api.get('/admin/commission-management/settings')).data.data,
  });
  const [settingsDraft, setSettingsDraft] = useState<Record<string, unknown> | null>(null);
  const effSettings = settingsDraft || settingsQ.data || {};

  const invalidateAll = () => {
    qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0] || '').startsWith('admin-comm') });
  };

  const handleUploadDoc = async (file: File, onUrl: (url: string) => void) => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('folder', 'kiranasetu/contracts');
      const r = await api.post('/uploads/image', fd, { headers: { 'Content-Type': 'multipart/form-data' } });
      const url = r.data.data?.url || r.data.data?.secure_url;
      if (url) onUrl(url);
      onNotify(c('messages.docUploaded'));
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const downloadExport = async (format: 'csv' | 'excel') => {
    try {
      const res = await api.get('/admin/commission-management/transactions/export', {
        params: {
          format,
          status: txStatusFixed,
          transactionType: txTypeFilter,
          search: search || undefined,
          from: fromDate || undefined,
          to: toDate || undefined,
        },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `commission-transactions.${format === 'excel' ? 'xls' : 'csv'}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      onNotify(getApiError(e));
    }
  };

  const lookups = lookupsQ.data || { retailers: [], wholesalers: [], categories: [], products: [], cities: ['Bhopal'] };
  const k = dashboardQ.data?.kpis || {};

  const kpiCards = [
    { label: c('kpis.total'), value: formatINR(k.totalCommissionPaise ?? 0), nav: 'comm-transactions' },
    { label: c('kpis.pending'), value: formatINR(k.pendingCommissionPaise ?? 0), nav: 'comm-pending' },
    { label: c('kpis.eligible'), value: formatINR(k.eligibleCommissionPaise ?? 0), nav: 'comm-eligible' },
    { label: c('kpis.earned'), value: formatINR(k.earnedCommissionPaise ?? 0), nav: 'comm-earned' },
    { label: c('kpis.settled'), value: formatINR(k.settledCommissionPaise ?? 0), nav: 'comm-settled' },
    { label: c('kpis.reversed'), value: formatINR(k.reversedCommissionPaise ?? 0), nav: 'comm-reversals' },
    { label: c('kpis.adjustments'), value: formatINR(k.commissionAdjustmentsPaise ?? 0), nav: 'comm-adjustments' },
    { label: c('kpis.retailer'), value: formatINR(k.retailerCommissionPaise ?? 0), nav: 'comm-retailer' },
    { label: c('kpis.wholesaler'), value: formatINR(k.wholesalerCommissionPaise ?? 0), nav: 'comm-wholesaler' },
    { label: c('kpis.b2c'), value: formatINR(k.b2cCommissionPaise ?? 0), nav: 'comm-transactions' },
    { label: c('kpis.b2b'), value: formatINR(k.b2bCommissionPaise ?? 0), nav: 'comm-transactions' },
    { label: c('kpis.thisMonth'), value: formatINR(k.commissionThisMonthPaise ?? 0), nav: 'comm-earned' },
    { label: c('kpis.thisYear'), value: formatINR(k.commissionThisYearPaise ?? 0), nav: 'comm-earned' },
    { label: c('kpis.outstandingSettlements'), value: formatINR(k.outstandingSettlementsPaise ?? 0), nav: 'comm-settlement-reports' },
  ];

  const movePriority = (idx: number, dir: -1 | 1) => {
    const cur = [...(effSettings.priorityOrder || ['contract', 'product', 'retailer', 'wholesaler', 'category', 'city'])];
    const target = idx + dir;
    if (target < 0 || target >= cur.length) return;
    [cur[idx], cur[target]] = [cur[target], cur[idx]];
    setSettingsDraft({ ...effSettings, priorityOrder: cur });
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h2 className="text-base font-extrabold text-slate-900">{c('title')}</h2>
            <Badge tone="blue">{isHindi ? 'इवेंट-आधारित कमीशन इंजन' : 'Event-Driven Ledger'}</Badge>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">{c('subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setShowModal('preview')}>
            <Scale className="w-3.5 h-3.5 mr-1" /> {c('actions.preview')}
          </Button>
          <Button
            size="sm"
            onClick={() => {
              if (tab === 'comm-contracts') setShowModal('contract');
              else if (tab === 'comm-reversals') setShowModal('reversal');
              else if (tab === 'comm-adjustments') setShowModal('adjustment');
              else {
                if (['comm-retailer', 'comm-wholesaler', 'comm-category', 'comm-product', 'comm-city'].includes(tab)) {
                  const mapped = tab.replace('comm-', '') as typeof ruleForm.commissionType;
                  setRuleForm((f) => ({
                    ...f,
                    commissionType: mapped,
                    channel: mapped === 'wholesaler' ? 'b2b' : 'b2c',
                    sellerType: mapped === 'wholesaler' ? 'wholesaler' : 'shop',
                  }));
                }
                setShowModal('rule');
              }
            }}
          >
            <Plus className="w-3.5 h-3.5 mr-1" />
            {tab === 'comm-contracts'
              ? c('actions.createContract')
              : tab === 'comm-reversals'
                ? c('actions.createReversal')
                : tab === 'comm-adjustments'
                  ? c('actions.createAdjustment')
                  : c('actions.createRule')}
          </Button>
          {isTxView && (
            <>
              <Button size="sm" variant="outline" onClick={() => void downloadExport('csv')}>
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => void downloadExport('excel')}>
                <Download className="w-3.5 h-3.5 mr-1" /> Excel
              </Button>
            </>
          )}
          <Button size="sm" variant="ghost" onClick={invalidateAll}>
            <RefreshCw className="w-3.5 h-3.5" />
          </Button>
        </div>
      </Card>

      {/* 1. COMMISSION DASHBOARD */}
      {tab === 'comm-dashboard' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center text-xs">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                onClick={() => setRange(r)}
                className={`px-3 py-1 rounded-xl font-bold border ${range === r ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700'}`}
              >
                {r === 'all' ? (isHindi ? 'सभी' : 'All') : r.toUpperCase()}
              </button>
            ))}
            <select value={commissionTypeFilter} onChange={(e) => setCommissionTypeFilter(e.target.value)} className="px-2.5 py-1 border rounded-xl bg-white">
              <option value="all">{c('filters.allTypes')}</option>
              <option value="retailer">{c('types.retailer')}</option>
              <option value="wholesaler">{c('types.wholesaler')}</option>
              <option value="category">{c('types.category')}</option>
              <option value="product">{c('types.product')}</option>
              <option value="city">{c('types.city')}</option>
              <option value="contract">{c('types.contract')}</option>
            </select>
            <select value={txTypeFilter} onChange={(e) => setTxTypeFilter(e.target.value)} className="px-2.5 py-1 border rounded-xl bg-white">
              <option value="all">B2C + B2B</option>
              <option value="b2c">B2C</option>
              <option value="b2b">B2B</option>
            </select>
            <select value={retailerFilter} onChange={(e) => { setRetailerFilter(e.target.value); setWholesalerFilter(''); }} className="px-2.5 py-1 border rounded-xl bg-white max-w-[160px]">
              <option value="">{c('filters.allRetailers')}</option>
              {lookups.retailers.map((s: { _id: string; name: string }) => <option key={s._id} value={s._id}>{s.name}</option>)}
            </select>
            <select value={wholesalerFilter} onChange={(e) => { setWholesalerFilter(e.target.value); setRetailerFilter(''); }} className="px-2.5 py-1 border rounded-xl bg-white max-w-[160px]">
              <option value="">{c('filters.allWholesalers')}</option>
              {lookups.wholesalers.map((w: { _id: string; companyName: string }) => <option key={w._id} value={w._id}>{w.companyName}</option>)}
            </select>
            <select value={cityFilter} onChange={(e) => setCityFilter(e.target.value)} className="px-2.5 py-1 border rounded-xl bg-white">
              <option value="">{c('filters.allCities')}</option>
              {lookups.cities.map((ct: string) => <option key={ct} value={ct}>{ct}</option>)}
            </select>
            <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
            <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
          </Card>

          {dashboardQ.isError && (
            <Card className="p-4 border-rose-200 bg-rose-50 text-xs flex justify-between items-center">
              <span className="text-rose-800 font-bold">{getApiError(dashboardQ.error)}</span>
              <Button size="sm" variant="outline" onClick={() => void dashboardQ.refetch()}>Retry</Button>
            </Card>
          )}

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-7 gap-3">
            {kpiCards.map((item, idx) => (
              <button
                key={idx}
                onClick={() => onNavigateTab?.(item.nav)}
                className="text-left p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-blue-400 hover:shadow-sm transition"
              >
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">{item.label}</p>
                <p className="text-lg font-black text-slate-900 mt-1">{item.value}</p>
              </button>
            ))}
          </div>

          <Card className="p-4 space-y-2.5">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.recentTransactions')}</h3>
            {(dashboardQ.data?.recentTransactions || []).length === 0 ? (
              <EmptyState title={c('empty.noTransactions')} description={c('empty.noTransactionsDesc')} />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-slate-500 border-b">
                      <th className="py-2 pr-3">Ref / Order</th>
                      <th className="pr-3">Seller</th>
                      <th className="pr-3">Rule</th>
                      <th className="pr-3">Eligible Base</th>
                      <th className="pr-3">Net Commission</th>
                      <th className="pr-3">Status</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {dashboardQ.data.recentTransactions.map((tx: {
                      _id: string; commissionRef: string; sourceOrderNumber: string; transactionType: string;
                      sellerName: string; ruleCode: string; ruleVersion: number; eligibleBasePaise: number; netCommissionPaise: number; status: string;
                    }) => (
                      <tr key={tx._id}>
                        <td className="py-2 pr-3 font-bold">{tx.commissionRef} <span className="text-slate-500">({tx.sourceOrderNumber})</span></td>
                        <td className="pr-3">{tx.sellerName} <Badge tone="slate">{tx.transactionType.toUpperCase()}</Badge></td>
                        <td className="pr-3 font-mono">{tx.ruleCode}@v{tx.ruleVersion}</td>
                        <td className="pr-3">{formatINR(tx.eligibleBasePaise)}</td>
                        <td className="pr-3 font-black text-blue-700">{formatINR(tx.netCommissionPaise)}</td>
                        <td className="pr-3"><Badge tone={statusTone(tx.status)}>{stLabel(tx.status)}</Badge></td>
                        <td><Button size="sm" variant="outline" onClick={() => setDetailTxId(tx._id)}><Eye className="w-3 h-3 mr-1" />Inspect</Button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 2-7. COMMISSION RULES (GENERAL & SCOPED BY RETAILER / WHOLESALER / CATEGORY / PRODUCT / CITY) */}
      {isRuleView && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap gap-2 items-center text-xs">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={c('filters.searchRule')} className="w-full pl-9 pr-3 py-1.5 border rounded-xl" />
            </div>
            <select value={txTypeFilter} onChange={(e) => setTxTypeFilter(e.target.value)} className="px-3 py-1.5 border rounded-xl bg-white">
              <option value="all">B2C + B2B</option>
              <option value="b2c">B2C</option>
              <option value="b2b">B2B</option>
            </select>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="px-3 py-1.5 border rounded-xl bg-white">
              <option value="all">{c('filters.allStatus')}</option>
              <option value="active">{stLabel('active')}</option>
              <option value="scheduled">{stLabel('scheduled')}</option>
              <option value="paused">{stLabel('paused')}</option>
              <option value="expired">{stLabel('expired')}</option>
            </select>
          </Card>

          <Card className="p-4 overflow-x-auto">
            {(rulesQ.data || []).length === 0 ? (
              <EmptyState title={c('empty.noRules')} description={c('empty.noRulesDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Rule ID / Code</th>
                    <th className="pr-3">Name</th>
                    <th className="pr-3">Type / Channel</th>
                    <th className="pr-3">Scope</th>
                    <th className="pr-3">Method &amp; Rate</th>
                    <th className="pr-3">Trigger / Priority</th>
                    <th className="pr-3">Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {rulesQ.data.map((r: {
                    _id: string; code: string; version: number; name: string; commissionType?: string; channel: string;
                    sellerName: string; productId?: { name?: string }; categoryId?: { name?: string }; city?: string;
                    feeMode: string; rateBps: number; fixedPaise: number; tiers?: { label: string }[];
                    eligibilityEvent?: string; priority?: number; isActive: boolean; status?: string;
                  }) => (
                    <tr key={r._id}>
                      <td className="py-2.5 pr-3 font-black text-blue-700">{r.code} <span className="text-slate-400">v{r.version}</span></td>
                      <td className="pr-3 font-semibold">{r.name}</td>
                      <td className="pr-3">{r.commissionType || 'general'} · <Badge tone="slate">{r.channel.toUpperCase()}</Badge></td>
                      <td className="pr-3">{r.productId?.name || r.categoryId?.name || r.city || r.sellerName}</td>
                      <td className="pr-3 font-bold">
                        {r.feeMode === 'fixed'
                          ? formatINR(r.fixedPaise)
                          : r.feeMode === 'tier'
                            ? `Tiered (${r.tiers?.length || 0} slabs)`
                            : `${(r.rateBps / 100).toFixed(2)}%`}
                      </td>
                      <td className="pr-3 text-[11px] text-slate-600">{r.eligibilityEvent || 'order_delivered'} • #{r.priority ?? 100}</td>
                      <td className="pr-3"><Badge tone={statusTone(r.status || (r.isActive ? 'active' : 'paused'))}>{stLabel(r.status || (r.isActive ? 'active' : 'paused'))}</Badge></td>
                      <td>
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" title="Versions" onClick={() => setVersionsCode(r.code)}><History className="w-3 h-3" /></Button>
                          <Button
                            size="sm"
                            variant="outline"
                            title="Duplicate"
                            onClick={async () => {
                              await api.post(`/admin/commission-management/rules/${r._id}/duplicate`, {});
                              invalidateAll();
                              onNotify(c('messages.duplicated'));
                            }}
                          >
                            <Copy className="w-3 h-3" />
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await api.post(`/admin/commission-management/rules/${r._id}/status`, { action: r.isActive ? 'pause' : 'activate' });
                              invalidateAll();
                              onNotify(c('messages.statusUpdated'));
                            }}
                          >
                            {r.isActive ? <PauseCircle className="w-3 h-3" /> : <PlayCircle className="w-3 h-3 text-emerald-700" />}
                          </Button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 8. CUSTOM CONTRACT COMMISSION */}
      {tab === 'comm-contracts' && (
        <Card className="p-4 overflow-x-auto">
          {(contractsQ.data || []).length === 0 ? (
            <EmptyState title={c('empty.noContracts')} description={c('empty.noContractsDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">Contract ID</th>
                  <th className="pr-3">Name &amp; Seller</th>
                  <th className="pr-3">Method &amp; Value</th>
                  <th className="pr-3">Period</th>
                  <th className="pr-3">Status</th>
                  <th className="pr-3">Approval</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {contractsQ.data.map((ct: {
                  _id: string; contractCode: string; contractName: string; sellerName: string; calculationMethod: string;
                  rateBps: number; fixedPaise: number; effectiveFrom: string; effectiveTo?: string; contractStatus: string;
                  approvalStatus: string; contractDocumentUrl?: string;
                }) => (
                  <tr key={ct._id}>
                    <td className="py-2.5 pr-3 font-black text-blue-700">{ct.contractCode}</td>
                    <td className="pr-3"><b>{ct.contractName}</b><br /><span className="text-slate-500">{ct.sellerName}</span></td>
                    <td className="pr-3 font-bold">{ct.calculationMethod === 'fixed' ? formatINR(ct.fixedPaise) : `${(ct.rateBps / 100).toFixed(2)}%`}</td>
                    <td className="pr-3 text-[11px]">{formatDateIST(ct.effectiveFrom)} {ct.effectiveTo ? `→ ${formatDateIST(ct.effectiveTo)}` : ''}</td>
                    <td className="pr-3"><Badge tone={statusTone(ct.contractStatus)}>{stLabel(ct.contractStatus)}</Badge></td>
                    <td className="pr-3"><Badge tone={statusTone(ct.approvalStatus)}>{stLabel(ct.approvalStatus)}</Badge></td>
                    <td>
                      <div className="flex gap-1">
                        {ct.approvalStatus === 'pending_approval' && (
                          <>
                            <Button
                              size="sm"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/contracts/${ct._id}/approve`, { decision: 'approve' });
                                  invalidateAll();
                                  onNotify(c('messages.approved'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/contracts/${ct._id}/approve`, { decision: 'reject', reason: 'Rejected by approver' });
                                  invalidateAll();
                                  onNotify(c('messages.rejected'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              Reject
                            </Button>
                          </>
                        )}
                        {ct.contractDocumentUrl && (
                          <a href={ct.contractDocumentUrl} target="_blank" rel="noreferrer" className="px-2 py-1 rounded-lg border text-blue-700 font-bold">Doc</a>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 9-13. COMMISSION TRANSACTIONS (ALL / PENDING / ELIGIBLE / EARNED / SETTLED + PER-DIMENSION VIEWS) */}
      {isTxView && (
        <div className="space-y-3">
          {!isRuleView && (
            <Card className="p-3.5 flex flex-wrap gap-2 items-center text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2" />
                <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder={c('filters.searchTx')} className="w-full pl-9 pr-3 py-1.5 border rounded-xl" />
              </div>
              <select value={txTypeFilter} onChange={(e) => { setTxTypeFilter(e.target.value); setPage(1); }} className="px-3 py-1.5 border rounded-xl bg-white">
                <option value="all">B2C + B2B</option>
                <option value="b2c">B2C</option>
                <option value="b2b">B2B</option>
              </select>
              {tab === 'comm-transactions' && (
                <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }} className="px-3 py-1.5 border rounded-xl bg-white">
                  <option value="all">{c('filters.allStatus')}</option>
                  {['not_eligible', 'pending', 'eligible', 'earned', 'partially_reversed', 'reversed', 'settled', 'on_hold', 'disputed'].map((st) => (
                    <option key={st} value={st}>{stLabel(st)}</option>
                  ))}
                </select>
              )}
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
            </Card>
          )}

          <Card className="p-4 overflow-x-auto space-y-3">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.transactionsLedger')}</h3>
            {(txQ.data?.items || []).length === 0 ? (
              <EmptyState title={c('empty.noTransactions')} description={c('empty.noTransactionsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Comm. ID / Order ID</th>
                    <th className="pr-3">Type</th>
                    <th className="pr-3">Seller &amp; City</th>
                    <th className="pr-3">Rule &amp; Ver.</th>
                    <th className="pr-3">Eligible Base</th>
                    <th className="pr-3">Calc. Comm.</th>
                    <th className="pr-3">Reversed</th>
                    <th className="pr-3">Net Comm.</th>
                    <th className="pr-3">Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {txQ.data.items.map((tx: {
                    _id: string; commissionRef: string; sourceOrderNumber: string; transactionType: string;
                    sellerName: string; city?: string; ruleCode: string; ruleVersion: number; eligibleBasePaise: number;
                    calculatedCommissionPaise: number; reversedAmountPaise: number; netCommissionPaise: number; status: string;
                    appliedTierLabel?: string;
                  }) => (
                    <tr key={tx._id}>
                      <td className="py-2 pr-3 font-bold">{tx.commissionRef}<br /><span className="text-[11px] text-slate-500">{tx.sourceOrderNumber}</span></td>
                      <td className="pr-3"><Badge tone="blue">{tx.transactionType.toUpperCase()}</Badge></td>
                      <td className="pr-3">{tx.sellerName}<br /><span className="text-[11px] text-slate-500">{tx.city || '—'}</span></td>
                      <td className="pr-3 font-mono">{tx.ruleCode}@v{tx.ruleVersion} {tx.appliedTierLabel ? `(${tx.appliedTierLabel})` : ''}</td>
                      <td className="pr-3">{formatINR(tx.eligibleBasePaise)}</td>
                      <td className="pr-3">{formatINR(tx.calculatedCommissionPaise)}</td>
                      <td className="pr-3 text-rose-700">{formatINR(tx.reversedAmountPaise)}</td>
                      <td className="pr-3 font-black text-blue-700">{formatINR(tx.netCommissionPaise)}</td>
                      <td className="pr-3"><Badge tone={statusTone(tx.status)}>{stLabel(tx.status)}</Badge></td>
                      <td>
                        <div className="flex gap-1">
                          <Button size="sm" variant="outline" onClick={() => setDetailTxId(tx._id)}><Eye className="w-3 h-3" /></Button>
                          {(tx.status === 'pending' || tx.status === 'eligible') && (
                            <Button
                              size="sm"
                              variant="outline"
                              title="Evaluate Eligibility"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/transactions/${tx._id}/evaluate-eligibility`, { eventType: 'order_delivered' });
                                  invalidateAll();
                                  onNotify(c('messages.eligibilityChecked'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                            </Button>
                          )}
                          {tx.status !== 'on_hold' && tx.status !== 'settled' && tx.status !== 'reversed' && (
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Place Hold"
                              onClick={() => {
                                setHoldForm({ commissionTransactionId: tx._id, reason: '', evidenceUrl: '' });
                                setShowModal('hold');
                              }}
                            >
                              <Lock className="w-3 h-3 text-amber-600" />
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {(txQ.data?.total || 0) > 20 && (
              <div className="flex items-center justify-between pt-2 text-xs">
                <span>Total: {txQ.data.total}</span>
                <div className="flex gap-2">
                  <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((x) => Math.max(1, x - 1))}>Prev</Button>
                  <span className="py-1 font-bold">Page {page}</span>
                  <Button size="sm" variant="outline" disabled={page * 20 >= txQ.data.total} onClick={() => setPage((x) => x + 1)}>Next</Button>
                </div>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 14. COMMISSION REVERSALS */}
      {tab === 'comm-reversals' && (
        <Card className="p-4 overflow-x-auto">
          {(reversalsQ.data || []).length === 0 ? (
            <EmptyState title={c('empty.noReversals')} description={c('empty.noReversalsDesc')} />
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-slate-500 border-b">
                  <th className="py-2 pr-3">Reversal ID</th>
                  <th className="pr-3">Order Number</th>
                  <th className="pr-3">Seller &amp; Channel</th>
                  <th className="pr-3">Trigger Event</th>
                  <th className="pr-3">Reversed Amount</th>
                  <th className="pr-3">Reason</th>
                  <th>Date</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {reversalsQ.data.map((rv: {
                  _id: string; reversalRef: string; orderNumber: string; sellerName: string; transactionType: string;
                  triggerEvent: string; reversalAmountPaise: number; reason: string; createdAt: string;
                }) => (
                  <tr key={rv._id}>
                    <td className="py-2.5 pr-3 font-black text-rose-700">{rv.reversalRef}</td>
                    <td className="pr-3 font-bold">{rv.orderNumber}</td>
                    <td className="pr-3">{rv.sellerName} <Badge tone="slate">{rv.transactionType.toUpperCase()}</Badge></td>
                    <td className="pr-3">{rv.triggerEvent}</td>
                    <td className="pr-3 font-black text-rose-700">-{formatINR(rv.reversalAmountPaise)}</td>
                    <td className="pr-3">{rv.reason}</td>
                    <td>{formatDateIST(rv.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      )}

      {/* 15. COMMISSION ADJUSTMENTS & HOLDS */}
      {tab === 'comm-adjustments' && (
        <div className="space-y-4">
          <Card className="p-4 overflow-x-auto space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.adjustmentsLedger')}</h3>
            {(adjustmentsQ.data?.adjustments || []).length === 0 ? (
              <EmptyState title={c('empty.noAdjustments')} description={c('empty.noAdjustmentsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Ref</th>
                    <th className="pr-3">Seller</th>
                    <th className="pr-3">Type</th>
                    <th className="pr-3">Amount</th>
                    <th className="pr-3">Reason</th>
                    <th className="pr-3">Approval</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {adjustmentsQ.data.adjustments.map((a: {
                    _id: string; adjustmentRef: string; sellerName: string; adjustmentType: string;
                    amountPaise: number; reason: string; approvalStatus: string;
                  }) => (
                    <tr key={a._id}>
                      <td className="py-2.5 pr-3 font-black text-blue-700">{a.adjustmentRef}</td>
                      <td className="pr-3">{a.sellerName}</td>
                      <td className="pr-3 uppercase font-bold">{a.adjustmentType}</td>
                      <td className="pr-3 font-bold">{formatINR(a.amountPaise)}</td>
                      <td className="pr-3">{a.reason}</td>
                      <td className="pr-3"><Badge tone={statusTone(a.approvalStatus)}>{stLabel(a.approvalStatus)}</Badge></td>
                      <td>
                        {a.approvalStatus === 'pending_approval' && (
                          <div className="flex gap-1">
                            <Button
                              size="sm"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/adjustments/${a._id}/approve`, { decision: 'approve' });
                                  invalidateAll();
                                  onNotify(c('messages.approved'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              Approve
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/adjustments/${a._id}/approve`, { decision: 'reject' });
                                  invalidateAll();
                                  onNotify(c('messages.rejected'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              Reject
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>

          <Card className="p-4 overflow-x-auto space-y-2">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.activeHolds')}</h3>
            {(adjustmentsQ.data?.holds || []).length === 0 ? (
              <EmptyState title={c('empty.noHolds')} description={c('empty.noHoldsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Hold Ref</th>
                    <th className="pr-3">Commission TX</th>
                    <th className="pr-3">Reason</th>
                    <th className="pr-3">Status</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {adjustmentsQ.data.holds.map((h: {
                    _id: string; holdRef: string; reason: string; status: string;
                    commissionTransactionId?: { commissionRef?: string; sourceOrderNumber?: string };
                  }) => (
                    <tr key={h._id}>
                      <td className="py-2 pr-3 font-bold">{h.holdRef}</td>
                      <td className="pr-3">{h.commissionTransactionId?.commissionRef} ({h.commissionTransactionId?.sourceOrderNumber})</td>
                      <td className="pr-3">{h.reason}</td>
                      <td className="pr-3"><Badge tone={statusTone(h.status === 'active' ? 'on_hold' : 'earned')}>{h.status}</Badge></td>
                      <td>
                        {h.status === 'active' && (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={async () => {
                              await api.post(`/admin/commission-management/holds/${h._id}/release`, { releaseNote: 'Released by Admin' });
                              invalidateAll();
                              onNotify(c('messages.holdReleased'));
                            }}
                          >
                            Release Hold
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
      )}

      {/* 16. SETTLEMENT REPORTS */}
      {tab === 'comm-settlement-reports' && (
        <div className="space-y-4">
          <Card className="p-3.5 flex flex-wrap justify-between items-center gap-2 text-xs">
            <div className="flex flex-wrap gap-2 items-center">
              {(['daily', 'weekly', 'monthly', 'custom'] as const).map((pt) => (
                <button
                  key={pt}
                  onClick={() => setPeriodType(pt)}
                  className={`px-3 py-1 rounded-xl font-bold border capitalize ${periodType === pt ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-700'}`}
                >
                  {pt}
                </button>
              ))}
              <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
              <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="px-2 py-1 border rounded-xl" />
            </div>
            <Button
              size="sm"
              onClick={async () => {
                try {
                  await api.post('/admin/commission-management/settlements/generate', {});
                  invalidateAll();
                  onNotify(c('messages.settlementGenerated'));
                } catch (e) { onNotify(getApiError(e)); }
              }}
            >
              {c('actions.generateSettlement')} ({settlementReportsQ.data?.earnedReadyCount ?? 0} Earned Ready)
            </Button>
          </Card>

          <Card className="p-4 overflow-x-auto">
            {(settlementReportsQ.data?.settlements || []).length === 0 ? (
              <EmptyState title={c('empty.noSettlements')} description={c('empty.noSettlementsDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Settlement ID</th>
                    <th className="pr-3">Seller &amp; Channel</th>
                    <th className="pr-3">Gross Eligible Comm.</th>
                    <th className="pr-3">Reversals</th>
                    <th className="pr-3">Net Settlement</th>
                    <th className="pr-3">Status</th>
                    <th className="pr-3">UTR Ref</th>
                    <th>Reconcile</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {settlementReportsQ.data.settlements.map((s: {
                    _id: string; settlementRef: string; sellerName: string; transactionType: string;
                    grossEligibleCommissionPaise: number; reversalsPaise: number; netPayablePaise: number;
                    status: string; utrNumber?: string;
                  }) => (
                    <tr key={s._id}>
                      <td className="py-2.5 pr-3 font-black text-blue-700">{s.settlementRef}</td>
                      <td className="pr-3">{s.sellerName} <Badge tone="slate">{s.transactionType.toUpperCase()}</Badge></td>
                      <td className="pr-3">{formatINR(s.grossEligibleCommissionPaise)}</td>
                      <td className="pr-3 text-rose-700">{formatINR(s.reversalsPaise)}</td>
                      <td className="pr-3 font-black">{formatINR(s.netPayablePaise)}</td>
                      <td className="pr-3"><Badge tone={statusTone(s.status)}>{stLabel(s.status)}</Badge></td>
                      <td className="pr-3 font-mono">{s.utrNumber || '—'}</td>
                      <td>
                        {s.status !== 'settled' && s.status !== 'reconciled' && (
                          <div className="flex items-center gap-1">
                            <input
                              value={utrInputs[s._id] || ''}
                              onChange={(e) => setUtrInputs({ ...utrInputs, [s._id]: e.target.value })}
                              placeholder="Verified UTR..."
                              className="px-2 py-1 border rounded-lg w-28"
                            />
                            <Button
                              size="sm"
                              onClick={async () => {
                                try {
                                  await api.post(`/admin/commission-management/settlements/${s._id}/transition`, {
                                    action: 'settle',
                                    utrNumber: utrInputs[s._id],
                                  });
                                  invalidateAll();
                                  onNotify(c('messages.settlementSettled'));
                                } catch (e) { onNotify(getApiError(e)); }
                              }}
                            >
                              Settle
                            </Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 17. IMMUTABLE COMMISSION HISTORY */}
      {tab === 'comm-history' && (
        <div className="space-y-4">
          <Card className="p-3.5">
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={c('filters.searchHistory')} className="w-full max-w-md px-3 py-1.5 text-xs border rounded-xl" />
          </Card>
          <Card className="p-4 overflow-x-auto">
            {(historyQ.data?.auditLogs || []).length === 0 ? (
              <EmptyState title={c('empty.noHistory')} description={c('empty.noHistoryDesc')} />
            ) : (
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-slate-500 border-b">
                    <th className="py-2 pr-3">Timestamp</th>
                    <th className="pr-3">Entity &amp; Code</th>
                    <th className="pr-3">Action</th>
                    <th className="pr-3">Actor</th>
                    <th>Reason / Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {historyQ.data.auditLogs.map((l: { _id: string; timestamp: string; entityType: string; entityCode?: string; action: string; actorName?: string; reason?: string }) => (
                    <tr key={l._id}>
                      <td className="py-2 pr-3 text-slate-500">{formatDateIST(l.timestamp)}</td>
                      <td className="pr-3 font-bold">{l.entityType} {l.entityCode ? `(${l.entityCode})` : ''}</td>
                      <td className="pr-3"><Badge tone="blue">{l.action}</Badge></td>
                      <td className="pr-3">{l.actorName || 'System'}</td>
                      <td>{l.reason || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </div>
      )}

      {/* 18. COMMISSION SETTINGS */}
      {tab === 'comm-settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.priorityOrder')}</h3>
            <p className="text-slate-500">{c('sections.priorityDesc')}</p>
            {(effSettings.priorityOrder || ['contract', 'product', 'retailer', 'wholesaler', 'category', 'city']).map((item: string, idx: number, arr: string[]) => (
              <div key={item} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border">
                <span className="font-bold">#{idx + 1} · {c(`types.${item}`)}</span>
                <div className="flex gap-1">
                  <Button size="sm" variant="outline" disabled={idx === 0} onClick={() => movePriority(idx, -1)}><ArrowUp className="w-3 h-3" /></Button>
                  <Button size="sm" variant="outline" disabled={idx === arr.length - 1} onClick={() => movePriority(idx, 1)}><ArrowDown className="w-3 h-3" /></Button>
                </div>
              </div>
            ))}
          </Card>

          <Card className="p-5 space-y-3 text-xs">
            <h3 className="text-sm font-extrabold text-slate-900">{c('sections.recognitionPolicies')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="font-bold block mb-1">{c('settingsLabels.b2cTrigger')}</label>
                <select value={String(effSettings.defaultB2CEligibilityEvent || 'order_delivered')} onChange={(e) => setSettingsDraft({ ...effSettings, defaultB2CEligibilityEvent: e.target.value })} className="w-full px-2.5 py-2 border rounded-xl bg-white">
                  {['order_accepted', 'order_dispatched', 'order_delivered', 'payment_captured', 'payment_settled', 'return_window_completed'].map((ev) => <option key={ev} value={ev}>{ev}</option>)}
                </select>
              </div>
              <div>
                <label className="font-bold block mb-1">{c('settingsLabels.b2bTrigger')}</label>
                <select value={String(effSettings.defaultB2BEligibilityEvent || 'order_delivered')} onChange={(e) => setSettingsDraft({ ...effSettings, defaultB2BEligibilityEvent: e.target.value })} className="w-full px-2.5 py-2 border rounded-xl bg-white">
                  {['order_accepted', 'order_dispatched', 'order_delivered', 'payment_captured', 'payment_settled', 'return_window_completed'].map((ev) => <option key={ev} value={ev}>{ev}</option>)}
                </select>
              </div>
            </div>
            {[
              { key: 'requirePaymentVerificationForRecognition', label: c('settingsLabels.requirePaymentVerification') },
              { key: 'includeGstInCommissionBase', label: c('settingsLabels.includeGst') },
              { key: 'includeDeliveryInCommissionBase', label: c('settingsLabels.includeDelivery') },
              { key: 'requireMakerCheckerForContracts', label: c('settingsLabels.makerCheckerContracts') },
              { key: 'requireMakerCheckerForAdjustments', label: c('settingsLabels.makerCheckerAdjustments') },
              { key: 'allowCombinedRules', label: c('settingsLabels.allowCombinedRules') },
            ].map((tog) => (
              <label key={tog.key} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border">
                <span className="font-bold">{tog.label}</span>
                <input type="checkbox" checked={Boolean(effSettings[tog.key])} onChange={(e) => setSettingsDraft({ ...effSettings, [tog.key]: e.target.checked })} />
              </label>
            ))}
            <Button
              onClick={async () => {
                try {
                  await api.put('/admin/commission-management/settings', effSettings);
                  setSettingsDraft(null);
                  invalidateAll();
                  onNotify(c('messages.settingsSaved'));
                } catch (e) { onNotify(getApiError(e)); }
              }}
            >
              {c('actions.saveSettings')}
            </Button>
          </Card>
        </div>
      )}

      {/* =================================================================== */}
      {/* MODALS: RULE CREATOR, CONTRACT CREATOR, PREVIEW, DETAIL, VERSIONS, REVERSAL, ADJUSTMENT, HOLD */}
      {/* =================================================================== */}
      {showModal === 'rule' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <h3 className="text-base font-extrabold">{c('actions.createRule')}</h3>
            <div className="grid grid-cols-3 gap-2">
              <input value={ruleForm.code} onChange={(e) => setRuleForm({ ...ruleForm, code: e.target.value.toUpperCase() })} placeholder="Rule Code" className="px-2.5 py-2 border rounded-xl font-bold uppercase" />
              <input value={ruleForm.name} onChange={(e) => setRuleForm({ ...ruleForm, name: e.target.value })} placeholder="Rule Name" className="px-2.5 py-2 border rounded-xl col-span-2" />
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={ruleForm.commissionType} onChange={(e) => setRuleForm({ ...ruleForm, commissionType: e.target.value as typeof ruleForm.commissionType })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="retailer">{c('types.retailer')}</option>
                <option value="wholesaler">{c('types.wholesaler')}</option>
                <option value="category">{c('types.category')}</option>
                <option value="product">{c('types.product')}</option>
                <option value="city">{c('types.city')}</option>
              </select>
              <select value={ruleForm.channel} onChange={(e) => setRuleForm({ ...ruleForm, channel: e.target.value as typeof ruleForm.channel })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="b2c">B2C</option>
                <option value="b2b">B2B</option>
                <option value="both">Both</option>
              </select>
              <select value={ruleForm.feeMode} onChange={(e) => setRuleForm({ ...ruleForm, feeMode: e.target.value as typeof ruleForm.feeMode })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">Percentage (%)</option>
                <option value="fixed">Fixed Amount (₹)</option>
                <option value="tier">Tier-Based Slabs</option>
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={ruleForm.sellerId} onChange={(e) => setRuleForm({ ...ruleForm, sellerId: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="">All Sellers</option>
                {(ruleForm.channel === 'b2b' ? lookups.wholesalers : lookups.retailers).map((s: { _id: string; name?: string; companyName?: string }) => (
                  <option key={s._id} value={s._id}>{s.companyName || s.name}</option>
                ))}
              </select>
              <select value={ruleForm.categoryId} onChange={(e) => setRuleForm({ ...ruleForm, categoryId: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="">All Categories</option>
                {lookups.categories.map((cat: { _id: string; name: string }) => <option key={cat._id} value={cat._id}>{cat.name}</option>)}
              </select>
              <select value={ruleForm.city} onChange={(e) => setRuleForm({ ...ruleForm, city: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="">All Cities</option>
                {lookups.cities.map((ct: string) => <option key={ct} value={ct}>{ct}</option>)}
              </select>
            </div>
            {ruleForm.feeMode === 'percentage' && (
              <div className="grid grid-cols-3 gap-2">
                <input type="number" step="0.1" value={ruleForm.ratePct} onChange={(e) => setRuleForm({ ...ruleForm, ratePct: e.target.value })} placeholder="Rate % (e.g. 3.5)" className="px-2.5 py-2 border rounded-xl" />
                <input type="number" value={ruleForm.priority} onChange={(e) => setRuleForm({ ...ruleForm, priority: e.target.value })} placeholder="Priority (e.g. 50)" className="px-2.5 py-2 border rounded-xl" />
                <select value={ruleForm.eligibilityEvent} onChange={(e) => setRuleForm({ ...ruleForm, eligibilityEvent: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                  {['order_accepted', 'order_dispatched', 'order_delivered', 'payment_captured', 'payment_settled', 'return_window_completed'].map((ev) => <option key={ev} value={ev}>{ev}</option>)}
                </select>
              </div>
            )}
            {ruleForm.feeMode === 'fixed' && (
              <div className="grid grid-cols-3 gap-2">
                <input type="number" value={ruleForm.fixedRupees} onChange={(e) => setRuleForm({ ...ruleForm, fixedRupees: e.target.value })} placeholder="Fixed ₹" className="px-2.5 py-2 border rounded-xl" />
                <select value={ruleForm.fixedApplyScope} onChange={(e) => setRuleForm({ ...ruleForm, fixedApplyScope: e.target.value as typeof ruleForm.fixedApplyScope })} className="px-2 py-2 border rounded-xl bg-white">
                  <option value="per_transaction">Per Transaction</option>
                  <option value="per_line_item">Per Line Item</option>
                  <option value="per_unit">Per Unit</option>
                </select>
                <input type="number" value={ruleForm.priority} onChange={(e) => setRuleForm({ ...ruleForm, priority: e.target.value })} placeholder="Priority" className="px-2.5 py-2 border rounded-xl" />
              </div>
            )}
            {ruleForm.feeMode === 'tier' && (
              <div className="p-3 rounded-xl bg-slate-50 border space-y-2">
                <div className="flex justify-between items-center">
                  <span className="font-bold">Non-Overlapping Commission Tiers</span>
                  <Button size="sm" variant="outline" onClick={() => setRuleForm({ ...ruleForm, tiers: [...ruleForm.tiers, { label: `Tier ${ruleForm.tiers.length + 1}`, minThreshold: '10000', maxThreshold: '', ratePct: '1.5', fixedRupees: '0' }] })}>+ Add Tier</Button>
                </div>
                {ruleForm.tiers.map((tr, i) => (
                  <div key={i} className="grid grid-cols-4 gap-2">
                    <input value={tr.label} onChange={(e) => { const n = [...ruleForm.tiers]; n[i].label = e.target.value; setRuleForm({ ...ruleForm, tiers: n }); }} placeholder="Label" className="px-2 py-1 border rounded-lg bg-white" />
                    <input type="number" value={tr.minThreshold} onChange={(e) => { const n = [...ruleForm.tiers]; n[i].minThreshold = e.target.value; setRuleForm({ ...ruleForm, tiers: n }); }} placeholder="Min" className="px-2 py-1 border rounded-lg bg-white" />
                    <input type="number" value={tr.maxThreshold} onChange={(e) => { const n = [...ruleForm.tiers]; n[i].maxThreshold = e.target.value; setRuleForm({ ...ruleForm, tiers: n }); }} placeholder="Max (empty=∞)" className="px-2 py-1 border rounded-lg bg-white" />
                    <input type="number" step="0.1" value={tr.ratePct} onChange={(e) => { const n = [...ruleForm.tiers]; n[i].ratePct = e.target.value; setRuleForm({ ...ruleForm, tiers: n }); }} placeholder="Rate %" className="px-2 py-1 border rounded-lg bg-white" />
                  </div>
                ))}
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/commission-management/rules', {
                      code: ruleForm.code,
                      name: ruleForm.name,
                      description: ruleForm.description || undefined,
                      commissionType: ruleForm.commissionType,
                      channel: ruleForm.channel,
                      sellerType: ruleForm.channel === 'b2b' ? 'wholesaler' : ruleForm.channel === 'b2c' ? 'shop' : 'all',
                      sellerId: ruleForm.sellerId || undefined,
                      productId: ruleForm.productId || undefined,
                      categoryId: ruleForm.categoryId || undefined,
                      city: ruleForm.city || undefined,
                      feeMode: ruleForm.feeMode,
                      rateBps: Math.round(Number(ruleForm.ratePct || 0) * 100),
                      fixedPaise: Math.round(Number(ruleForm.fixedRupees || 0) * 100),
                      fixedApplyScope: ruleForm.fixedApplyScope,
                      tierMetric: ruleForm.tierMetric,
                      tiers: ruleForm.feeMode === 'tier' ? ruleForm.tiers.map((t) => ({
                        label: t.label,
                        minThreshold: Number(t.minThreshold || 0) * (ruleForm.tierMetric === 'transaction_amount' || ruleForm.tierMetric === 'monthly_sales_volume' ? 100 : 1),
                        maxThreshold: t.maxThreshold ? Number(t.maxThreshold) * (ruleForm.tierMetric === 'transaction_amount' || ruleForm.tierMetric === 'monthly_sales_volume' ? 100 : 1) : undefined,
                        calculationMethod: 'percentage',
                        rateBps: Math.round(Number(t.ratePct || 0) * 100),
                        fixedPaise: 0,
                      })) : [],
                      eligibilityEvent: ruleForm.eligibilityEvent,
                      priority: Number(ruleForm.priority) || 50,
                      effectiveFrom: new Date(ruleForm.effectiveFrom).toISOString(),
                      effectiveTo: ruleForm.effectiveTo ? new Date(ruleForm.effectiveTo).toISOString() : undefined,
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(c('messages.created'));
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Save Rule
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'contract' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{c('actions.createContract')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <input value={contractForm.contractCode} onChange={(e) => setContractForm({ ...contractForm, contractCode: e.target.value.toUpperCase() })} placeholder="Contract ID" className="px-3 py-2 border rounded-xl font-bold uppercase" />
              <input value={contractForm.contractName} onChange={(e) => setContractForm({ ...contractForm, contractName: e.target.value })} placeholder="Contract Name" className="px-3 py-2 border rounded-xl" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <select value={contractForm.sellerType} onChange={(e) => setContractForm({ ...contractForm, sellerType: e.target.value as 'shop' | 'wholesaler', sellerId: '' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="shop">Retailer (Shop)</option>
                <option value="wholesaler">Wholesaler</option>
              </select>
              <select value={contractForm.sellerId} onChange={(e) => setContractForm({ ...contractForm, sellerId: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="">Select Seller</option>
                {(contractForm.sellerType === 'wholesaler' ? lookups.wholesalers : lookups.retailers).map((s: { _id: string; name?: string; companyName?: string }) => (
                  <option key={s._id} value={s._id}>{s.companyName || s.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <select value={contractForm.calculationMethod} onChange={(e) => setContractForm({ ...contractForm, calculationMethod: e.target.value as 'percentage' | 'fixed' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="percentage">Percentage %</option>
                <option value="fixed">Fixed ₹</option>
              </select>
              <input type="number" step="0.1" value={contractForm.calculationMethod === 'fixed' ? contractForm.fixedRupees : contractForm.ratePct} onChange={(e) => setContractForm(contractForm.calculationMethod === 'fixed' ? { ...contractForm, fixedRupees: e.target.value } : { ...contractForm, ratePct: e.target.value })} placeholder="Value" className="px-2 py-2 border rounded-xl" />
              <select value={contractForm.transactionType} onChange={(e) => setContractForm({ ...contractForm, transactionType: e.target.value as 'b2c' | 'b2b' | 'both' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="b2c">B2C</option>
                <option value="b2b">B2B</option>
                <option value="both">Both</option>
              </select>
            </div>
            <div className="flex gap-2">
              <input value={contractForm.contractDocumentUrl} onChange={(e) => setContractForm({ ...contractForm, contractDocumentUrl: e.target.value })} placeholder="Signed Contract Document URL" className="flex-1 px-3 py-2 border rounded-xl" />
              <label className="px-3 py-2 rounded-xl bg-slate-100 cursor-pointer font-bold inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" /> Upload
                <input type="file" className="hidden" onChange={(e) => e.target.files?.[0] && void handleUploadDoc(e.target.files[0], (url) => setContractForm({ ...contractForm, contractDocumentUrl: url }))} />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/commission-management/contracts', {
                      ...contractForm,
                      rateBps: Math.round(Number(contractForm.ratePct || 0) * 100),
                      fixedPaise: Math.round(Number(contractForm.fixedRupees || 0) * 100),
                      cities: contractForm.citiesCsv.split(',').map((s) => s.trim()).filter(Boolean),
                      priority: Number(contractForm.priority) || 10,
                      effectiveFrom: new Date(contractForm.effectiveFrom).toISOString(),
                      effectiveTo: contractForm.effectiveTo ? new Date(contractForm.effectiveTo).toISOString() : undefined,
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(c('messages.created'));
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Submit Contract
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'preview' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{c('actions.preview')}</h3>
            <div className="grid grid-cols-2 gap-2">
              <select value={previewForm.channel} onChange={(e) => setPreviewForm({ ...previewForm, channel: e.target.value as 'b2c' | 'b2b', sellerId: '' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="b2c">B2C Order</option>
                <option value="b2b">B2B Order</option>
              </select>
              <select value={previewForm.sellerId} onChange={(e) => setPreviewForm({ ...previewForm, sellerId: e.target.value })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="">Select Seller</option>
                {(previewForm.channel === 'b2b' ? lookups.wholesalers : lookups.retailers).map((s: { _id: string; name?: string; companyName?: string }) => (
                  <option key={s._id} value={s._id}>{s.companyName || s.name}</option>
                ))}
              </select>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input type="number" value={previewForm.grossRupees} onChange={(e) => setPreviewForm({ ...previewForm, grossRupees: e.target.value })} placeholder="Gross ₹" className="px-2 py-2 border rounded-xl" />
              <input type="number" value={previewForm.taxRupees} onChange={(e) => setPreviewForm({ ...previewForm, taxRupees: e.target.value })} placeholder="GST ₹" className="px-2 py-2 border rounded-xl" />
              <input value={previewForm.city} onChange={(e) => setPreviewForm({ ...previewForm, city: e.target.value })} placeholder="City" className="px-2 py-2 border rounded-xl" />
            </div>
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Close</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    const r = await api.post('/admin/commission-management/preview', {
                      channel: previewForm.channel,
                      sellerId: previewForm.sellerId,
                      city: previewForm.city,
                      grossOrderPaise: Math.round(Number(previewForm.grossRupees || 0) * 100),
                      discountPaise: Math.round(Number(previewForm.discountRupees || 0) * 100),
                      taxPaise: Math.round(Number(previewForm.taxRupees || 0) * 100),
                      deliveryChargesPaise: Math.round(Number(previewForm.deliveryRupees || 0) * 100),
                    });
                    setPreviewResult(r.data.data);
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Calculate Preview
              </Button>
            </div>
            {previewResult && (
              <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 space-y-1">
                <p><b>Winning Rule:</b> {String(previewResult.ruleCode)} v{String(previewResult.ruleVersion)} ({String(previewResult.commissionType)})</p>
                <p><b>Formula:</b> {String(previewResult.formulaSnapshot)}</p>
                <p><b>Calculated Commission:</b> {formatINR(Number(previewResult.platformFeePaise || 0))} • <b>Trigger:</b> {String(previewResult.eligibilityTrigger)}</p>
              </div>
            )}
          </Card>
        </div>
      )}

      {showModal === 'reversal' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{c('actions.createReversal')}</h3>
            <input value={revForm.orderNumber} onChange={(e) => setRevForm({ ...revForm, orderNumber: e.target.value })} placeholder="Order Number" className="w-full px-3 py-2 border rounded-xl" />
            <input type="number" value={revForm.affectedRupees} onChange={(e) => setRevForm({ ...revForm, affectedRupees: e.target.value })} placeholder="Affected Order ₹ (leave blank for full)" className="w-full px-3 py-2 border rounded-xl" />
            <textarea value={revForm.reason} onChange={(e) => setRevForm({ ...revForm, reason: e.target.value })} placeholder="Reversal Reason (Required)" rows={2} className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/commission-management/reversals', {
                      orderNumber: revForm.orderNumber,
                      triggerEvent: revForm.triggerEvent,
                      affectedOrderAmountPaise: revForm.affectedRupees ? Math.round(Number(revForm.affectedRupees) * 100) : undefined,
                      reason: revForm.reason,
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(c('messages.reversed'));
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Record Reversal
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'adjustment' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">{c('actions.createAdjustment')}</h3>
            <select value={adjForm.sellerType} onChange={(e) => setAdjForm({ ...adjForm, sellerType: e.target.value as 'shop' | 'wholesaler', sellerId: '' })} className="w-full px-3 py-2 border rounded-xl bg-white">
              <option value="shop">Retailer (Shop)</option>
              <option value="wholesaler">Wholesaler</option>
            </select>
            <select value={adjForm.sellerId} onChange={(e) => setAdjForm({ ...adjForm, sellerId: e.target.value })} className="w-full px-3 py-2 border rounded-xl bg-white">
              <option value="">Select Seller</option>
              {(adjForm.sellerType === 'wholesaler' ? lookups.wholesalers : lookups.retailers).map((s: { _id: string; name?: string; companyName?: string }) => (
                <option key={s._id} value={s._id}>{s.companyName || s.name}</option>
              ))}
            </select>
            <div className="grid grid-cols-2 gap-2">
              <select value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value as 'credit' | 'debit' | 'correction' })} className="px-2 py-2 border rounded-xl bg-white">
                <option value="credit">Credit (+)</option>
                <option value="debit">Debit (-)</option>
                <option value="correction">Correction</option>
              </select>
              <input type="number" value={adjForm.amountRupees} onChange={(e) => setAdjForm({ ...adjForm, amountRupees: e.target.value })} placeholder="Amount ₹" className="px-2 py-2 border rounded-xl" />
            </div>
            <textarea value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder="Audit Reason (Required)" rows={2} className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/commission-management/adjustments', {
                      ...adjForm,
                      amountPaise: Math.round(Number(adjForm.amountRupees || 0) * 100),
                      commissionTransactionId: adjForm.commissionTransactionId || undefined,
                      transactionType: adjForm.sellerType === 'wholesaler' ? 'b2b' : 'b2c',
                    });
                    setShowModal(null);
                    invalidateAll();
                    onNotify(c('messages.created'));
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Submit Adjustment
              </Button>
            </div>
          </Card>
        </div>
      )}

      {showModal === 'hold' && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-md p-5 space-y-3 text-xs">
            <h3 className="text-base font-extrabold">Place Commission Hold</h3>
            <textarea value={holdForm.reason} onChange={(e) => setHoldForm({ ...holdForm, reason: e.target.value })} placeholder="Hold reason (Required)" rows={3} className="w-full px-3 py-2 border rounded-xl" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setShowModal(null)}>Cancel</Button>
              <Button
                size="sm"
                onClick={async () => {
                  try {
                    await api.post('/admin/commission-management/holds', holdForm);
                    setShowModal(null);
                    invalidateAll();
                    onNotify(c('messages.holdPlaced'));
                  } catch (e) { onNotify(getApiError(e)); }
                }}
              >
                Place Hold
              </Button>
            </div>
          </Card>
        </div>
      )}

      {detailTxId && detailTxQ.data?.transaction && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-extrabold">{detailTxQ.data.transaction.commissionRef} — {detailTxQ.data.transaction.sourceOrderNumber}</h3>
              <Button size="sm" variant="ghost" onClick={() => setDetailTxId(null)}>Close</Button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-slate-500">Formula</p><p className="font-bold">{detailTxQ.data.transaction.formulaSnapshot}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-slate-500">Base</p><p className="font-bold">{formatINR(detailTxQ.data.transaction.eligibleBasePaise)}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-slate-500">Net</p><p className="font-black text-blue-700">{formatINR(detailTxQ.data.transaction.netCommissionPaise)}</p></div>
              <div className="p-2.5 rounded-xl bg-slate-50"><p className="text-slate-500">Status</p><Badge tone={statusTone(detailTxQ.data.transaction.status)}>{stLabel(detailTxQ.data.transaction.status)}</Badge></div>
            </div>
            <div>
              <p className="font-bold mb-1">Immutable Status Timeline</p>
              <div className="space-y-1">
                {(detailTxQ.data.transaction.history || []).map((h: { status: string; event: string; note?: string; timestamp: string }, idx: number) => (
                  <div key={idx} className="p-2 rounded-lg bg-slate-50 border flex justify-between">
                    <span><b>{h.status}</b> ({h.event}): {h.note}</span>
                    <span className="text-slate-500">{formatDateIST(h.timestamp)}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      )}

      {versionsCode && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <Card className="w-full max-w-xl p-5 space-y-3 max-h-[85vh] overflow-y-auto text-xs">
            <div className="flex justify-between items-center">
              <h3 className="text-base font-extrabold">Rule Version History — {versionsCode}</h3>
              <Button size="sm" variant="ghost" onClick={() => setVersionsCode(null)}>Close</Button>
            </div>
            {(versionsQ.data?.versions || []).map((v: { _id: string; version: number; changedByName?: string; changeReason?: string; createdAt: string; snapshot: { feeMode?: string; rateBps?: number; fixedPaise?: number } }) => (
              <div key={v._id} className="p-3 rounded-xl bg-slate-50 border space-y-1">
                <div className="flex justify-between font-bold">
                  <span>Version {v.version}</span>
                  <span>{formatDateIST(v.createdAt)}</span>
                </div>
                <p>Mode: {v.snapshot?.feeMode} • Rate: {((v.snapshot?.rateBps || 0) / 100).toFixed(2)}% / Fixed: {formatINR(v.snapshot?.fixedPaise || 0)}</p>
                <p className="text-slate-600">{v.changeReason || '—'} • By {v.changedByName || 'Admin'}</p>
              </div>
            ))}
          </Card>
        </div>
      )}
    </div>
  );
}
