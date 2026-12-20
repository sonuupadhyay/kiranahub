import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  BadgeIndianRupee,
  Building2,
  CheckCircle2,
  Clock,
  CreditCard,
  Filter,
  IndianRupee,
  Landmark,
  Package,
  RefreshCcw,
  RotateCcw,
  ShieldCheck,
  ShoppingBag,
  Store,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  Warehouse,
} from 'lucide-react';
import { api } from '../../services/api';
import { Button, Card } from '../../components/ui/Primitives';
import { formatINR } from '../../utils/format';
import { useLanguage } from '../../hooks/useLanguage';

export interface BusinessOverviewKpisProps {
  fromDate: string;
  toDate: string;
  activePreset: number | null;
  onNavigateTab?: (tabId: string, queryExtras?: Record<string, string>) => void;
}

interface KpiCardDef {
  id: string;
  title: string;
  value: string;
  desc: string;
  icon: ReactNode;
  accentBarClass: string;
  iconBgClass: string;
  changePct?: number | null;
  pills: Array<{ label: string; tone?: 'slate' | 'blue' | 'green' | 'amber' | 'rose' }>;
  onClick: () => void;
}

function toneClass(tone: 'slate' | 'blue' | 'green' | 'amber' | 'rose' = 'slate'): string {
  switch (tone) {
    case 'blue':
      return 'bg-blue-50 text-blue-700 border-blue-200/70';
    case 'green':
      return 'bg-emerald-50 text-emerald-700 border-emerald-200/70';
    case 'amber':
      return 'bg-amber-50 text-amber-800 border-amber-200/70';
    case 'rose':
      return 'bg-rose-50 text-rose-700 border-rose-200/70';
    default:
      return 'bg-slate-100 text-slate-700 border-slate-200/70';
  }
}

