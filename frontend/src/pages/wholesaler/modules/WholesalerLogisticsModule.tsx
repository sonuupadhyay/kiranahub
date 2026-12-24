import React, { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Loader2,
  MapPin,
  PackageCheck,
  RefreshCw,
  Search,
  Settings,
  Truck,
  Warehouse,
  X,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';

export type LogisticsSubmenuMode =
  | 'logistics_dashboard'
  | 'logistics_all'
  | 'logistics_pending'
  | 'logistics_warehouse'
  | 'logistics_assign'
  | 'logistics_transport'
  | 'logistics_charges'
  | 'logistics_ready'
  | 'logistics_dispatch'
  | 'logistics_dispatched'
  | 'logistics_tracking'
  | 'logistics_in_transit'
  | 'logistics_delivered'
  | 'logistics_partial'
  | 'logistics_failed'
  | 'logistics_confirm'
  | 'logistics_pod'
  | 'logistics_history'
  | 'logistics_settings';

const SUBMENU_TABS: Array<{ id: LogisticsSubmenuMode; en: string; hi: string }> = [
  { id: 'logistics_dashboard', en: 'Logistics Dashboard', hi: 'लॉजिस्टिक्स डैशबोर्ड' },
  { id: 'logistics_all', en: 'All Deliveries', hi: 'सभी डिलीवरी' },
  { id: 'logistics_pending', en: 'Pending Assignment', hi: 'असाइनमेंट लंबित' },
  { id: 'logistics_warehouse', en: 'Warehouse Selection', hi: 'गोदाम चयन' },
  { id: 'logistics_assign', en: 'Delivery Assignment', hi: 'डिलीवरी असाइनमेंट' },
  { id: 'logistics_transport', en: 'Transport Details', hi: 'ट्रांसपोर्ट विवरण' },
  { id: 'logistics_charges', en: 'Delivery Charges', hi: 'डिलीवरी शुल्क' },
  { id: 'logistics_ready', en: 'Ready for Dispatch', hi: 'डिस्पैच तैयार' },
  { id: 'logistics_dispatch', en: 'Dispatch Management', hi: 'डिस्पैच प्रबंधन' },
  { id: 'logistics_dispatched', en: 'Dispatched', hi: 'डिस्पैच' },
  { id: 'logistics_tracking', en: 'Tracking', hi: 'ट्रैकिंग' },
  { id: 'logistics_in_transit', en: 'In Transit', hi: 'रास्ते में' },
  { id: 'logistics_delivered', en: 'Delivered', hi: 'डिलीवर' },
  { id: 'logistics_partial', en: 'Partially Delivered', hi: 'आंशिक डिलीवरी' },
  { id: 'logistics_failed', en: 'Failed / Exceptions', hi: 'विफल डिलीवरी' },
  { id: 'logistics_confirm', en: 'Delivery Confirmation', hi: 'डिलीवरी पुष्टि' },
  { id: 'logistics_pod', en: 'Proof of Delivery', hi: 'डिलीवरी प्रमाण' },
  { id: 'logistics_history', en: 'Delivery History', hi: 'डिलीवरी इतिहास' },
  { id: 'logistics_settings', en: 'Logistics Settings', hi: 'लॉजिस्टिक्स सेटिंग्स' },
];

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: string | Date): string {
  if (!d) return '—';
  const dt = new Date(d);
  return Number.isNaN(dt.getTime()) ? '—' : dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

interface DispatchRow {
  _id: string;
  dispatchId: string;
  orderId: string;
  orderNumber: string;
  retailerName: string;
  retailerMobile: string;
  warehouseName?: string;
  transportType: string;
  transportProvider?: string;
  vehicleNumber?: string;
  driverName?: string;
  trackingId?: string;
  challanId?: string;
  challanNumber?: string;
  status: string;
  packageCount: number;
  totalWeightKg: number;
  deliveryChargePaise: number;
  dispatchedAt?: string;
  deliveredAt?: string;
  proofs?: Array<{ proofId: string; documentType: string; fileUrl: string }>;
  exceptions?: Array<{ exceptionId: string; reason: string; timestamp: string }>;
}

export function WholesalerLogisticsModule({
  mode = 'logistics_dashboard',
  onNavigateTab,
  notify,
}: {
  mode?: LogisticsSubmenuMode;
  onNavigateTab?: (nextTab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const L = (en: string, hi: string) => (isHindi ? hi : en);
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [selectedDispatchId, setSelectedDispatchId] = useState<string | null>(null);
  const [assignModalOrder, setAssignModalOrder] = useState<{ _id: string; orderNumber: string } | null>(null);
  const [assignForm, setAssignForm] = useState({ warehouseId: '', deliveryPartnerId: '', transportType: 'own_fleet' as 'own_fleet' | 'delivery_partner' | 'third_party_courier' | 'buyer_pickup', transportProvider: '', vehicleNumber: '', driverName: '', driverContact: '', lrNumber: '', packageCount: '1', totalWeightKg: '25' });
  const [ruleForm, setRuleForm] = useState({ ruleName: '', ruleType: 'fixed' as 'fixed' | 'distance' | 'weight' | 'pincode' | 'order_value', baseChargeInr: '150', freeAboveInr: '15000', pincode: '' });
  const [trackForm, setTrackForm] = useState({ eventType: 'in_transit' as 'picked_up' | 'in_transit' | 'reached_hub' | 'out_for_delivery' | 'delivery_attempted', location: '', remarks: '' });
  const [confirmForm, setConfirmForm] = useState({ receiverName: '', receiverContact: '', otpVerified: true, remarks: '' });
  const [podForm, setPodForm] = useState({ fileUrl: '', documentType: 'photo' as 'photo' | 'signature' | 'acknowledgement' });
  const [excForm, setExcForm] = useState({ reason: '', action: 'mark_failed' as 'mark_failed' | 'reschedule' | 'return_to_warehouse' });
  const [cfgForm, setCfgForm] = useState({ dispatchCutoffHour: '17', estimatedDaysDefault: '2', requireProofOfDelivery: true, allowPartialDelivery: true, chargePolicy: 'first_dispatch' as 'first_dispatch' | 'pro_rata_partial' | 'every_dispatch' });

  const statusParam = useMemo(() => {
    if (mode === 'logistics_pending') return 'pending_assignment';
    if (mode === 'logistics_ready') return 'assigned';
    if (mode === 'logistics_dispatched') return 'dispatched';
    if (mode === 'logistics_in_transit') return 'in_transit';
    if (mode === 'logistics_delivered') return 'delivered';
    if (mode === 'logistics_partial') return 'partially_delivered';
    if (mode === 'logistics_failed') return 'exceptions';
    return 'all';
  }, [mode]);

  const { data: dashData, isLoading, refetch } = useQuery({
    queryKey: ['ws-logistics', statusParam, warehouseFilter, search, fromDate, toDate],
    queryFn: async () => {
      const params: Record<string, string> = { status: statusParam };
      if (warehouseFilter) params.warehouseId = warehouseFilter;
      if (search.trim()) params.search = search.trim();
      if (fromDate) params.from = fromDate;
      if (toDate) params.to = toDate;
      return (await api.get('/wholesalers/logistics/dashboard', { params })).data.data;
    },
    refetchInterval: 20_000,
  });

  const { data: warehousesList = [] } = useQuery({
    queryKey: ['ws-logistics', 'warehouses'],
    queryFn: async () => (await api.get('/wholesalers/logistics/warehouses')).data.data,
    enabled: ['logistics_warehouse', 'logistics_assign'].includes(mode),
  });

  const { data: chargeRules = [], refetch: refetchRules } = useQuery({
    queryKey: ['ws-logistics', 'charge-rules'],
    queryFn: async () => (await api.get('/wholesalers/logistics/charges')).data.data,
    enabled: mode === 'logistics_charges',
  });

  const { data: detailData, isLoading: detailLoading } = useQuery({
    queryKey: ['ws-logistics', 'detail', selectedDispatchId],
    queryFn: async () => (await api.get(`/wholesalers/logistics/deliveries/${selectedDispatchId}`)).data.data,
    enabled: !!selectedDispatchId,
  });

  React.useEffect(() => {
    if (!dashData?.settings) return;
    const s = dashData.settings;
    setCfgForm({
      dispatchCutoffHour: String(s.dispatchCutoffHour ?? 17),
      estimatedDaysDefault: String(s.estimatedDaysDefault ?? 2),
      requireProofOfDelivery: Boolean(s.requireProofOfDelivery ?? true),
      allowPartialDelivery: Boolean(s.allowPartialDelivery ?? true),
      chargePolicy: s.chargePolicy || 'first_dispatch',
    });
  }, [dashData?.settings?._id]);

  const invalidateAll = () => {
    qc.invalidateQueries({ queryKey: ['ws-logistics'] });
    qc.invalidateQueries({ queryKey: ['ws-deliveries'] });
    qc.invalidateQueries({ queryKey: ['ws-b2b-orders'] });
    qc.invalidateQueries({ queryKey: ['ws-invoices'] });
  };

  const downloadBlob = async (url: string, filename: string) => {
    try {
      const res = await api.get(url, { responseType: 'blob' });
      const blobUrl = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(blobUrl);
    } catch {
      notify(L('Download failed', 'डाउनलोड विफल'));
    }
  };

  const k = dashData?.kpis;
  const kpiCards = useMemo(() => {
    if (!k) return [];
    return [
      { id: 'tot', label: L('Total Deliveries', 'कुल डिलीवरी'), val: String(k.totalDeliveries), tab: 'logistics_all' as LogisticsSubmenuMode, tone: 'from-blue-50 to-indigo-50 border-blue-200 text-blue-900' },
      { id: 'tod', label: L("Today's Deliveries", 'आज की डिलीवरी'), val: String(k.todaysDeliveries), tab: 'logistics_all' as LogisticsSubmenuMode, tone: 'from-sky-50 to-cyan-50 border-sky-200 text-sky-900' },
      { id: 'pend', label: L('Pending Assignments', 'लंबित असाइनमेंट'), val: String(k.pendingAssignments), tab: 'logistics_pending' as LogisticsSubmenuMode, tone: 'from-amber-50 to-yellow-50 border-amber-200 text-amber-900' },
      { id: 'ready', label: L('Ready for Dispatch', 'डिस्पैच तैयार'), val: String(k.readyForDispatch), tab: 'logistics_ready' as LogisticsSubmenuMode, tone: 'from-cyan-50 to-teal-50 border-cyan-200 text-cyan-900' },
      { id: 'disp', label: L('Dispatched', 'डिस्पैच'), val: String(k.dispatched), tab: 'logistics_dispatched' as LogisticsSubmenuMode, tone: 'from-indigo-50 to-blue-50 border-indigo-200 text-indigo-900' },
      { id: 'tr', label: L('In Transit', 'रास्ते में'), val: String(k.inTransit), tab: 'logistics_in_transit' as LogisticsSubmenuMode, tone: 'from-violet-50 to-purple-50 border-violet-200 text-violet-900' },
      { id: 'del', label: L('Delivered', 'डिलीवर'), val: String(k.delivered), tab: 'logistics_delivered' as LogisticsSubmenuMode, tone: 'from-emerald-50 to-green-50 border-emerald-200 text-emerald-900' },
      { id: 'part', label: L('Partially Delivered', 'आंशिक डिलीवरी'), val: String(k.partiallyDelivered), tab: 'logistics_partial' as LogisticsSubmenuMode, tone: 'from-teal-50 to-emerald-50 border-teal-200 text-teal-900' },
      { id: 'fail', label: L('Failed / Exceptions', 'विफल / अपवाद'), val: String(k.failedDeliveries), tab: 'logistics_failed' as LogisticsSubmenuMode, tone: 'from-rose-50 to-red-50 border-rose-200 text-rose-900' },
      { id: 'chg', label: L('Total Delivery Charges', 'कुल डिलीवरी शुल्क'), val: fmtInr(k.totalDeliveryChargesPaise), tab: 'logistics_charges' as LogisticsSubmenuMode, tone: 'from-slate-50 to-gray-100 border-slate-200 text-slate-900' },
      { id: 'avg', label: L('Avg Delivery Time', 'औसत डिलीवरी समय'), val: `${k.avgDeliveryHours}h`, tab: 'logistics_history' as LogisticsSubmenuMode, tone: 'from-blue-50 to-sky-50 border-blue-200 text-blue-900' },
    ];
  }, [k, isHindi]);

  const dispatches: DispatchRow[] = dashData?.dispatches || [];
  const pendingOrders: Array<{ _id: string; orderNumber: string; totalPaise: number; deliveryAddress?: { city?: string; pincode?: string }; buyerId?: { fullName?: string; mobile?: string } }> = dashData?.pendingOrders || [];

  return (
    <div className="space-y-5">
      {/* 19 Submenu Navigation Bar */}
      <div className="bg-white/90 backdrop-blur rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((t) => (
            <button
              key={t.id}
              onClick={() => onNavigateTab?.(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                mode === t.id ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {L(t.en, t.hi)}
            </button>
          ))}
        </div>
      </div>

      {/* 11 Live KPIs */}
      {kpiCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {kpiCards.map((c) => (
            <button key={c.id} onClick={() => onNavigateTab?.(c.tab)} className={`text-left p-3.5 rounded-2xl border bg-gradient-to-br ${c.tone} hover:shadow-md transition-all`}>
              <div className="text-[11px] font-semibold opacity-80 truncate">{c.label}</div>
              <div className="text-lg font-extrabold mt-1">{c.val}</div>
            </button>
          ))}
        </div>
      )}

      {/* WAREHOUSE SELECTION */}
      {mode === 'logistics_warehouse' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><Warehouse className="w-4 h-4 text-blue-600" /> {L('Eligible Fulfillment Warehouses & Stock Coverage', 'पात्र गोदाम व स्टॉक उपलब्धता')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            {warehousesList.map((wh: { _id: string; name: string; address: string; pincode: string; availableStockUnits: number; activeBatchCount: number; serviceablePincodes?: string[] }) => (
              <div key={wh._id} className="p-4 rounded-2xl bg-slate-50 border space-y-1">
                <div className="font-extrabold text-sm text-slate-900">{wh.name}</div>
                <div className="text-slate-600">{wh.address} · {wh.pincode}</div>
                <div className="font-bold text-emerald-700">{L('Available Stock', 'उपलब्ध स्टॉक')}: {wh.availableStockUnits} units · {wh.activeBatchCount} batches</div>
                <div className="text-[11px] text-slate-500">PINs: {(wh.serviceablePincodes || [wh.pincode]).join(', ')}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DELIVERY CHARGES CONFIGURATION */}
      {mode === 'logistics_charges' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4 text-xs">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><IndianRupee className="w-4 h-4 text-blue-600" /> {L('Configurable Delivery Charge Rules', 'डिलीवरी शुल्क नियम')}</h3>
          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2">
            <input value={ruleForm.ruleName} onChange={(e) => setRuleForm({ ...ruleForm, ruleName: e.target.value })} placeholder={L('Rule Name', 'नियम नाम')} className="col-span-2 px-3 py-2 rounded-xl border" />
            <select value={ruleForm.ruleType} onChange={(e) => setRuleForm({ ...ruleForm, ruleType: e.target.value as typeof ruleForm.ruleType })} className="px-3 py-2 rounded-xl border bg-white">
              <option value="fixed">Fixed Charge</option>
              <option value="pincode">PIN Code Rule</option>
              <option value="weight">Weight-Based</option>
              <option value="distance">Distance-Based</option>
              <option value="order_value">Order Value</option>
            </select>
            <input type="number" value={ruleForm.baseChargeInr} onChange={(e) => setRuleForm({ ...ruleForm, baseChargeInr: e.target.value })} placeholder="Base ₹" className="px-3 py-2 rounded-xl border" />
            <input type="number" value={ruleForm.freeAboveInr} onChange={(e) => setRuleForm({ ...ruleForm, freeAboveInr: e.target.value })} placeholder="Free ≥ ₹" className="px-3 py-2 rounded-xl border" />
            <button
              onClick={async () => {
                await api.post('/wholesalers/logistics/charges/rules', {
                  ruleName: ruleForm.ruleName || `Rule ${Date.now()}`,
                  ruleType: ruleForm.ruleType,
                  baseChargePaise: Math.round(Number(ruleForm.baseChargeInr || 0) * 100),
                  freeAbovePaise: Math.round(Number(ruleForm.freeAboveInr || 0) * 100),
                  pincode: ruleForm.pincode || undefined,
                });
                setRuleForm({ ...ruleForm, ruleName: '' });
                refetchRules();
                notify(L('Delivery charge rule added', 'शुल्क नियम जोड़ा गया'));
              }}
              className="px-3 py-2 rounded-xl bg-blue-600 text-white font-bold"
            >
              {L('Add Rule', 'नियम जोड़ें')}
            </button>
          </div>
          <div className="space-y-1.5">
            {chargeRules.map((r: { _id: string; ruleName: string; ruleType: string; baseChargePaise: number; freeAbovePaise: number }) => (
              <div key={r._id} className="p-2.5 rounded-xl bg-slate-50 border flex justify-between">
                <span><b>{r.ruleName}</b> ({r.ruleType})</span>
                <span>Base <b>{fmtInr(r.baseChargePaise)}</b> · Free ≥ {fmtInr(r.freeAbovePaise)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* LOGISTICS SETTINGS */}
      {mode === 'logistics_settings' && (
        <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-3 text-xs max-w-2xl">
          <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2"><Settings className="w-4 h-4 text-blue-600" /> {L('Wholesaler Logistics & Split-Delivery Policy', 'लॉजिस्टिक्स व आंशिक डिलीवरी नीति')}</h3>
          <div className="grid grid-cols-2 gap-3">
            <div><label className="font-bold block mb-1">{L('Dispatch Cut-Off Hour (0-23)', 'डिस्पैच कटऑफ समय')}</label><input type="number" value={cfgForm.dispatchCutoffHour} onChange={(e) => setCfgForm({ ...cfgForm, dispatchCutoffHour: e.target.value })} className="w-full px-3 py-2 rounded-xl border" /></div>
            <div><label className="font-bold block mb-1">{L('Partial Dispatch Charge Policy', 'आंशिक डिस्पैच शुल्क नियम')}</label><select value={cfgForm.chargePolicy} onChange={(e) => setCfgForm({ ...cfgForm, chargePolicy: e.target.value as typeof cfgForm.chargePolicy })} className="w-full px-3 py-2 rounded-xl border bg-white"><option value="first_dispatch">First Dispatch Only</option><option value="pro_rata_partial">Pro-Rata Split</option><option value="every_dispatch">Per Dispatch</option></select></div>
          </div>
          <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={cfgForm.requireProofOfDelivery} onChange={(e) => setCfgForm({ ...cfgForm, requireProofOfDelivery: e.target.checked })} /> {L('Require Proof of Delivery on Completion', 'डिलीवरी पूर्ण होने पर POD अनिवार्य')}</label>
          <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={cfgForm.allowPartialDelivery} onChange={(e) => setCfgForm({ ...cfgForm, allowPartialDelivery: e.target.checked })} /> {L('Allow Split & Partial Deliveries per Order', 'प्रति ऑर्डर आंशिक डिलीवरी अनुमति')}</label>
          <button
            onClick={async () => {
              await api.patch('/wholesalers/logistics/settings', {
                dispatchCutoffHour: Number(cfgForm.dispatchCutoffHour || 17),
                estimatedDaysDefault: Number(cfgForm.estimatedDaysDefault || 2),
                requireProofOfDelivery: cfgForm.requireProofOfDelivery,
                allowPartialDelivery: cfgForm.allowPartialDelivery,
                chargePolicy: cfgForm.chargePolicy,
              });
              invalidateAll();
              notify(L('Logistics settings saved', 'लॉजिस्टिक्स सेटिंग्स सहेजी गईं'));
            }}
            className="px-4 py-2 rounded-xl bg-blue-600 text-white font-bold"
          >
            {L('Save Settings', 'सेटिंग्स सहेजें')}
          </button>
        </div>
      )}

      {/* PENDING ASSIGNMENT QUEUE */}
      {['logistics_pending', 'logistics_assign', 'logistics_dashboard'].includes(mode) && pendingOrders.length > 0 && (
        <div className="bg-white rounded-2xl border border-amber-200 p-4 space-y-2.5 text-xs">
          <h3 className="text-sm font-extrabold text-amber-900 flex items-center gap-2"><PackageCheck className="w-4 h-4 text-amber-600" /> {L('Orders Awaiting Logistics Assignment / Next Split Dispatch', 'लॉजिस्टिक्स असाइनमेंट प्रतीक्षारत ऑर्डर')}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {pendingOrders.map((po) => (
              <div key={po._id} className="p-3 rounded-xl bg-amber-50/60 border border-amber-200 flex justify-between items-center gap-2">
                <div>
                  <b>{po.orderNumber}</b> · {po.buyerId?.fullName || 'Retailer'} · {fmtInr(po.totalPaise)}
                  <div className="text-[11px] text-slate-600">{po.deliveryAddress?.city || 'Bhopal'} - {po.deliveryAddress?.pincode}</div>
                </div>
                <button
                  onClick={() => {
                    setAssignModalOrder(po);
                    setAssignForm({
                      warehouseId: dashData?.warehouses?.[0]?._id || '',
                      deliveryPartnerId: dashData?.deliveryPartners?.[0]?._id || '',
                      transportType: 'own_fleet',
                      transportProvider: 'Own Wholesale Fleet',
                      vehicleNumber: '',
                      driverName: '',
                      driverContact: '',
                      lrNumber: '',
                      packageCount: '1',
                      totalWeightKg: '25',
                    });
                  }}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-bold whitespace-nowrap"
                >
                  {L('Assign & Create Dispatch', 'डिस्पैच असाइन करें')}
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* DISPATCHES & DELIVERIES TABLE */}
      {!['logistics_warehouse', 'logistics_charges', 'logistics_settings'].includes(mode) && (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2"><Truck className="w-4 h-4 text-blue-600" /> {L('Shipments, Dispatches, Tracking & POD', 'शिपमेंट, डिस्पैच, ट्रैकिंग और POD')}</h2>
              <div className="flex gap-2">
                <button onClick={() => refetch()} className="px-3 py-1.5 rounded-xl bg-slate-100 text-xs font-bold"><RefreshCw className="w-3.5 h-3.5 inline mr-1" /> {L('Refresh', 'रीफ़्रेश')}</button>
                <button onClick={() => downloadBlob('/wholesalers/logistics/dashboard?export=csv', 'wholesaler-deliveries.csv')} className="px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-800"><Download className="w-3.5 h-3.5 inline mr-1" /> CSV</button>
                <button onClick={() => downloadBlob('/wholesalers/logistics/dashboard?export=xlsx', 'wholesaler-deliveries.xlsx')} className="px-3 py-1.5 rounded-xl bg-blue-50 border border-blue-200 text-xs font-bold text-blue-800"><FileSpreadsheet className="w-3.5 h-3.5 inline mr-1" /> Excel</button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
              <div className="relative sm:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={L('Search Dispatch ID, Order ID, Tracking, Retailer...', 'डिस्पैच ID, ऑर्डर, ट्रैकिंग खोजें...')} className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border" />
              </div>
              <select value={warehouseFilter} onChange={(e) => setWarehouseFilter(e.target.value)} className="px-3 py-2 text-xs rounded-xl border bg-white">
                <option value="">{L('All Warehouses', 'सभी गोदाम')}</option>
                {(dashData?.warehouses || []).map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
              <div className="flex gap-1.5">
                <input type="date" value={fromDate} onChange={(e) => setFromDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border" />
                <input type="date" value={toDate} onChange={(e) => setToDate(e.target.value)} className="w-1/2 px-2 py-2 text-xs rounded-xl border" />
              </div>
            </div>
          </div>

          {isLoading ? (
            <div className="p-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : dispatches.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No dispatches found for this view.', 'इस श्रेणी में कोई डिस्पैच नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b">
                  <tr>
                    <th className="px-4 py-3">{L('Dispatch & Order', 'डिस्पैच व ऑर्डर')}</th>
                    <th className="px-4 py-3">{L('Retailer & Warehouse', 'खुदरा विक्रेता व गोदाम')}</th>
                    <th className="px-4 py-3">{L('Transport & Tracking', 'ट्रांसपोर्ट व ट्रैकिंग')}</th>
                    <th className="px-4 py-3">{L('Challan & Charge', 'चालान व शुल्क')}</th>
                    <th className="px-4 py-3">{L('Status & POD', 'स्थिति व POD')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {dispatches.map((d) => (
                    <tr key={d._id} className="hover:bg-blue-50/30">
                      <td className="px-4 py-3">
                        <button onClick={() => setSelectedDispatchId(d.dispatchId)} className="font-extrabold text-blue-700 hover:underline">{d.dispatchId}</button>
                        <div className="text-[11px] text-slate-500">{d.orderNumber} · {d.packageCount} pkg</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold">{d.retailerName}</div>
                        <div className="text-[11px] text-slate-500">{d.warehouseName || 'Primary'} · {d.retailerMobile}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold">{d.transportProvider || d.transportType} {d.vehicleNumber ? `(${d.vehicleNumber})` : ''}</div>
                        <div className="text-[11px] font-mono text-slate-500">{d.trackingId}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div>{d.challanNumber || '—'}</div>
                        <div className="text-[11px] text-slate-500">{fmtInr(d.deliveryChargePaise)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold uppercase bg-sky-50 text-sky-800 border border-sky-200">{d.status.replace(/_/g, ' ')}</span>
                        <div className="text-[10px] text-slate-400 mt-0.5">{d.proofs?.length || 0} PODs</div>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex gap-1.5">
                          {d.status === 'assigned' && (
                            <button onClick={async () => { await api.post(`/wholesalers/logistics/deliveries/${d.dispatchId}/dispatch`, { generateChallan: true }); invalidateAll(); notify(L('Dispatched & Challan issued', 'डिस्पैच पूर्ण व चालान जारी')); }} className="px-2.5 py-1 rounded-lg bg-indigo-600 text-white font-bold">
                              {L('Dispatch', 'डिस्पैच करें')}
                            </button>
                          )}
                          <button onClick={() => setSelectedDispatchId(d.dispatchId)} className="px-2.5 py-1 rounded-lg bg-blue-600 text-white font-bold"><Eye className="w-3 h-3 inline mr-1" /> {L('Manage', 'प्रबंधित')}</button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Assign Modal */}
      {assignModalOrder && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-5 space-y-3 text-xs">
            <div className="flex justify-between items-center"><h3 className="font-extrabold text-sm">{L('Assign Logistics & Warehouse', 'लॉजिस्टिक्स असाइनमेंट')} · {assignModalOrder.orderNumber}</h3><button onClick={() => setAssignModalOrder(null)}><X className="w-4 h-4" /></button></div>
            <div className="grid grid-cols-2 gap-2.5">
              <select value={assignForm.warehouseId} onChange={(e) => setAssignForm({ ...assignForm, warehouseId: e.target.value })} className="px-3 py-2 rounded-xl border bg-white"><option value="">{L('Select Warehouse', 'गोदाम चुनें')}</option>{(dashData?.warehouses || []).map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}</select>
              <select value={assignForm.deliveryPartnerId} onChange={(e) => setAssignForm({ ...assignForm, deliveryPartnerId: e.target.value })} className="px-3 py-2 rounded-xl border bg-white"><option value="">{L('Own / Courier Fleet', 'स्वयं / कूरियर')}</option>{(dashData?.deliveryPartners || []).map((dp: { _id: string; vehicleNumber: string; userId?: { fullName?: string } }) => <option key={dp._id} value={dp._id}>{dp.userId?.fullName || 'Partner'} ({dp.vehicleNumber})</option>)}</select>
              <input value={assignForm.transportProvider} onChange={(e) => setAssignForm({ ...assignForm, transportProvider: e.target.value })} placeholder={L('Carrier / Fleet Name', 'ट्रांसपोर्ट नाम')} className="px-3 py-2 rounded-xl border" />
              <input value={assignForm.vehicleNumber} onChange={(e) => setAssignForm({ ...assignForm, vehicleNumber: e.target.value })} placeholder={L('Vehicle No', 'वाहन नं')} className="px-3 py-2 rounded-xl border" />
              <input value={assignForm.driverName} onChange={(e) => setAssignForm({ ...assignForm, driverName: e.target.value })} placeholder={L('Driver Name', 'ड्राइवर नाम')} className="px-3 py-2 rounded-xl border" />
              <input value={assignForm.driverContact} onChange={(e) => setAssignForm({ ...assignForm, driverContact: e.target.value })} placeholder={L('Driver Contact', 'फ़ोन नं')} className="px-3 py-2 rounded-xl border" />
              <input type="number" value={assignForm.packageCount} onChange={(e) => setAssignForm({ ...assignForm, packageCount: e.target.value })} placeholder="Packages" className="px-3 py-2 rounded-xl border" />
              <input type="number" value={assignForm.totalWeightKg} onChange={(e) => setAssignForm({ ...assignForm, totalWeightKg: e.target.value })} placeholder="Weight kg" className="px-3 py-2 rounded-xl border" />
            </div>
            <button
              onClick={async () => {
                try {
                  await api.post(`/wholesalers/logistics/deliveries/${assignModalOrder._id}/assign`, {
                    warehouseId: assignForm.warehouseId || undefined,
                    deliveryPartnerId: assignForm.deliveryPartnerId || undefined,
                    transportType: assignForm.deliveryPartnerId ? 'delivery_partner' : assignForm.transportType,
                    transportProvider: assignForm.transportProvider || undefined,
                    vehicleNumber: assignForm.vehicleNumber || undefined,
                    driverName: assignForm.driverName || undefined,
                    driverContact: assignForm.driverContact || undefined,
                    packageCount: Number(assignForm.packageCount || 1),
                    totalWeightKg: Number(assignForm.totalWeightKg || 0),
                  });
                  setAssignModalOrder(null);
                  invalidateAll();
                  notify(L('Delivery dispatch assigned', 'डिस्पैच असाइन किया गया'));
                } catch (e: unknown) {
                  const err = e as { response?: { data?: { message?: string } } };
                  notify(err.response?.data?.message || L('Assignment failed', 'असाइनमेंट विफल'));
                }
              }}
              className="w-full py-2.5 rounded-xl bg-blue-600 text-white font-bold"
            >
              {L('Confirm Assignment', 'असाइनमेंट पुष्ट करें')}
            </button>
          </div>
        </div>
      )}

      {/* Dispatch Detail Workspace Modal */}
      {selectedDispatchId && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-3">
          <div className="bg-slate-50 rounded-3xl max-w-5xl w-full max-h-[92vh] overflow-y-auto p-5 space-y-4 text-xs shadow-2xl border">
            <div className="flex justify-between items-center bg-white p-4 rounded-2xl border">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">{detailData?.dispatch?.dispatchId || L('Loading...', 'लोड हो रहा है...')}</h3>
                <p className="text-slate-500">Order {detailData?.dispatch?.orderNumber} · Tracking {detailData?.dispatch?.trackingId}</p>
              </div>
              <div className="flex gap-2">
                {detailData?.dispatch?.challanId && (
                  <button onClick={() => downloadBlob(`/wholesalers/invoices/${detailData.dispatch.challanId}/pdf`, `${detailData.dispatch.challanNumber || 'challan'}.pdf`)} className="px-3 py-1.5 rounded-xl bg-indigo-600 text-white font-bold"><FileText className="w-3.5 h-3.5 inline mr-1" /> Challan PDF</button>
                )}
                <button onClick={() => setSelectedDispatchId(null)} className="p-2 rounded-xl bg-slate-100"><X className="w-4 h-4" /></button>
              </div>
            </div>
            {detailLoading || !detailData?.dispatch ? (
              <div className="py-12 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Tracking Event Form */}
                <div className="bg-white p-4 rounded-2xl border space-y-2">
                  <h4 className="font-extrabold flex items-center gap-1.5"><MapPin className="w-4 h-4 text-blue-600" /> {L('Add Tracking Event', 'ट्रैकिंग अपडेट जोड़ें')}</h4>
                  <select value={trackForm.eventType} onChange={(e) => setTrackForm({ ...trackForm, eventType: e.target.value as typeof trackForm.eventType })} className="w-full px-2.5 py-2 rounded-xl border bg-white"><option value="picked_up">picked_up</option><option value="in_transit">in_transit</option><option value="reached_hub">reached_hub</option><option value="out_for_delivery">out_for_delivery</option><option value="delivery_attempted">delivery_attempted</option></select>
                  <input value={trackForm.location} onChange={(e) => setTrackForm({ ...trackForm, location: e.target.value })} placeholder="Verified Location / Hub" className="w-full px-2.5 py-2 rounded-xl border" />
                  <input value={trackForm.remarks} onChange={(e) => setTrackForm({ ...trackForm, remarks: e.target.value })} placeholder="Checkpoint remarks..." className="w-full px-2.5 py-2 rounded-xl border" />
                  <button onClick={async () => { await api.post(`/wholesalers/logistics/deliveries/${selectedDispatchId}/tracking-events`, trackForm); invalidateAll(); setTrackForm({ ...trackForm, remarks: '' }); notify(L('Tracking updated', 'ट्रैकिंग अपडेट')); }} className="w-full py-2 rounded-xl bg-blue-600 text-white font-bold">{L('Post Event', 'अपडेट जोड़ें')}</button>
                  <div className="space-y-1 max-h-32 overflow-y-auto pt-2 border-t">
                    {(detailData.dispatch.trackingEvents || []).map((ev: { eventId: string; eventType: string; remarks?: string; timestamp: string }) => (
                      <div key={ev.eventId} className="text-[11px]">• <b>{ev.eventType}</b>: {ev.remarks} ({fmtDate(ev.timestamp)})</div>
                    ))}
                  </div>
                </div>

                {/* Delivery Confirmation */}
                <div className="bg-white p-4 rounded-2xl border space-y-2">
                  <h4 className="font-extrabold flex items-center gap-1.5"><CheckCircle2 className="w-4 h-4 text-emerald-600" /> {L('Delivery Confirmation', 'डिलीवरी पुष्टि')}</h4>
                  <input value={confirmForm.receiverName} onChange={(e) => setConfirmForm({ ...confirmForm, receiverName: e.target.value })} placeholder="Receiver Name" className="w-full px-2.5 py-2 rounded-xl border" />
                  <input value={confirmForm.remarks} onChange={(e) => setConfirmForm({ ...confirmForm, remarks: e.target.value })} placeholder="Delivery Remarks" className="w-full px-2.5 py-2 rounded-xl border" />
                  <button onClick={async () => { await api.post(`/wholesalers/logistics/deliveries/${selectedDispatchId}/confirm`, confirmForm); invalidateAll(); notify(L('Delivery confirmed cleanly', 'डिलीवरी पुष्टि पूर्ण')); }} className="w-full py-2 rounded-xl bg-emerald-600 text-white font-bold">{L('Confirm Delivery', 'डिलीवरी पुष्ट करें')}</button>
                  <h4 className="font-extrabold flex items-center gap-1.5 pt-2 border-t"><Camera className="w-4 h-4 text-indigo-600" /> {L('Proof of Delivery (POD)', 'डिलीवरी प्रमाण')}</h4>
                  <input value={podForm.fileUrl} onChange={(e) => setPodForm({ ...podForm, fileUrl: e.target.value })} placeholder="Secure POD Document / Image URL" className="w-full px-2.5 py-2 rounded-xl border" />
                  <button onClick={async () => { await api.post(`/wholesalers/logistics/deliveries/${selectedDispatchId}/proof`, podForm); invalidateAll(); setPodForm({ ...podForm, fileUrl: '' }); notify(L('POD uploaded', 'POD अपलोड हुआ')); }} className="w-full py-2 rounded-xl bg-indigo-600 text-white font-bold">{L('Upload POD', 'POD जोड़ें')}</button>
                </div>

                {/* Exceptions & Reschedule */}
                <div className="bg-white p-4 rounded-2xl border space-y-2">
                  <h4 className="font-extrabold flex items-center gap-1.5"><AlertTriangle className="w-4 h-4 text-rose-600" /> {L('Failed Delivery & Exception', 'विफल डिलीवरी व अपवाद')}</h4>
                  <input value={excForm.reason} onChange={(e) => setExcForm({ ...excForm, reason: e.target.value })} placeholder="Exception reason..." className="w-full px-2.5 py-2 rounded-xl border" />
                  <select value={excForm.action} onChange={(e) => setExcForm({ ...excForm, action: e.target.value as typeof excForm.action })} className="w-full px-2.5 py-2 rounded-xl border bg-white"><option value="mark_failed">Mark Failed</option><option value="reschedule">Reschedule</option><option value="return_to_warehouse">Return to Warehouse</option></select>
                  <button onClick={async () => { await api.post(`/wholesalers/logistics/deliveries/${selectedDispatchId}/exception`, excForm); invalidateAll(); notify(L('Exception recorded', 'अपवाद दर्ज किया गया')); }} className="w-full py-2 rounded-xl bg-rose-600 text-white font-bold">{L('Submit Exception', 'दर्ज करें')}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
