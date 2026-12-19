import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowLeft,
  ArrowUpDown,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Filter,
  RefreshCcw,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { api, getApiError } from '../../services/api';
import { Badge, Button, Card } from '../../components/ui/Primitives';
import { formatDateIST, formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';
import { translatePaymentMode, translateStatus } from '../../i18n/helpers';
import { AdminPagination } from './AdminShared';

function valNA(v: unknown, isHindi = false): string {
  if (v === null || v === undefined || v === '') return isHindi ? 'लागू नहीं' : 'N/A';
  return String(v);
}

function statusTone(st?: string): 'green' | 'amber' | 'red' | 'blue' {
  const s = String(st || '').toLowerCase();
  if (['approved', 'active', 'delivered', 'settled', 'reconciled', 'processed', 'verified', 'recognized', 'disbursed', 'paid'].includes(s)) return 'green';
  if (['rejected', 'suspended', 'cancelled', 'failed', 'reversed', 'blocked', 'flagged'].includes(s)) return 'red';
  if (['processing', 'dispatched', 'accepted', 'packed', 'under_review', 'in_transit'].includes(s)) return 'blue';
  return 'amber';
}

export function AdminKpiDrilldownPage({ kpiKey }: { kpiKey: string }) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [debouncedSearch, setDebouncedSearch] = useState(search);
  const [status, setStatus] = useState(() => searchParams.get('status') || '');
  const [city, setCity] = useState(() => searchParams.get('city') || '');
  const [pincode, setPincode] = useState(() => searchParams.get('pincode') || '');
  const [portal, setPortal] = useState<'all' | 'b2c' | 'b2b'>(
    () => (searchParams.get('portal') as 'all' | 'b2c' | 'b2b') || 'all'
  );
  const [categoryId, setCategoryId] = useState(() => searchParams.get('categoryId') || '');
  const [brand, setBrand] = useState(() => searchParams.get('brand') || '');
  const [creditType, setCreditType] = useState<'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit'>(
    () => (searchParams.get('creditType') as 'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit') || 'all'
  );
  const [overdueOnly, setOverdueOnly] = useState(() => searchParams.get('overdueOnly') === 'true');
  const [startDate, setStartDate] = useState(() => searchParams.get('startDate') || '');
  const [endDate, setEndDate] = useState(() => searchParams.get('endDate') || '');
  const [sortBy, setSortBy] = useState(() => searchParams.get('sortBy') || 'createdAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(() => (searchParams.get('sortDir') === 'asc' ? 'asc' : 'desc'));
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const [revealSensitive, setRevealSensitive] = useState(false);
  const [gmvSubTab, setGmvSubTab] = useState<'orders' | 'retailers' | 'wholesalers' | 'categories' | 'daily' | 'monthly'>('orders');
  const [exportBusy, setExportBusy] = useState<'' | 'csv' | 'excel'>('');

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const queryParams = {
    search: debouncedSearch.trim() || undefined,
    status: status || undefined,
    city: city.trim() || undefined,
    pincode: /^\d{6}$/.test(pincode.trim()) ? pincode.trim() : undefined,
    portal: portal !== 'all' ? portal : undefined,
    categoryId: categoryId || undefined,
    brand: brand || undefined,
    creditType: creditType !== 'all' ? creditType : undefined,
    overdueOnly: overdueOnly ? 'true' : undefined,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    sortBy,
    sortDir,
    page,
    limit,
    revealSensitive: revealSensitive ? 'true' : 'false',
  };

  const drillQ = useQuery({
    queryKey: ['admin-kpi-drilldown', kpiKey, queryParams],
    queryFn: async () => (await api.get(`/admin/kpi/${kpiKey}`, { params: queryParams })).data.data,
  });

  const data = drillQ.data;
  const rows = (data?.rows || []) as Array<Record<string, unknown>>;
  const headline = data?.headline || { count: 0, subMetrics: [] };
  const pagination = data?.pagination || { page: 1, limit: 20, total: 0, pages: 1 };
  const extra = data?.extraBreakdowns || {};
  const filterOptions = data?.filterOptions || {};

  const recordLink = (entityType: string, id: unknown) => {
    if (!id) return;
    navigate(`/admin/records/${entityType}/${String(id)}?fromKpi=${encodeURIComponent(kpiKey)}`);
  };

  const handleExport = async (format: 'csv' | 'excel') => {
    setExportBusy(format);
    try {
      const res = await api.get(`/admin/kpi/${kpiKey}/export`, {
        params: { ...queryParams, format },
        responseType: 'blob',
      });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `rashanhub-${kpiKey}-${new Date().toISOString().slice(0, 10)}.${format === 'excel' ? 'xls' : 'csv'}`;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } finally {
      setExportBusy('');
    }
  };

  const clearFilters = () => {
    setSearch('');
    setDebouncedSearch('');
    setStatus('');
    setCity('');
    setPincode('');
    setPortal('all');
    setCategoryId('');
    setBrand('');
    setCreditType('all');
    setOverdueOnly(false);
    setStartDate('');
    setEndDate('');
    setSortBy('createdAt');
    setSortDir('desc');
    setPage(1);
    setSearchParams({}, { replace: true });
  };

  const isFinancialKpi = [
    'total-revenue',
    'gmv',
    'platform-commission',
    'total-payout',
    'pending-settlements',
    'refunds',
    'total-credit-issued',
    'total-credit-outstanding',
  ].includes(kpiKey);

  const isCreditKpi = ['total-credit-issued', 'total-credit-outstanding', 'active-credit-accounts'].includes(kpiKey);
  const hasSensitiveCols = ['total-retailers', 'active-retailers', 'total-wholesalers', 'active-wholesalers', 'total-payout', 'pending-settlements'].includes(kpiKey);

  const statusOptionsForKpi = (): Array<{ value: string; label: string }> => {
    if (kpiKey === 'total-customers') {
      return [
        { value: 'active', label: translateStatus('active', t) },
        { value: 'inactive', label: isHindi ? 'निष्क्रिय' : 'Inactive' },
        { value: 'suspended', label: translateStatus('suspended', t) },
        { value: 'blocked', label: isHindi ? 'ब्लॉक' : 'Blocked' },
      ];
    }
    if (kpiKey.includes('retailer') || kpiKey.includes('wholesaler')) {
      return ['approved', 'pending', 'under_review', 'additional_docs_required', 'rejected', 'suspended'].map((s) => ({
        value: s,
        label: translateStatus(s, t),
      }));
    }
    if (kpiKey === 'total-products') {
      return [
        { value: 'active', label: translateStatus('active', t) },
        { value: 'inactive', label: isHindi ? 'निष्क्रिय' : 'Inactive' },
        { value: 'out_of_stock', label: isHindi ? 'स्टॉक समाप्त' : 'Out of Stock' },
        { value: 'pending', label: translateStatus('pending', t) },
        { value: 'approved', label: translateStatus('approved', t) },
      ];
    }
    if (kpiKey.includes('orders')) {
      return ['pending', 'accepted', 'processing', 'packed', 'dispatched', 'delivered', 'cancelled', 'refund_requested', 'refunded'].map((s) => ({
        value: s,
        label: translateStatus(s, t),
      }));
    }
    if (kpiKey === 'refunds') {
      return ['requested', 'approved', 'processed', 'rejected'].map((s) => ({ value: s, label: translateStatus(s, t) }));
    }
    if (kpiKey === 'pending-settlements') {
      return ['pending', 'processing', 'failed'].map((s) => ({ value: s, label: translateStatus(s, t) }));
    }
    if (kpiKey === 'total-payout') {
      return ['settled', 'reconciled'].map((s) => ({ value: s, label: translateStatus(s, t) }));
    }
    if (isCreditKpi) {
      return ['active', 'approved', 'disbursed', 'repayment_pending', 'frozen', 'closed', 'defaulted'].map((s) => ({
        value: s,
        label: translateStatus(s, t),
      }));
    }
    return [];
  };

  const sortOptionsForKpi = () => {
    const base = [
      { key: 'createdAt', dir: 'desc', label: t('admin:drilldown.sortNewest') },
      { key: 'createdAt', dir: 'asc', label: t('admin:drilldown.sortOldest') },
    ];
    if (kpiKey.includes('customer') || kpiKey.includes('retailer') || kpiKey.includes('product')) {
      const nameField = kpiKey.includes('customer') ? 'fullName' : 'name';
      base.push({ key: nameField, dir: 'asc', label: t('admin:drilldown.sortNameAsc') });
    } else if (kpiKey.includes('wholesaler')) {
      base.push({ key: 'companyName', dir: 'asc', label: t('admin:drilldown.sortNameAsc') });
    }
    if (kpiKey.includes('orders') || kpiKey === 'gmv') {
      base.push({ key: 'totalPaise', dir: 'desc', label: t('admin:drilldown.sortValueHigh') });
      base.push({ key: 'totalPaise', dir: 'asc', label: t('admin:drilldown.sortValueLow') });
    } else if (kpiKey === 'total-products') {
      base.push({ key: 'sellingPricePaise', dir: 'desc', label: t('admin:drilldown.sortValueHigh') });
      base.push({ key: 'availableStock', dir: 'asc', label: isHindi ? 'कम स्टॉक पहले' : 'Lowest Stock First' });
    } else if (isCreditKpi) {
      base.push({ key: 'outstandingPaise', dir: 'desc', label: t('admin:drilldown.sortValueHigh') });
      base.push({ key: 'outstandingPaise', dir: 'asc', label: t('admin:drilldown.sortValueLow') });
    } else if (kpiKey === 'total-payout' || kpiKey === 'pending-settlements') {
      base.push({ key: 'netPayablePaise', dir: 'desc', label: t('admin:drilldown.sortValueHigh') });
    }
    return base;
  };

  const renderClickableCell = (label: unknown, entityType: string, id: unknown, secondary?: string | null) => (
    <div>
      {id ? (
        <button
          type="button"
          onClick={() => recordLink(entityType, id)}
          className="font-bold text-blue-700 hover:text-blue-900 hover:underline text-left"
        >
          {valNA(label, isHindi)}
        </button>
      ) : (
        <span className="font-semibold text-slate-900">{valNA(label, isHindi)}</span>
      )}
      {secondary && <div className="text-[11px] text-slate-500">{secondary}</div>}
    </div>
  );

  const fromIdx = pagination.total === 0 ? 0 : (pagination.page - 1) * pagination.limit + 1;
  const toIdx = Math.min(pagination.total, pagination.page * pagination.limit);

  return (
    <div className="space-y-4">
      {/* Header & Back Navigation */}
      <Card className="p-4 sm:p-5 border border-slate-200/80 shadow-xs space-y-4 bg-linear-to-r from-white via-sky-50/40 to-amber-50/20">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-1">
            <button
              type="button"
              onClick={() => navigate('/admin?tab=overview')}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-blue-700 hover:text-blue-900"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> {t('admin:drilldown.backToDashboard')}
            </button>
            <h2 className="text-lg sm:text-xl font-black text-slate-950 tracking-tight">
              {t(`admin:drilldown.titles.${kpiKey}`)}
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {hasSensitiveCols && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setRevealSensitive((p) => !p)}
              >
                {revealSensitive ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                {revealSensitive ? t('admin:records.maskSensitive') : t('admin:records.revealSensitive')}
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={exportBusy === 'csv'}
              onClick={() => void handleExport('csv')}
            >
              <Download className="w-3.5 h-3.5" /> {t('admin:drilldown.exportCsv')}
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={exportBusy === 'excel'}
              onClick={() => void handleExport('excel')}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" /> {t('admin:drilldown.exportExcel')}
            </Button>
          </div>
        </div>

        {/* Headline Metric + SubMetrics Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3 pt-2 border-t border-slate-200/70">
          <div className="p-3 rounded-xl bg-blue-600 text-white shadow-xs">
            <div className="text-[10px] font-bold uppercase tracking-wider text-blue-100">
              {isFinancialKpi ? (isHindi ? 'कुल KPI मूल्य' : 'Headline KPI Value') : (isHindi ? 'कुल रिकॉर्ड' : 'Total Records')}
            </div>
            <div className="text-lg sm:text-xl font-black mt-0.5">
              {isFinancialKpi && headline.amountPaise !== undefined
                ? formatINR(headline.amountPaise)
                : Number(headline.count || 0).toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}
            </div>
          </div>

          {(headline.subMetrics || []).map((sm: { key: string; label: string; labelHi: string; value: number; rawPaise?: number }) => (
            <div key={sm.key} className="p-3 rounded-xl bg-white border border-slate-200/80">
              <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 truncate">
                {isHindi ? sm.labelHi : sm.label}
              </div>
              <div className="text-base font-extrabold text-slate-900 mt-0.5">
                {sm.rawPaise !== undefined ? formatINR(sm.rawPaise) : Number(sm.value || 0).toLocaleString(isHindi ? 'hi-IN' : 'en-IN')}
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Server-Side Search & Advanced Filters */}
      <Card className="p-4 border border-slate-200/80 space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex-1 min-w-[220px] flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-white text-xs">
            <Search className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('admin:drilldown.searchPlaceholder')}
              className="w-full outline-none bg-transparent text-slate-800 placeholder:text-slate-400"
            />
          </div>

          {statusOptionsForKpi().length > 0 && (
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="">{t('admin:drilldown.allStatuses')}</option>
              {statusOptionsForKpi().map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          )}

          {kpiKey === 'total-products' && (
            <>
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="">{t('admin:drilldown.allCategories')}</option>
                {(filterOptions.categories || []).map((c: { _id: string; name: string }) => (
                  <option key={c._id} value={c._id}>{c.name}</option>
                ))}
              </select>
              <select
                value={brand}
                onChange={(e) => {
                  setBrand(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="">{t('admin:drilldown.allBrands')}</option>
                {(filterOptions.brands || []).map((b: string) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </>
          )}

          {['total-products', 'total-revenue', 'gmv', 'platform-commission', 'refunds'].includes(kpiKey) && (
            <select
              value={portal}
              onChange={(e) => {
                setPortal(e.target.value as 'all' | 'b2c' | 'b2b');
                setPage(1);
              }}
              className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
            >
              <option value="all">{t('admin:drilldown.allPortals')}</option>
              <option value="b2c">{t('admin:overview.filters.portalB2c')}</option>
              <option value="b2b">{t('admin:overview.filters.portalB2b')}</option>
            </select>
          )}

          {isCreditKpi && (
            <>
              <select
                value={creditType}
                onChange={(e) => {
                  setCreditType(e.target.value as 'all' | 'retail_khata' | 'supplier_credit' | 'lender_credit');
                  setPage(1);
                }}
                className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
              >
                <option value="all">{t('admin:drilldown.allCreditTypes')}</option>
                <option value="retail_khata">{t('admin:overview.businessKpis.totalCreditIssued.khata')}</option>
                <option value="supplier_credit">{t('admin:overview.businessKpis.totalCreditIssued.supplier')}</option>
                <option value="lender_credit">{t('admin:overview.businessKpis.totalCreditIssued.lender')}</option>
              </select>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => {
                    setOverdueOnly(e.target.checked);
                    setPage(1);
                  }}
                />
                {t('admin:drilldown.overdueOnly')}
              </label>
            </>
          )}

          {!isCreditKpi && (
            <>
              <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs">
                <Filter className="w-3 h-3 text-slate-400" />
                <input
                  value={city}
                  onChange={(e) => {
                    setCity(e.target.value);
                    setPage(1);
                  }}
                  placeholder={t('admin:overview.filters.cityPlaceholder')}
                  className="w-24 outline-none bg-transparent text-slate-800"
                />
              </div>
              <input
                value={pincode}
                onChange={(e) => {
                  setPincode(e.target.value.replace(/\D/g, '').slice(0, 6));
                  setPage(1);
                }}
                placeholder={t('admin:overview.filters.pincodePlaceholder')}
                className="w-24 px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs outline-none"
              />
            </>
          )}

          <input
            type="date"
            value={startDate}
            onChange={(e) => {
              setStartDate(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />
          <input
            type="date"
            value={endDate}
            onChange={(e) => {
              setEndDate(e.target.value);
              setPage(1);
            }}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs"
          />

          <div className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={`${sortBy}:${sortDir}`}
              onChange={(e) => {
                const [sb, sd] = e.target.value.split(':');
                setSortBy(sb || 'createdAt');
                setSortDir(sd === 'asc' ? 'asc' : 'desc');
                setPage(1);
              }}
              className="outline-none bg-transparent font-semibold text-slate-700"
            >
              {sortOptionsForKpi().map((o) => (
                <option key={`${o.key}:${o.dir}`} value={`${o.key}:${o.dir}`}>{o.label}</option>
              ))}
            </select>
          </div>

          <select
            value={limit}
            onChange={(e) => {
              setLimit(Number(e.target.value));
              setPage(1);
            }}
            className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700"
          >
            {[10, 20, 50].map((sz) => (
              <option key={sz} value={sz}>{sz} {t('admin:drilldown.rowsPerPage')}</option>
            ))}
          </select>

          <Button size="sm" variant="outline" onClick={clearFilters}>
            {t('admin:drilldown.clearFilters')}
          </Button>
        </div>

        {/* Special GMV Multi-Dimensional Breakdown Sub-Tabs */}
        {kpiKey === 'gmv' && (
          <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100">
            {[
              { id: 'orders', label: isHindi ? 'योग्य ऑर्डर सूची' : 'Eligible Orders' },
              { id: 'retailers', label: isHindi ? 'रिटेलर-वार GMV' : 'Retailer-wise GMV' },
              { id: 'wholesalers', label: isHindi ? 'थोक विक्रेता-वार GMV' : 'Wholesaler-wise GMV' },
              { id: 'categories', label: isHindi ? 'श्रेणी-वार GMV' : 'Category-wise GMV' },
              { id: 'daily', label: isHindi ? 'दैनिक GMV' : 'Daily GMV' },
              { id: 'monthly', label: isHindi ? 'मासिक GMV' : 'Monthly GMV' },
            ].map((tb) => (
              <button
                key={tb.id}
                type="button"
                onClick={() => setGmvSubTab(tb.id as typeof gmvSubTab)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  gmvSubTab === tb.id ? 'bg-blue-600 text-white shadow-2xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                }`}
              >
                {tb.label}
              </button>
            ))}
          </div>
        )}
      </Card>

      {/* Main Content Table */}
      <Card className="p-4 border border-slate-200/80 overflow-x-auto space-y-3">
        {drillQ.isLoading ? (
          <div className="space-y-2">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="h-11 rounded-xl bg-slate-100 animate-pulse" />
            ))}
          </div>
        ) : drillQ.isError ? (
          <div className="p-6 text-center space-y-3">
            <ShieldAlert className="w-8 h-8 text-rose-600 mx-auto" />
            <p className="text-xs font-bold text-rose-700">{getApiError(drillQ.error)}</p>
            <Button size="sm" variant="outline" onClick={() => void drillQ.refetch()}>
              <RefreshCcw className="w-3.5 h-3.5" /> {t('admin:overview.filters.retryLoad')}
            </Button>
          </div>
        ) : kpiKey === 'gmv' && gmvSubTab !== 'orders' ? (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                <th className="py-2 pr-3">{isHindi ? 'श्रेणी / इकाई / तिथि' : 'Dimension / Entity / Period'}</th>
                <th className="pr-3">{isHindi ? 'B2C / इकाइयाँ' : 'B2C GMV / Units'}</th>
                <th className="pr-3">{isHindi ? 'B2B GMV' : 'B2B GMV'}</th>
                <th className="pr-3">{isHindi ? 'कुल GMV' : 'Total GMV'}</th>
                <th>{isHindi ? 'ऑर्डर' : 'Orders'}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {gmvSubTab === 'retailers' &&
                (extra.retailerWiseGmv || []).map((r: { sellerId: string; name: string; gmvPaise: number; ordersCount: number }) => (
                  <tr key={r.sellerId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">{renderClickableCell(r.name, 'shop', r.sellerId)}</td>
                    <td className="pr-3">{formatINR(r.gmvPaise)}</td>
                    <td className="pr-3">—</td>
                    <td className="pr-3 font-bold">{formatINR(r.gmvPaise)}</td>
                    <td>{r.ordersCount}</td>
                  </tr>
                ))}
              {gmvSubTab === 'wholesalers' &&
                (extra.wholesalerWiseGmv || []).map((w: { sellerId: string; name: string; gmvPaise: number; ordersCount: number }) => (
                  <tr key={w.sellerId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">{renderClickableCell(w.name, 'wholesaler', w.sellerId)}</td>
                    <td className="pr-3">—</td>
                    <td className="pr-3">{formatINR(w.gmvPaise)}</td>
                    <td className="pr-3 font-bold">{formatINR(w.gmvPaise)}</td>
                    <td>{w.ordersCount}</td>
                  </tr>
                ))}
              {gmvSubTab === 'categories' &&
                (extra.categoryWiseGmv || []).map((c: { category: string; gmvPaise: number; unitsSold: number }) => (
                  <tr key={c.category} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3 font-bold">{c.category}</td>
                    <td className="pr-3">{c.unitsSold} {isHindi ? 'इकाइयाँ' : 'units'}</td>
                    <td className="pr-3">—</td>
                    <td className="pr-3 font-bold">{formatINR(c.gmvPaise)}</td>
                    <td>—</td>
                  </tr>
                ))}
              {(gmvSubTab === 'daily' || gmvSubTab === 'monthly') &&
                ((gmvSubTab === 'daily' ? extra.dailyGmv : extra.monthlyGmv) || []).map(
                  (d: { date?: string; month?: string; b2cGmvPaise: number; b2bGmvPaise: number; totalGmvPaise: number; ordersCount: number }) => (
                    <tr key={d.date || d.month} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-bold">{d.date || d.month}</td>
                      <td className="pr-3">{formatINR(d.b2cGmvPaise)}</td>
                      <td className="pr-3">{formatINR(d.b2bGmvPaise)}</td>
                      <td className="pr-3 font-bold text-blue-700">{formatINR(d.totalGmvPaise)}</td>
                      <td>{d.ordersCount}</td>
                    </tr>
                  )
                )}
            </tbody>
          </table>
        ) : rows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">{t('admin:drilldown.noRecords')}</div>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-slate-500 border-b">
                {(kpiKey === 'total-customers' || kpiKey === 'active-customers') && (
                  <>
                    <th className="py-2 pr-3">ID &amp; Name</th>
                    <th className="pr-3">Mobile &amp; Email</th>
                    <th className="pr-3">Address / City / State / Pincode</th>
                    <th className="pr-3">Registered &amp; Last Login</th>
                    <th className="pr-3">Status</th>
                    <th className="pr-3">Orders</th>
                    <th className="pr-3">Purchase Value</th>
                    <th className="pr-3">Refunds &amp; Credit</th>
                    <th>Action</th>
                  </>
                )}
                {(kpiKey === 'total-retailers' || kpiKey === 'active-retailers') && (
                  <>
                    <th className="py-2 pr-3">Shop ID &amp; Name</th>
                    <th className="pr-3">Owner &amp; Contact</th>
                    <th className="pr-3">Address / City / State / Pincode</th>
                    <th className="pr-3">GSTIN &amp; PAN</th>
                    <th className="pr-3">Status &amp; Verification</th>
                    <th className="pr-3">Orders &amp; Sales</th>
                    <th className="pr-3">Khata Credit</th>
                    <th>Action</th>
                  </>
                )}
                {(kpiKey === 'total-wholesalers' || kpiKey === 'active-wholesalers') && (
                  <>
                    <th className="py-2 pr-3">ID &amp; Company</th>
                    <th className="pr-3">Owner &amp; Type</th>
                    <th className="pr-3">Contact &amp; GSTIN / PAN</th>
                    <th className="pr-3">Warehouse Location</th>
                    <th className="pr-3">Docs &amp; Bank</th>
                    <th className="pr-3">Status &amp; Reg Date</th>
                    <th className="pr-3">Products / Orders / Sales</th>
                    <th className="pr-3">Credit</th>
                    <th>Action</th>
                  </>
                )}
                {kpiKey === 'total-products' && (
                  <>
                    <th className="py-2 pr-3">Product &amp; ID</th>
                    <th className="pr-3">SKU / Barcode</th>
                    <th className="pr-3">Category &amp; Brand</th>
                    <th className="pr-3">Seller</th>
                    <th className="pr-3">MRP / Retail / Wholesale</th>
                    <th className="pr-3">GST &amp; Stock</th>
                    <th className="pr-3">Status</th>
                    <th>Action</th>
                  </>
                )}
                {(kpiKey === 'total-b2c-orders' || kpiKey === 'total-b2b-orders') && (
                  <>
                    <th className="py-2 pr-3">{kpiKey === 'total-b2b-orders' ? 'Order / PO ID' : 'Order ID'}</th>
                    <th className="pr-3">{kpiKey === 'total-b2b-orders' ? 'Buyer / Company' : 'Customer'}</th>
                    <th className="pr-3">{kpiKey === 'total-b2b-orders' ? 'Wholesaler' : 'Retailer'}</th>
                    <th className="pr-3">Items &amp; Qty</th>
                    <th className="pr-3">Value / Discount / GST / Delivery</th>
                    <th className="pr-3">Payment</th>
                    <th className="pr-3">Status &amp; Dates</th>
                    <th>Action</th>
                  </>
                )}
                {(kpiKey === 'total-revenue' || kpiKey === 'platform-commission') && (
                  <>
                    <th className="py-2 pr-3">Transaction ID</th>
                    <th className="pr-3">Source &amp; Order ID</th>
                    <th className="pr-3">Seller</th>
                    <th className="pr-3">Rule &amp; Rate</th>
                    <th className="pr-3">Gross &amp; Tax Treatment</th>
                    <th className="pr-3">Commission &amp; Reversal</th>
                    <th className="pr-3">Net Recognized</th>
                    <th>Status &amp; Date</th>
                  </>
                )}
                {kpiKey === 'gmv' && gmvSubTab === 'orders' && (
                  <>
                    <th className="py-2 pr-3">Order ID</th>
                    <th className="pr-3">Channel</th>
                    <th className="pr-3">Buyer</th>
                    <th className="pr-3">Seller</th>
                    <th className="pr-3">Subtotal / Disc / Tax / Delivery</th>
                    <th className="pr-3">Order GMV</th>
                    <th>Status &amp; Date</th>
                  </>
                )}
                {(kpiKey === 'total-payout' || kpiKey === 'pending-settlements') && (
                  <>
                    <th className="py-2 pr-3">{kpiKey === 'total-payout' ? 'Payout ID' : 'Settlement ID'}</th>
                    <th className="pr-3">Seller &amp; Bank</th>
                    <th className="pr-3">Orders</th>
                    <th className="pr-3">Gross / Comm / Tax / Refund Adj</th>
                    <th className="pr-3">Net Payable</th>
                    <th className="pr-3">Method &amp; Ref</th>
                    <th className="pr-3">Status &amp; Dates</th>
                    <th>Action</th>
                  </>
                )}
                {kpiKey === 'refunds' && (
                  <>
                    <th className="py-2 pr-3">Refund ID</th>
                    <th className="pr-3">Order ID &amp; Channel</th>
                    <th className="pr-3">Buyer</th>
                    <th className="pr-3">Seller</th>
                    <th className="pr-3">Amount &amp; Reason</th>
                    <th className="pr-3">Method &amp; Ref</th>
                    <th className="pr-3">Status &amp; Dates</th>
                    <th>Action</th>
                  </>
                )}
                {isCreditKpi && (
                  <>
                    <th className="py-2 pr-3">Account ID</th>
                    <th className="pr-3">Borrower</th>
                    <th className="pr-3">Credit Book &amp; Provider</th>
                    <th className="pr-3">Approved Limit / Issued</th>
                    <th className="pr-3">Repaid &amp; Available</th>
                    <th className="pr-3">Outstanding &amp; Overdue</th>
                    <th className="pr-3">Due / Tenure / Overdue Days</th>
                    <th>Status</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody className="divide-y">
              {rows.map((r) => {
                const rowId = String(r._id);

                if (kpiKey === 'total-customers' || kpiKey === 'active-customers') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        {renderClickableCell(r.fullName, 'customer', r._id, String(r.customerCode))}
                      </td>
                      <td className="pr-3">
                        <div className="font-semibold">{valNA(r.mobile, isHindi)}</div>
                        <div className="text-[11px] text-slate-500">{valNA(r.email, isHindi)}</div>
                      </td>
                      <td className="pr-3 max-w-[220px]">
                        <div className="truncate">{valNA(r.address, isHindi)}</div>
                        <div className="text-[11px] text-slate-500">
                          {[r.district, r.city, r.state, r.pincode].filter(Boolean).join(', ') || valNA(null, isHindi)}
                        </div>
                      </td>
                      <td className="pr-3">
                        <div>{r.createdAt ? formatDateIST(String(r.createdAt)) : 'N/A'}</div>
                        <div className="text-[11px] text-slate-500">
                          Last: {r.lastLoginAt ? formatDateIST(String(r.lastLoginAt)) : 'N/A'}
                        </div>
                      </td>
                      <td className="pr-3"><Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge></td>
                      <td className="pr-3 font-bold">{String(r.totalOrders || 0)}</td>
                      <td className="pr-3 font-bold text-emerald-700">{formatINR(Number(r.totalPurchasePaise || 0))}</td>
                      <td className="pr-3">
                        <div>Ref: {formatINR(Number(r.totalRefundsPaise || 0))}</div>
                        <div className="text-[11px] text-amber-700 font-semibold">Cr: {formatINR(Number(r.outstandingCreditPaise || 0))}</div>
                      </td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('customer', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-retailers' || kpiKey === 'active-retailers') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          {Boolean(r.shopPhoto) && (
                            <img src={String(r.shopPhoto)} alt={String(r.shopName)} className="w-8 h-8 rounded-lg object-cover border" />
                          )}
                          {renderClickableCell(r.shopName, 'shop', r._id, String(r.retailerCode))}
                        </div>
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.ownerName, 'customer', r.ownerId, `${valNA(r.mobile, isHindi)} • ${valNA(r.email, isHindi)}`)}
                      </td>
                      <td className="pr-3 max-w-[210px]">
                        <div className="truncate">{valNA(r.address, isHindi)}</div>
                        <div className="text-[11px] text-slate-500">{[r.city, r.state, r.pincode].filter(Boolean).join(', ')}</div>
                      </td>
                      <td className="pr-3 font-mono text-[11px]">
                        <div>GST: {valNA(r.gstin, isHindi)}</div>
                        <div>PAN: {valNA(r.panNumber, isHindi)}</div>
                      </td>
                      <td className="pr-3 space-y-1">
                        <div><Badge tone={statusTone(String(r.verificationStatus))}>{translateStatus(String(r.verificationStatus), t)}</Badge></div>
                        <div className="text-[10px] text-slate-500">Acc: {translateStatus(String(r.accountStatus), t)}</div>
                      </td>
                      <td className="pr-3">
                        <div className="font-bold">{String(r.totalOrders || 0)} {isHindi ? 'ऑर्डर' : 'orders'}</div>
                        <div className="text-emerald-700 font-extrabold">{formatINR(Number(r.totalSalesPaise || 0))}</div>
                      </td>
                      <td className="pr-3 font-bold text-rose-700">{formatINR(Number(r.outstandingCreditPaise || 0))}</td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('shop', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-wholesalers' || kpiKey === 'active-wholesalers') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          {Boolean(r.warehousePhotoUrl) && (
                            <img src={String(r.warehousePhotoUrl)} alt={String(r.companyName)} className="w-8 h-8 rounded-lg object-cover border" />
                          )}
                          {renderClickableCell(r.companyName, 'wholesaler', r._id, String(r.wholesalerCode))}
                        </div>
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.ownerName, 'customer', r.ownerId, valNA(r.businessType, isHindi))}
                      </td>
                      <td className="pr-3 font-mono text-[11px]">
                        <div className="font-sans font-semibold">{valNA(r.mobile, isHindi)}</div>
                        <div>GST: {valNA(r.gstin, isHindi)}</div>
                        <div>PAN: {valNA(r.panNumber, isHindi)}</div>
                      </td>
                      <td className="pr-3 max-w-[200px]">
                        <div className="truncate">{valNA(r.warehouseAddress, isHindi)}</div>
                        <div className="text-[11px] text-slate-500">{[r.city, r.state, r.pincode].filter(Boolean).join(', ')}</div>
                      </td>
                      <td className="pr-3 space-y-0.5 text-[11px]">
                        <div>
                          {[
                            r.gstCertificateUrl ? 'GST' : null,
                            r.panDocumentUrl ? 'PAN' : null,
                            r.businessCertUrl ? 'Reg' : null,
                          ].filter(Boolean).join(' • ') || 'N/A'}
                        </div>
                        <Badge tone={statusTone(String(r.bankVerificationStatus))}>{translateStatus(String(r.bankVerificationStatus), t)}</Badge>
                      </td>
                      <td className="pr-3">
                        <Badge tone={statusTone(String(r.approvalStatus))}>{translateStatus(String(r.approvalStatus), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">{r.createdAt ? formatDateIST(String(r.createdAt)) : 'N/A'}</div>
                      </td>
                      <td className="pr-3">
                        <div>{String(r.totalProducts || 0)} SKUs • {String(r.totalOrders || 0)} Ord</div>
                        <div className="font-bold text-emerald-700">{formatINR(Number(r.totalSalesPaise || 0))}</div>
                      </td>
                      <td className="pr-3 font-bold text-rose-700">{formatINR(Number(r.outstandingCreditPaise || 0))}</td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('wholesaler', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-products') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        <div className="flex items-center gap-2">
                          {Boolean(r.image) && (
                            <img
                              src={String(r.image)}
                              alt={String(r.name)}
                              onClick={() => recordLink('product', r._id)}
                              className="w-9 h-9 rounded-lg object-cover border cursor-pointer shrink-0"
                            />
                          )}
                          {renderClickableCell(r.name, 'product', r._id, String(r.productCode))}
                        </div>
                      </td>
                      <td className="pr-3 font-mono text-[11px]">
                        <div>{valNA(r.sku, isHindi)}</div>
                        <div className="text-slate-500">{valNA(r.barcode, isHindi)}</div>
                      </td>
                      <td className="pr-3">
                        <div className="font-semibold">{valNA(r.categoryName, isHindi)}</div>
                        <div className="text-[11px] text-slate-500">{valNA(r.brand, isHindi)}</div>
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId, String(r.sellerType).toUpperCase())}
                      </td>
                      <td className="pr-3">
                        <div>MRP: {formatINR(Number(r.mrpPaise || 0))}</div>
                        <div className="font-bold text-blue-700">Retail: {formatINR(Number(r.sellingPricePaise || 0))}</div>
                        {Boolean(r.wholesalePricePaise) && (
                          <div className="text-[11px] text-emerald-700">WS: {formatINR(Number(r.wholesalePricePaise))}</div>
                        )}
                      </td>
                      <td className="pr-3">
                        <div>GST {String(r.gstPct || 0)}%</div>
                        <div className={`font-bold ${Number(r.availableStock || 0) <= 0 ? 'text-rose-700' : 'text-slate-900'}`}>
                          {String(r.availableStock ?? 0)} {String(r.unit || '')}
                        </div>
                      </td>
                      <td className="pr-3 space-y-1">
                        <div><Badge tone={statusTone(String(r.productStatus))}>{translateStatus(String(r.productStatus), t)}</Badge></div>
                        <div><Badge tone={statusTone(String(r.approvalStatus))}>{translateStatus(String(r.approvalStatus), t)}</Badge></div>
                      </td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('product', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-b2c-orders' || kpiKey === 'total-b2b-orders') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        {renderClickableCell(r.orderNumber, 'order', r._id)}
                        {Boolean(r.poId) && (
                          <button
                            type="button"
                            onClick={() => recordLink('purchase_order', r.poId)}
                            className="text-[11px] text-indigo-700 font-bold hover:underline block"
                          >
                            PO: {String(r.poNumber)}
                          </button>
                        )}
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.customerName, String(r.buyerEntityType || 'customer'), r.buyerProfileId, valNA(r.customerMobile, isHindi))}
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId)}
                      </td>
                      <td className="pr-3 max-w-[180px]">
                        <div className="font-bold">{String(r.productCount || 0)} SKU • {String(r.orderedQty || 0)} Qty</div>
                        <div className="text-[11px] text-slate-500 truncate">{String(r.itemsSummary || '')}</div>
                      </td>
                      <td className="pr-3">
                        <div className="font-extrabold text-slate-950">{formatINR(Number(r.totalPaise || 0))}</div>
                        <div className="text-[10px] text-slate-500">
                          Disc: {formatINR(Number(r.discountPaise || 0))} • GST: {formatINR(Number(r.taxPaise || 0))} • Del: {formatINR(Number(r.deliveryFeePaise || 0))}
                        </div>
                      </td>
                      <td className="pr-3">
                        <div>{translatePaymentMode(String(r.paymentMode), t)}</div>
                        <Badge tone={statusTone(String(r.paymentStatus))}>{translateStatus(String(r.paymentStatus), t)}</Badge>
                      </td>
                      <td className="pr-3">
                        <Badge tone={statusTone(String(r.orderStatus))}>{translateStatus(String(r.orderStatus), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">{r.createdAt ? formatDateIST(String(r.createdAt)) : ''}</div>
                      </td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('order', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-revenue' || kpiKey === 'platform-commission') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">
                        {renderClickableCell(r.transactionCode, String(r.entityType || 'commission_log'), r._id, String(r.channel))}
                      </td>
                      <td className="pr-3">
                        <div className="font-semibold">{String(r.source)}</div>
                        {renderClickableCell(r.orderNumber, 'order', r.orderId)}
                      </td>
                      <td className="pr-3">
                        {renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId, String(r.sellerType).toUpperCase())}
                      </td>
                      <td className="pr-3 font-mono text-[11px]">
                        <div>{String(r.ruleCode)}</div>
                        <div className="text-blue-700 font-bold">{String(r.ratePct || 0)}%</div>
                      </td>
                      <td className="pr-3">
                        <div className="font-bold">{formatINR(Number(r.grossAmountPaise || 0))}</div>
                        <div className="text-[10px] text-slate-500">{String(r.taxTreatment || '')}</div>
                      </td>
                      <td className="pr-3">
                        <div>Comm: {formatINR(Number(r.commissionPaise || 0))}</div>
                        <div className="text-[11px] text-rose-700">Rev: {formatINR(Number(r.reversalPaise || 0))}</div>
                      </td>
                      <td className="pr-3 font-extrabold text-emerald-700">{formatINR(Number(r.netRecognizedPaise || 0))}</td>
                      <td>
                        <Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">{r.createdAt ? formatDateIST(String(r.createdAt)) : ''}</div>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'gmv') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">{renderClickableCell(r.orderNumber, 'order', r._id)}</td>
                      <td className="pr-3"><Badge tone={r.channel === 'B2B' ? 'blue' : 'green'}>{String(r.channel)}</Badge></td>
                      <td className="pr-3">{renderClickableCell(r.buyerName, 'customer', r.buyerId)}</td>
                      <td className="pr-3">{renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId)}</td>
                      <td className="pr-3 text-[11px]">
                        Sub: {formatINR(Number(r.subtotalPaise || 0))} • Disc: {formatINR(Number(r.discountPaise || 0))} • GST: {formatINR(Number(r.taxPaise || 0))} • Del: {formatINR(Number(r.deliveryFeePaise || 0))}
                      </td>
                      <td className="pr-3 font-extrabold text-slate-950">{formatINR(Number(r.totalPaise || 0))}</td>
                      <td>
                        <Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">{r.createdAt ? formatDateIST(String(r.createdAt)) : ''}</div>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'total-payout' || kpiKey === 'pending-settlements') {
                  const refs = (r.orderRefs || []) as Array<{ _id: string; orderNumber: string }>;
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">{renderClickableCell(r.settlementRef, 'settlement', r._id)}</td>
                      <td className="pr-3">
                        {renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId, `${String(r.sellerType).toUpperCase()} • ${String(r.bankAccountMasked)}`)}
                      </td>
                      <td className="pr-3">
                        <div className="flex flex-wrap gap-1 max-w-[160px]">
                          {refs.slice(0, 3).map((o) => (
                            <button
                              key={o._id}
                              type="button"
                              onClick={() => recordLink('order', o._id)}
                              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-slate-100 text-blue-700 hover:bg-blue-50"
                            >
                              {o.orderNumber}
                            </button>
                          ))}
                          {refs.length === 0 && <span className="text-slate-400">N/A</span>}
                        </div>
                      </td>
                      <td className="pr-3 text-[11px]">
                        <div>Gross: {formatINR(Number(r.grossPaise || 0))}</div>
                        <div className="text-slate-500">Comm: {formatINR(Number(r.commissionPaise || 0))} • Tax: {formatINR(Number(r.taxDeductionPaise || 0))}</div>
                      </td>
                      <td className="pr-3 font-extrabold text-emerald-700">{formatINR(Number(r.netPayablePaise || 0))}</td>
                      <td className="pr-3">
                        <div>{String(r.payoutMethod)}</div>
                        <div className="font-mono text-[10px] text-slate-500">{valNA(r.utrNumber, isHindi)}</div>
                      </td>
                      <td className="pr-3">
                        <Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">
                          {r.settledAt ? formatDateIST(String(r.settledAt)) : r.periodTo ? formatDateIST(String(r.periodTo)) : ''}
                        </div>
                      </td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('settlement', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                if (kpiKey === 'refunds') {
                  return (
                    <tr key={rowId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3">{renderClickableCell(r.refundRef, 'refund', r._id)}</td>
                      <td className="pr-3">
                        {renderClickableCell(r.orderNumber, 'order', r.orderId, String(r.channel))}
                      </td>
                      <td className="pr-3">{renderClickableCell(r.buyerName, 'customer', r.buyerId, valNA(r.buyerMobile, isHindi))}</td>
                      <td className="pr-3">{renderClickableCell(r.sellerName, String(r.sellerEntityType || 'shop'), r.sellerId)}</td>
                      <td className="pr-3">
                        <div className="font-extrabold text-rose-700">{formatINR(Number(r.amountPaise || 0))}</div>
                        <div className="text-[11px] text-slate-500 max-w-[180px] truncate">{String(r.reason || '')}</div>
                      </td>
                      <td className="pr-3">
                        <div>{translatePaymentMode(String(r.paymentMode), t)}</div>
                        <div className="font-mono text-[10px] text-slate-500">{valNA(r.paymentReference, isHindi)}</div>
                      </td>
                      <td className="pr-3">
                        <Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge>
                        <div className="text-[10px] text-slate-500 mt-1">{r.createdAt ? formatDateIST(String(r.createdAt)) : ''}</div>
                      </td>
                      <td>
                        <Button size="sm" variant="outline" onClick={() => recordLink('refund', r._id)}>
                          {t('admin:drilldown.viewDetails')}
                        </Button>
                      </td>
                    </tr>
                  );
                }

                // Credit KPIs (16, 17, 18)
                return (
                  <tr key={rowId} className="hover:bg-slate-50/70">
                    <td className="py-2.5 pr-3">{renderClickableCell(r.accountCode, String(r.entityType), r._id)}</td>
                    <td className="pr-3">
                      {renderClickableCell(r.borrowerName, String(r.borrowerEntityType || 'customer'), r.borrowerId, `${valNA(r.borrowerMobile, isHindi)} • ${String(r.borrowerType)}`)}
                    </td>
                    <td className="pr-3">
                      <div className="text-[11px] font-bold text-slate-600">{String(r.creditTypeLabel)}</div>
                      {r.providerId
                        ? renderClickableCell(r.creditProvider, String(r.providerEntityType || 'shop'), r.providerId)
                        : <span className="font-semibold">{String(r.creditProvider)}</span>}
                    </td>
                    <td className="pr-3 font-bold">{formatINR(Number(r.approvedLimitPaise || 0))}</td>
                    <td className="pr-3 text-[11px]">
                      <div>Repaid: {formatINR(Number(r.repaidPaise || 0))}</div>
                      <div className="text-emerald-700 font-semibold">Avail: {formatINR(Number(r.availableCreditPaise || 0))}</div>
                    </td>
                    <td className="pr-3">
                      <div className="font-extrabold text-rose-700">{formatINR(Number(r.outstandingPaise || 0))}</div>
                      {Number(r.overdueAmountPaise || 0) > 0 && (
                        <div className="text-[10px] font-bold text-rose-600">Overdue: {formatINR(Number(r.overdueAmountPaise))}</div>
                      )}
                    </td>
                    <td className="pr-3 text-[11px]">
                      <div>{r.nextDueDate ? formatDateIST(String(r.nextDueDate)) : String(r.tenureLabel)}</div>
                      {Number(r.daysOverdue || 0) > 0 && (
                        <Badge tone="red">{String(r.daysOverdue)}d overdue</Badge>
                      )}
                    </td>
                    <td><Badge tone={statusTone(String(r.status))}>{translateStatus(String(r.status), t)}</Badge></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* Pagination Footer */}
        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-500">
          <span>{t('admin:drilldown.showingRows', { from: fromIdx, to: toIdx, total: pagination.total })}</span>
          <AdminPagination
            page={pagination.page}
            totalPages={pagination.pages}
            total={pagination.total}
            onPageChange={(p: number) => setPage(p)}
          />
        </div>
      </Card>
    </div>
  );
}