export function AdminBusinessOverviewKPIs({
  fromDate,
  toDate,
  activePreset,
}: BusinessOverviewKpisProps) {
  const { t, isHindi } = useLanguage();
  const navigate = useNavigate();
  const [city, setCity] = useState('');
  const [pincode, setPincode] = useState('');
  const [portal, setPortal] = useState<'all' | 'b2c' | 'b2b'>('all');

  const trimmedPincode = pincode.trim();
  const validPincode = /^\d{6}$/.test(trimmedPincode) ? trimmedPincode : undefined;

  const openKpiDrilldown = (kpiSlug: string, extraParams: Record<string, string> = {}) => {
    const qs = new URLSearchParams();
    if (fromDate) qs.set('startDate', fromDate);
    if (toDate) qs.set('endDate', toDate);
    if (city.trim()) qs.set('city', city.trim());
    if (validPincode) qs.set('pincode', validPincode);
    if (portal !== 'all') qs.set('portal', portal);
    Object.entries(extraParams).forEach(([k, v]) => {
      if (v) qs.set(k, v);
    });
    const qStr = qs.toString();
    navigate(`/admin/kpi/${kpiSlug}${qStr ? `?${qStr}` : ''}`);
  };

  const overviewQ = useQuery({
    queryKey: ['admin-business-overview', fromDate, toDate, activePreset, city.trim(), validPincode || '', portal],
    placeholderData: keepPreviousData,
    refetchOnWindowFocus: false,
    queryFn: async () =>
      (
        await api.get('/admin/dashboard/business-overview', {
          params: {
            startDate: fromDate || undefined,
            endDate: toDate || undefined,
            period: activePreset ? `${activePreset}d` : fromDate || toDate ? 'custom' : 'all',
            city: city.trim() || undefined,
            pincode: validPincode,
            portal,
          },
        })
      ).data.data,
  });

  const k = overviewQ.data?.kpis;
  const num = (v?: number) => Number(v || 0).toLocaleString(isHindi ? 'hi-IN' : 'en-IN');

  const renderSection = (sectionTitle: string, sectionSubtitle: string, cards: KpiCardDef[], cols = 'lg:grid-cols-3') => (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <div>
          <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700">{sectionTitle}</h4>
          <p className="text-[11px] text-slate-500">{sectionSubtitle}</p>
        </div>
        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200/70">
          {cards.length} KPIs
        </span>
      </div>

      <div className={`grid grid-cols-1 sm:grid-cols-2 ${cols} gap-3.5`}>
        {cards.map((c) => (
          <Card
            key={c.id}
            onClick={c.onClick}
            className="relative overflow-hidden p-4 border border-slate-200/80 bg-white/95 hover:-translate-y-0.5 hover:shadow-md transition-all cursor-pointer flex flex-col justify-between gap-3"
          >
            <div className={`absolute top-0 inset-x-0 h-[2px] ${c.accentBarClass}`} />
            <div className="flex items-start justify-between gap-2 pt-0.5">
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500 truncate">
                  {c.title}
                </p>
                <div className="mt-1.5 flex items-baseline gap-2 flex-wrap">
                  <span className="text-xl sm:text-2xl font-black tracking-tight text-slate-950">{c.value}</span>
                  {c.changePct !== null && c.changePct !== undefined && (
                    <span
                      className={`inline-flex items-center gap-0.5 text-[10px] font-extrabold px-1.5 py-0.5 rounded-full border ${
                        c.changePct >= 0
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-rose-50 text-rose-700 border-rose-200'
                      }`}
                    >
                      {c.changePct >= 0 ? (
                        <ArrowUpRight className="w-3 h-3" />
                      ) : (
                        <ArrowDownRight className="w-3 h-3" />
                      )}
                      {c.changePct >= 0 ? `+${c.changePct}%` : `${c.changePct}%`} {t('admin:overview.filters.vsPrevPeriod')}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 leading-snug">{c.desc}</p>
              </div>
              <div className={`p-2 rounded-xl border shrink-0 ${c.iconBgClass}`}>{c.icon}</div>
            </div>

            <div className="pt-2 border-t border-slate-100 flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {c.pills.map((p, idx) => (
                  <span
                    key={idx}
                    className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${toneClass(p.tone)}`}
                  >
                    {p.label}
                  </span>
                ))}
              </div>
              <ArrowUpRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );

  const hasExtraFilter = Boolean(city.trim() || pincode.trim() || portal !== 'all');

  if (overviewQ.isLoading) {
    return (
      <Card className="p-4 border border-slate-200/80 space-y-3">
        <div className="h-5 w-72 rounded bg-slate-200 animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <div key={i} className="h-32 rounded-2xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      </Card>
    );
  }

  if (overviewQ.isError || !k) {
    return (
      <Card className="p-5 border border-rose-200 bg-rose-50/70 flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs font-bold text-rose-800">{t('admin:overview.filters.loadError')}</div>
        <Button size="sm" variant="outline" onClick={() => void overviewQ.refetch()}>
          <RefreshCcw className="w-3.5 h-3.5" /> {t('admin:overview.filters.retryLoad')}
        </Button>
      </Card>
    );
  }

  const sectionA: KpiCardDef[] = [
    {
      id: 'total-customers',
      title: t('admin:overview.businessKpis.totalCustomers.title'),
      value: num(k.totalCustomers?.value),
      desc: t('admin:overview.businessKpis.totalCustomers.desc'),
      icon: <Users className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-blue-50 text-blue-700 border-blue-200/70',
      changePct: k.totalCustomers?.changePct,
      pills: [
        {
          label: `${t('admin:overview.businessKpis.totalCustomers.inactive')}: ${num(k.totalCustomers?.inactive)}`,
          tone: k.totalCustomers?.inactive > 0 ? 'rose' : 'slate',
        },
        ...(k.totalCustomers?.periodRegistrations !== null && k.totalCustomers?.periodRegistrations !== undefined
          ? [
              {
                label: `${t('admin:overview.businessKpis.totalCustomers.newInPeriod')}: ${num(k.totalCustomers.periodRegistrations)}`,
                tone: 'blue' as const,
              },
            ]
          : []),
      ],
      onClick: () => openKpiDrilldown('total-customers'),
    },
    {
      id: 'active-customers',
      title: t('admin:overview.businessKpis.activeCustomers.title'),
      value: num(k.activeCustomers?.value),
      desc: t('admin:overview.businessKpis.activeCustomers.desc'),
      icon: <UserCheck className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      pills: [
        {
          label: `${k.activeCustomers?.activePct ?? 0}% ${t('admin:overview.businessKpis.activeCustomers.ofTotal')}`,
          tone: 'green',
        },
      ],
      onClick: () => openKpiDrilldown('active-customers'),
    },
    {
      id: 'total-retailers',
      title: t('admin:overview.businessKpis.totalRetailers.title'),
      value: num(k.totalRetailers?.value),
      desc: t('admin:overview.businessKpis.totalRetailers.desc'),
      icon: <Store className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-sky-50 text-sky-700 border-sky-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalRetailers.approved')}: ${num(k.totalRetailers?.approved)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalRetailers.pending')}: ${num(k.totalRetailers?.pending)}`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.totalRetailers.rejected')}: ${num(k.totalRetailers?.rejected)}`, tone: 'rose' },
      ],
      onClick: () => openKpiDrilldown('total-retailers'),
    },
    {
      id: 'active-retailers',
      title: t('admin:overview.businessKpis.activeRetailers.title'),
      value: num(k.activeRetailers?.value),
      desc: t('admin:overview.businessKpis.activeRetailers.desc'),
      icon: <CheckCircle2 className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      pills: [
        {
          label: `${k.activeRetailers?.activePct ?? 0}% ${t('admin:overview.businessKpis.activeRetailers.ofRegistered')}`,
          tone: 'green',
        },
      ],
      onClick: () => openKpiDrilldown('active-retailers'),
    },
    {
      id: 'total-wholesalers',
      title: t('admin:overview.businessKpis.totalWholesalers.title'),
      value: num(k.totalWholesalers?.value),
      desc: t('admin:overview.businessKpis.totalWholesalers.desc'),
      icon: <Warehouse className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalWholesalers.approved')}: ${num(k.totalWholesalers?.approved)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalWholesalers.pending')}: ${num(k.totalWholesalers?.pending)}`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.totalWholesalers.rejected')}: ${num(k.totalWholesalers?.rejected)}`, tone: 'rose' },
      ],
      onClick: () => openKpiDrilldown('total-wholesalers'),
    },
    {
      id: 'active-wholesalers',
      title: t('admin:overview.businessKpis.activeWholesalers.title'),
      value: num(k.activeWholesalers?.value),
      desc: t('admin:overview.businessKpis.activeWholesalers.desc'),
      icon: <ShieldCheck className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      pills: [
        {
          label: `${k.activeWholesalers?.activePct ?? 0}% ${t('admin:overview.businessKpis.activeWholesalers.ofRegistered')}`,
          tone: 'green',
        },
      ],
      onClick: () => openKpiDrilldown('active-wholesalers'),
    },
  ];

  const b2cStatus = k.totalB2cOrders?.statusBreakdown || {};
  const b2bStatus = k.totalB2bOrders?.statusBreakdown || {};
  const sectionB: KpiCardDef[] = [
    {
      id: 'total-products',
      title: t('admin:overview.businessKpis.totalProducts.title'),
      value: num(k.totalProducts?.value),
      desc: t('admin:overview.businessKpis.totalProducts.desc'),
      icon: <Package className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-yellow',
      iconBgClass: 'bg-amber-50 text-amber-700 border-amber-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalProducts.retailListings')}: ${num(k.totalProducts?.retailListings)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.totalProducts.wholesaleListings')}: ${num(k.totalProducts?.wholesaleListings)}`, tone: 'slate' },
        { label: `${t('admin:overview.businessKpis.totalProducts.active')}: ${num(k.totalProducts?.activeListings)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalProducts.pending')}: ${num(k.totalProducts?.pendingApproval)}`, tone: 'amber' },
      ],
      onClick: () => openKpiDrilldown('total-products'),
    },
    {
      id: 'total-b2c-orders',
      title: t('admin:overview.businessKpis.totalB2cOrders.title'),
      value: num(k.totalB2cOrders?.value),
      desc: t('admin:overview.businessKpis.totalB2cOrders.desc'),
      icon: <ShoppingBag className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      changePct: k.totalB2cOrders?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.totalB2cOrders.pending')}: ${num((b2cStatus.placed || 0) + (b2cStatus.pending || 0))}`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.totalB2cOrders.delivered')}: ${num((b2cStatus.delivered || 0) + (b2cStatus.completed || 0))}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalB2cOrders.cancelled')}: ${num(b2cStatus.cancelled || 0)}`, tone: 'rose' },
      ],
      onClick: () => openKpiDrilldown('total-b2c-orders'),
    },
    {
      id: 'total-b2b-orders',
      title: t('admin:overview.businessKpis.totalB2bOrders.title'),
      value: num(k.totalB2bOrders?.value),
      desc: t('admin:overview.businessKpis.totalB2bOrders.desc'),
      icon: <Building2 className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-blue-50 text-blue-700 border-blue-200/70',
      changePct: k.totalB2bOrders?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.totalB2bOrders.poCount')}: ${num(k.totalB2bOrders?.purchaseOrdersCount)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.totalB2bOrders.pending')}: ${num((b2bStatus.placed || 0) + (b2bStatus.pending || 0))}`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.totalB2bOrders.delivered')}: ${num((b2bStatus.delivered || 0) + (b2bStatus.completed || 0))}`, tone: 'green' },
      ],
      onClick: () => openKpiDrilldown('total-b2b-orders'),
    },
  ];

  const sectionC: KpiCardDef[] = [
    {
      id: 'total-revenue',
      title: t('admin:overview.businessKpis.totalRevenue.title'),
      value: formatINR(k.totalRevenue?.valuePaise),
      desc: t('admin:overview.businessKpis.totalRevenue.desc'),
      icon: <TrendingUp className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-blue-50 text-blue-700 border-blue-200/70',
      changePct: k.totalRevenue?.changePct,
      pills: [
        {
          label: `${num(k.totalRevenue?.commissionCount)} ${t('admin:overview.businessKpis.totalRevenue.recognizedEntries')}`,
          tone: 'blue',
        },
      ],
      onClick: () => openKpiDrilldown('total-revenue'),
    },
    {
      id: 'gmv',
      title: t('admin:overview.businessKpis.gmv.title'),
      value: formatINR(k.gmv?.valuePaise),
      desc: t('admin:overview.businessKpis.gmv.desc'),
      icon: <IndianRupee className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      changePct: k.gmv?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.gmv.b2c')}: ${formatINR(k.gmv?.b2cGmvPaise)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.gmv.b2b')}: ${formatINR(k.gmv?.b2bGmvPaise)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.gmv.discounts')}: ${formatINR(k.gmv?.discountsPaise)}`, tone: 'slate' },
      ],
      onClick: () => openKpiDrilldown('gmv'),
    },
    {
      id: 'platform-commission',
      title: t('admin:overview.businessKpis.platformCommission.title'),
      value: formatINR(k.platformCommission?.valuePaise),
      desc: t('admin:overview.businessKpis.platformCommission.desc'),
      icon: <BadgeIndianRupee className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/70',
      changePct: k.platformCommission?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.platformCommission.b2c')}: ${formatINR(k.platformCommission?.b2cCommissionPaise)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.platformCommission.b2b')}: ${formatINR(k.platformCommission?.b2bCommissionPaise)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.platformCommission.reversed')}: ${formatINR(k.platformCommission?.reversedCommissionPaise)}`, tone: 'rose' },
      ],
      onClick: () => openKpiDrilldown('platform-commission'),
    },
  ];

  const sectionD: KpiCardDef[] = [
    {
      id: 'total-payout',
      title: t('admin:overview.businessKpis.totalPayout.title'),
      value: formatINR(k.totalPayout?.valuePaise),
      desc: t('admin:overview.businessKpis.totalPayout.desc'),
      icon: <Wallet className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      changePct: k.totalPayout?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.totalPayout.retailers')}: ${formatINR(k.totalPayout?.retailerPayoutPaise)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalPayout.wholesalers')}: ${formatINR(k.totalPayout?.wholesalerPayoutPaise)}`, tone: 'blue' },
        { label: `${num(k.totalPayout?.completedCount)} ${t('admin:overview.businessKpis.totalPayout.batches')}`, tone: 'slate' },
      ],
      onClick: () => openKpiDrilldown('total-payout'),
    },
    {
      id: 'pending-settlements',
      title: t('admin:overview.businessKpis.pendingSettlements.title'),
      value: formatINR(k.pendingSettlements?.valuePaise),
      desc: t('admin:overview.businessKpis.pendingSettlements.desc'),
      icon: <Clock className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-yellow',
      iconBgClass: 'bg-amber-50 text-amber-800 border-amber-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.pendingSettlements.pending')}: ${num(k.pendingSettlements?.pendingCount)}`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.pendingSettlements.processing')}: ${num(k.pendingSettlements?.processingCount)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.pendingSettlements.failed')}: ${num(k.pendingSettlements?.failedCount)}`, tone: 'rose' },
      ],
      onClick: () => openKpiDrilldown('pending-settlements'),
    },
    {
      id: 'refunds',
      title: t('admin:overview.businessKpis.refunds.title'),
      value: formatINR(k.refunds?.valuePaise),
      desc: t('admin:overview.businessKpis.refunds.desc'),
      icon: <RotateCcw className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-rose',
      iconBgClass: 'bg-rose-50 text-rose-700 border-rose-200/70',
      changePct: k.refunds?.changePct,
      pills: [
        { label: `${t('admin:overview.businessKpis.refunds.pendingAmt')}: ${formatINR(k.refunds?.pendingAmountPaise)} (${num(k.refunds?.pendingCount)})`, tone: 'amber' },
        { label: `${t('admin:overview.businessKpis.refunds.b2c')}: ${formatINR(k.refunds?.b2cRefundPaise)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.refunds.b2b')}: ${formatINR(k.refunds?.b2bRefundPaise)}`, tone: 'slate' },
      ],
      onClick: () => openKpiDrilldown('refunds'),
    },
  ];

  const sectionE: KpiCardDef[] = [
    {
      id: 'total-credit-issued',
      title: t('admin:overview.businessKpis.totalCreditIssued.title'),
      value: formatINR(k.totalCreditIssued?.valuePaise),
      desc: t('admin:overview.businessKpis.totalCreditIssued.desc'),
      icon: <Landmark className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-blue',
      iconBgClass: 'bg-indigo-50 text-indigo-700 border-indigo-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalCreditIssued.khata')}: ${formatINR(k.totalCreditIssued?.retailerCustomerCreditPaise)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.totalCreditIssued.supplier')}: ${formatINR(k.totalCreditIssued?.wholesalerRetailerCreditPaise)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalCreditIssued.lender')}: ${formatINR(k.totalCreditIssued?.lenderCreditPaise)}`, tone: 'slate' },
      ],
      onClick: () => openKpiDrilldown('total-credit-issued'),
    },
    {
      id: 'total-credit-outstanding',
      title: t('admin:overview.businessKpis.totalCreditOutstanding.title'),
      value: formatINR(k.totalCreditOutstanding?.valuePaise),
      desc: t('admin:overview.businessKpis.totalCreditOutstanding.desc'),
      icon: <CreditCard className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-rose',
      iconBgClass: 'bg-rose-50 text-rose-700 border-rose-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalCreditOutstanding.overdue')}: ${formatINR(k.totalCreditOutstanding?.overduePaise)}`, tone: 'rose' },
        { label: `${t('admin:overview.businessKpis.totalCreditOutstanding.onTrack')}: ${formatINR(k.totalCreditOutstanding?.nonOverduePaise)}`, tone: 'green' },
      ],
      onClick: () => openKpiDrilldown('total-credit-outstanding', { overdueOnly: 'true' }),
    },
    {
      id: 'total-active-credit-accounts',
      title: t('admin:overview.businessKpis.totalActiveCreditAccounts.title'),
      value: num(k.totalActiveCreditAccounts?.value),
      desc: t('admin:overview.businessKpis.totalActiveCreditAccounts.desc'),
      icon: <Activity className="w-4 h-4" />,
      accentBarClass: 'rh-fade-bar-green',
      iconBgClass: 'bg-emerald-50 text-emerald-700 border-emerald-200/70',
      pills: [
        { label: `${t('admin:overview.businessKpis.totalActiveCreditAccounts.khata')}: ${num(k.totalActiveCreditAccounts?.retailerCreditActive)}`, tone: 'blue' },
        { label: `${t('admin:overview.businessKpis.totalActiveCreditAccounts.supplier')}: ${num(k.totalActiveCreditAccounts?.supplierCreditActive)}`, tone: 'green' },
        { label: `${t('admin:overview.businessKpis.totalActiveCreditAccounts.lender')}: ${num(k.totalActiveCreditAccounts?.lenderCreditActive)}`, tone: 'slate' },
      ],
      onClick: () => openKpiDrilldown('active-credit-accounts'),
    },
  ];

  return (
    <Card className="p-4 sm:p-5 border border-slate-200/80 shadow-xs space-y-5 bg-linear-to-br from-white via-sky-50/30 to-amber-50/20">
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200/70">
        <div>
          <h3 className="text-base font-black text-slate-900 tracking-tight">{t('admin:overview.businessHeader')}</h3>
          <p className="text-xs text-slate-500">{t('admin:overview.businessSubtitle')}</p>
        </div>

        {/* City, Pincode, Portal filter bar */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={t('admin:overview.filters.cityPlaceholder')}
              className="w-32 outline-none bg-transparent text-slate-800 placeholder:text-slate-400"
            />
          </div>
          <input
            value={pincode}
            onChange={(e) => setPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            placeholder={t('admin:overview.filters.pincodePlaceholder')}
            maxLength={6}
            className="w-32 px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs outline-none text-slate-800 placeholder:text-slate-400"
          />
          <select
            value={portal}
            onChange={(e) => setPortal(e.target.value as 'all' | 'b2c' | 'b2b')}
            className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-700 outline-none"
          >
            <option value="all">{t('admin:overview.filters.portalAll')}</option>
            <option value="b2c">{t('admin:overview.filters.portalB2c')}</option>
            <option value="b2b">{t('admin:overview.filters.portalB2b')}</option>
          </select>
          {hasExtraFilter && (
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setCity('');
                setPincode('');
                setPortal('all');
              }}
            >
              {t('admin:overview.filters.clearFilters')}
            </Button>
          )}
        </div>
      </div>

      {renderSection(
        t('admin:overview.businessSections.participants'),
        isHindi ? 'पंजीकृत ग्राहक, किराना दुकानदार और थोक विक्रेता' : 'Customers, Kirana Retailers & Wholesale Suppliers',
        sectionA,
        'lg:grid-cols-3'
      )}
      {renderSection(
        t('admin:overview.businessSections.productsOrders'),
        isHindi ? 'विशिष्ट मास्टर उत्पाद और चैनल ऑर्डर वॉल्यूम' : 'Deduplicated Master Catalogue & Channel Order Volumes',
        sectionB,
        'lg:grid-cols-3'
      )}
      {renderSection(
        t('admin:overview.businessSections.revenueCommission'),
        isHindi ? 'सख्त लेखांकन विभाजन: शुद्ध राजस्व बनाम GMV बनाम कमीशन' : 'Strict Accounting Separation: Revenue vs GMV vs Commission',
        sectionC,
        'lg:grid-cols-3'
      )}
      {renderSection(
        t('admin:overview.businessSections.payoutsRefunds'),
        isHindi ? 'विक्रेता सेटलमेंट, लंबित बैच और मिलान किए गए रिफंड' : 'Seller Settlements, Pending Batches & Reconciled Refunds',
        sectionD,
        'lg:grid-cols-3'
      )}
      {renderSection(
        t('admin:overview.businessSections.creditLending'),
        isHindi ? 'रिटेल खाता, सप्लायर ट्रेड क्रेडिट और विनियमित ऋणदाता' : 'Retail Khata, Supplier Trade Credit & Regulated Lenders',
        sectionE,
        'lg:grid-cols-3'
      )}
    </Card>
  );
}
