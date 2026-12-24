import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Clock3,
  Download,
  Eye,
  FileSpreadsheet,
  FileText,
  IndianRupee,
  Loader2,
  MapPin,
  Package,
  PackageCheck,
  PackageX,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Truck,
  Warehouse,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../../../services/api';
import { useLanguage } from '../../../hooks/useLanguage';

export type B2bOrderSubmenuMode =
  | 'orders_all'
  | 'orders_new'
  | 'orders_pending_acceptance'
  | 'orders_accepted'
  | 'orders_processing'
  | 'orders_packed'
  | 'orders_ready_for_dispatch'
  | 'orders_dispatched'
  | 'orders_delivered'
  | 'orders_partially_delivered'
  | 'orders_cancelled'
  | 'orders_returns';

interface OrderItemRow {
  productId: string;
  name: string;
  sku?: string;
  unit?: string;
  quantity: number;
  confirmedQty?: number;
  acceptedQty?: number;
  pickedQty?: number;
  packedQty?: number;
  dispatchedQty?: number;
  deliveredQty?: number;
  returnedQty?: number;
  cancelledQty?: number;
  remainingToDeliverQty?: number;
  unitPricePaise: number;
  taxPaise?: number;
  lineTotalPaise?: number;
  availableStock?: number;
  reservedStock?: number;
  warehouseStocks?: Array<{ warehouseId?: string; stock?: number }>;
  batches?: Array<{ _id: string; batchNo: string; expiryDate?: string; availableQty: number; warehouseId?: string }>;
}

interface OrderListRow {
  _id: string;
  orderNumber: string;
  status: string;
  paymentMode: string;
  paymentStatus: string;
  fulfillmentType: string;
  createdAt: string;
  subtotalPaise: number;
  taxPaise: number;
  deliveryFeePaise: number;
  totalPaise: number;
  retailerName: string;
  retailerBusinessName: string;
  retailerContact: string;
  totalProducts: number;
  totalOrderedQty: number;
  totalAcceptedQty: number;
  totalDispatchedQty: number;
  totalDeliveredQty: number;
  invoiceNumberDisplay: string;
  challanNumberDisplay: string;
  b2bFulfillment?: {
    awaitingBuyerConfirmation?: boolean;
    dispatch?: { dispatchId?: string; trackingNumber?: string; transportName?: string };
    packing?: { packageIds?: string[]; packageCount?: number };
    discrepancies?: Array<unknown>;
  };
}

interface OrderKpis {
  totalOrders: number;
  todaysOrders: number;
  newOrders: number;
  pendingAcceptance: number;
  acceptedOrders: number;
  processingOrders: number;
  packedOrders: number;
  readyForDispatch: number;
  dispatchedOrders: number;
  deliveredOrders: number;
  partiallyDeliveredOrders: number;
  cancelledOrders: number;
  returnRequests: number;
  totalOrderValuePaise: number;
  todaysOrderValuePaise: number;
  pendingInvoiceAmountPaise: number;
  outstandingPaymentAmountPaise: number;
  awaitingRetailerConfirmation: number;
}

const MODE_TO_API_STATUS: Record<B2bOrderSubmenuMode, string> = {
  orders_all: 'all',
  orders_new: 'new',
  orders_pending_acceptance: 'pending_acceptance',
  orders_accepted: 'accepted',
  orders_processing: 'processing',
  orders_packed: 'packed',
  orders_ready_for_dispatch: 'ready_for_dispatch',
  orders_dispatched: 'dispatched',
  orders_delivered: 'delivered',
  orders_partially_delivered: 'partially_delivered',
  orders_cancelled: 'cancelled',
  orders_returns: 'all',
};

const SUBMENU_TABS: Array<{ id: B2bOrderSubmenuMode; en: string; hi: string }> = [
  { id: 'orders_all', en: 'All Orders', hi: 'सभी ऑर्डर' },
  { id: 'orders_new', en: 'New Orders', hi: 'नए ऑर्डर' },
  { id: 'orders_pending_acceptance', en: 'Pending Acceptance', hi: 'स्वीकृति लंबित' },
  { id: 'orders_accepted', en: 'Accepted', hi: 'स्वीकृत' },
  { id: 'orders_processing', en: 'Processing', hi: 'प्रोसेसिंग' },
  { id: 'orders_packed', en: 'Packed', hi: 'पैक किए गए' },
  { id: 'orders_ready_for_dispatch', en: 'Ready for Dispatch', hi: 'डिस्पैच तैयार' },
  { id: 'orders_dispatched', en: 'Dispatched', hi: 'डिस्पैच' },
  { id: 'orders_delivered', en: 'Delivered', hi: 'डिलीवर' },
  { id: 'orders_partially_delivered', en: 'Partially Delivered', hi: 'आंशिक डिलीवरी' },
  { id: 'orders_cancelled', en: 'Cancelled', hi: 'रद्द' },
  { id: 'orders_returns', en: 'Returns', hi: 'रिटर्न' },
];

const STATUS_BADGE: Record<string, string> = {
  pending: 'bg-amber-100 text-amber-800 border-amber-200',
  pending_acceptance: 'bg-amber-100 text-amber-800 border-amber-200',
  awaiting_retailer_confirmation: 'bg-orange-100 text-orange-800 border-orange-200',
  accepted: 'bg-blue-100 text-blue-800 border-blue-200',
  confirmed: 'bg-blue-100 text-blue-800 border-blue-200',
  processing: 'bg-indigo-100 text-indigo-800 border-indigo-200',
  packed: 'bg-violet-100 text-violet-800 border-violet-200',
  ready_for_dispatch: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  ready_for_pickup: 'bg-cyan-100 text-cyan-800 border-cyan-200',
  dispatched: 'bg-sky-100 text-sky-800 border-sky-200',
  out_for_delivery: 'bg-sky-100 text-sky-800 border-sky-200',
  partially_delivered: 'bg-teal-100 text-teal-800 border-teal-200',
  delivered: 'bg-emerald-100 text-emerald-800 border-emerald-200',
  cancelled: 'bg-rose-100 text-rose-800 border-rose-200',
  rejected: 'bg-rose-100 text-rose-800 border-rose-200',
};

function fmtInr(paise?: number): string {
  return `₹${((paise || 0) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d?: string | Date): string {
  if (!d) return '—';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '—';
  return dt.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function WholesalerB2bOrdersModule({
  mode = 'orders_all',
  initialStatusFilter,
  onNavigateTab,
  notify,
}: {
  mode?: B2bOrderSubmenuMode;
  initialStatusFilter?: string;
  onNavigateTab?: (nextTab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const L = (en: string, hi: string) => (isHindi ? hi : en);
  const qc = useQueryClient();

  const [search, setSearch] = useState('');
  const [statusOverride, setStatusOverride] = useState(initialStatusFilter || '');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [buyerFilter, setBuyerFilter] = useState('');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [sortBy, setSortBy] = useState('date_desc');
  const [page, setPage] = useState(1);
  const [selectedOrderId, setSelectedOrderId] = useState<string | null>(null);
  const [activeReturnAction, setActiveReturnAction] = useState<{
    returnId: string;
    returnNumber: string;
    status: string;
    restockApproved: boolean;
    creditAdjustmentInr: string;
    notes: string;
  } | null>(null);

  useEffect(() => {
    setStatusOverride(initialStatusFilter || '');
    setPage(1);
  }, [mode, initialStatusFilter]);

  const effectiveStatusParam = useMemo(() => {
    if (statusOverride) return statusOverride;
    return MODE_TO_API_STATUS[mode] || 'all';
  }, [mode, statusOverride]);

  const listQueryKey = [
    'ws-b2b-orders',
    effectiveStatusParam,
    search,
    paymentFilter,
    buyerFilter,
    warehouseFilter,
    fromDate,
    toDate,
    sortBy,
    page,
  ];

  const { data: listPayload, isLoading, isError, refetch } = useQuery({
    queryKey: listQueryKey,
    queryFn: async () => {
      const params = new URLSearchParams({
        status: effectiveStatusParam,
        page: String(page),
        limit: '20',
        sortBy,
      });
      if (search.trim()) params.set('search', search.trim());
      if (paymentFilter !== 'all') params.set('paymentStatus', paymentFilter);
      if (buyerFilter) params.set('buyerId', buyerFilter);
      if (warehouseFilter) params.set('warehouseId', warehouseFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      return (await api.get(`/wholesalers/b2b-orders?${params.toString()}`)).data.data as {
        kpis: OrderKpis;
        items: OrderListRow[];
        pagination: { page: number; limit: number; total: number; pages: number };
        filtersMeta: {
          retailers: Array<{ buyerId: string; businessName: string; mobile?: string }>;
          warehouses: Array<{ _id: string; name: string; code?: string }>;
        };
      };
    },
    refetchInterval: 20_000,
  });

  const { data: returnsList = [], isLoading: returnsLoading, refetch: refetchReturns } = useQuery({
    queryKey: ['ws-b2b-orders', 'returns'],
    queryFn: async () => (await api.get('/wholesalers/b2b-orders/returns')).data.data,
    enabled: mode === 'orders_returns',
    refetchInterval: 20_000,
  });

  const { data: detailData, isLoading: detailLoading, refetch: refetchDetail } = useQuery({
    queryKey: ['ws-b2b-orders', 'detail', selectedOrderId],
    queryFn: async () => (await api.get(`/wholesalers/b2b-orders/${selectedOrderId}`)).data.data,
    enabled: !!selectedOrderId,
  });

  const invalidateOrders = () => {
    qc.invalidateQueries({ queryKey: ['ws-b2b-orders'] });
    qc.invalidateQueries({ queryKey: ['ws-orders'] });
    qc.invalidateQueries({ queryKey: ['ws-erp-orders'] });
    qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] });
  };

  const quickAcceptMutation = useMutation({
    mutationFn: async (orderId: string) =>
      (await api.post(`/wholesalers/b2b-orders/${orderId}/accept`, { remarks: 'Accepted from order table' })).data,
    onSuccess: (res) => {
      notify(res.message || L('Order accepted', 'ऑर्डर स्वीकार किया गया'));
      invalidateOrders();
    },
    onError: (e: { response?: { data?: { message?: string } } }) =>
      notify(e.response?.data?.message || L('Failed to accept order', 'ऑर्डर स्वीकार करने में विफल')),
  });

  const returnActionMutation = useMutation({
    mutationFn: async (payload: { returnId: string; status: string; restockApproved: boolean; creditAdjustmentPaise?: number; notes?: string }) =>
      (await api.post(`/wholesalers/b2b-orders/returns/${payload.returnId}/action`, {
        status: payload.status,
        restockApproved: payload.restockApproved,
        creditAdjustmentPaise: payload.creditAdjustmentPaise,
        notes: payload.notes,
      })).data,
    onSuccess: (res) => {
      notify(res.message || L('Return status updated', 'रिटर्न स्थिति अपडेट हुई'));
      setActiveReturnAction(null);
      refetchReturns();
      refetchDetail();
      invalidateOrders();
    },
    onError: (e: { response?: { data?: { message?: string } } }) =>
      notify(e.response?.data?.message || L('Return update failed', 'रिटर्न अपडेट विफल')),
  });

  const downloadExport = async (fmt: 'csv' | 'xlsx') => {
    try {
      const params = new URLSearchParams({ status: effectiveStatusParam, export: fmt, sortBy });
      if (search.trim()) params.set('search', search.trim());
      if (paymentFilter !== 'all') params.set('paymentStatus', paymentFilter);
      if (buyerFilter) params.set('buyerId', buyerFilter);
      if (warehouseFilter) params.set('warehouseId', warehouseFilter);
      if (fromDate) params.set('from', fromDate);
      if (toDate) params.set('to', toDate);
      const res = await api.get(`/wholesalers/b2b-orders?${params.toString()}`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wholesaler-b2b-orders.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      notify(L('Export failed', 'निर्यात विफल रहा'));
    }
  };

  const kpis = listPayload?.kpis;
  const items = listPayload?.items || [];
  const pagination = listPayload?.pagination || { page: 1, limit: 20, total: 0, pages: 1 };

  const kpiCards = useMemo(() => {
    if (!kpis) return [];
    return [
      { id: 'total', label: L('Total Orders', 'कुल ऑर्डर'), val: String(kpis.totalOrders), tab: 'orders_all' as B2bOrderSubmenuMode, filter: '', tone: 'from-blue-50 to-indigo-50 border-blue-200 text-blue-900' },
      { id: 'today', label: L("Today's Orders", 'आज के ऑर्डर'), val: String(kpis.todaysOrders), tab: 'orders_all' as B2bOrderSubmenuMode, filter: 'today', tone: 'from-sky-50 to-cyan-50 border-sky-200 text-sky-900' },
      { id: 'new', label: L('New Orders', 'नए ऑर्डर'), val: String(kpis.newOrders), tab: 'orders_new' as B2bOrderSubmenuMode, filter: '', tone: 'from-amber-50 to-yellow-50 border-amber-200 text-amber-900' },
      { id: 'pending', label: L('Pending Acceptance', 'स्वीकृति लंबित'), val: String(kpis.pendingAcceptance), tab: 'orders_pending_acceptance' as B2bOrderSubmenuMode, filter: '', tone: 'from-orange-50 to-amber-50 border-orange-200 text-orange-900' },
      { id: 'accepted', label: L('Accepted Orders', 'स्वीकृत ऑर्डर'), val: String(kpis.acceptedOrders), tab: 'orders_accepted' as B2bOrderSubmenuMode, filter: '', tone: 'from-blue-50 to-sky-50 border-blue-200 text-blue-900' },
      { id: 'processing', label: L('Processing Orders', 'प्रोसेसिंग ऑर्डर'), val: String(kpis.processingOrders), tab: 'orders_processing' as B2bOrderSubmenuMode, filter: '', tone: 'from-indigo-50 to-violet-50 border-indigo-200 text-indigo-900' },
      { id: 'packed', label: L('Packed Orders', 'पैक ऑर्डर'), val: String(kpis.packedOrders), tab: 'orders_packed' as B2bOrderSubmenuMode, filter: '', tone: 'from-purple-50 to-fuchsia-50 border-purple-200 text-purple-900' },
      { id: 'ready', label: L('Ready for Dispatch', 'डिस्पैच तैयार'), val: String(kpis.readyForDispatch), tab: 'orders_ready_for_dispatch' as B2bOrderSubmenuMode, filter: '', tone: 'from-cyan-50 to-teal-50 border-cyan-200 text-cyan-900' },
      { id: 'dispatched', label: L('Dispatched Orders', 'डिस्पैच ऑर्डर'), val: String(kpis.dispatchedOrders), tab: 'orders_dispatched' as B2bOrderSubmenuMode, filter: '', tone: 'from-sky-50 to-blue-50 border-sky-200 text-sky-900' },
      { id: 'delivered', label: L('Delivered Orders', 'डिलीवर ऑर्डर'), val: String(kpis.deliveredOrders), tab: 'orders_delivered' as B2bOrderSubmenuMode, filter: '', tone: 'from-emerald-50 to-green-50 border-emerald-200 text-emerald-900' },
      { id: 'partial', label: L('Partially Delivered', 'आंशिक डिलीवरी'), val: String(kpis.partiallyDeliveredOrders), tab: 'orders_partially_delivered' as B2bOrderSubmenuMode, filter: '', tone: 'from-teal-50 to-emerald-50 border-teal-200 text-teal-900' },
      { id: 'cancelled', label: L('Cancelled / Rejected', 'रद्द / अस्वीकृत'), val: String(kpis.cancelledOrders), tab: 'orders_cancelled' as B2bOrderSubmenuMode, filter: '', tone: 'from-rose-50 to-red-50 border-rose-200 text-rose-900' },
      { id: 'returns', label: L('Return Requests', 'रिटर्न अनुरोध'), val: String(kpis.returnRequests), tab: 'orders_returns' as B2bOrderSubmenuMode, filter: '', tone: 'from-pink-50 to-rose-50 border-pink-200 text-pink-900' },
      { id: 'val_total', label: L('Total Order Value', 'कुल ऑर्डर मूल्य'), val: fmtInr(kpis.totalOrderValuePaise), tab: 'orders_all' as B2bOrderSubmenuMode, filter: '', tone: 'from-emerald-50 to-teal-50 border-emerald-200 text-emerald-950' },
      { id: 'val_today', label: L("Today's Order Value", 'आज का ऑर्डर मूल्य'), val: fmtInr(kpis.todaysOrderValuePaise), tab: 'orders_all' as B2bOrderSubmenuMode, filter: 'today', tone: 'from-green-50 to-emerald-50 border-green-200 text-green-950' },
      { id: 'inv_pending', label: L('Pending Invoice Amt', 'लंबित चालान राशि'), val: fmtInr(kpis.pendingInvoiceAmountPaise), tab: 'orders_all' as B2bOrderSubmenuMode, filter: '', tone: 'from-amber-50 to-orange-50 border-amber-200 text-amber-950' },
      { id: 'outstanding', label: L('Outstanding Payment', 'बकाया भुगतान राशि'), val: fmtInr(kpis.outstandingPaymentAmountPaise), tab: 'orders_all' as B2bOrderSubmenuMode, filter: 'unpaid', tone: 'from-red-50 to-orange-50 border-red-200 text-red-950' },
      { id: 'awaiting_ret', label: L('Awaiting Retailer Conf.', 'खुदरा पुष्टि प्रतीक्षारत'), val: String(kpis.awaitingRetailerConfirmation), tab: 'orders_all' as B2bOrderSubmenuMode, filter: 'awaiting_retailer_confirmation', tone: 'from-yellow-50 to-amber-50 border-yellow-200 text-yellow-950' },
    ];
  }, [kpis, isHindi]);

  return (
    <div className="space-y-5">
      {/* Submenu Navigation Pills */}
      <div className="bg-white/90 backdrop-blur rounded-2xl border border-slate-200 p-3 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {SUBMENU_TABS.map((tab) => {
            const active = mode === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => onNavigateTab?.(tab.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-xs'
                    : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {L(tab.en, tab.hi)}
              </button>
            );
          })}
        </div>
      </div>

      {/* 18-KPI Live Business Overview */}
      {kpiCards.length > 0 && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {kpiCards.map((c) => (
            <button
              key={c.id}
              onClick={() => {
                if (c.filter === 'today') {
                  const today = new Date().toISOString().slice(0, 10);
                  setFromDate(today);
                  setToDate(today);
                  setStatusOverride('');
                } else if (c.filter === 'unpaid') {
                  setPaymentFilter('pending');
                  setStatusOverride('');
                } else if (c.filter === 'awaiting_retailer_confirmation') {
                  setStatusOverride('awaiting_retailer_confirmation');
                } else {
                  setStatusOverride('');
                }
                onNavigateTab?.(c.tab);
              }}
              className={`text-left p-3.5 rounded-2xl border bg-gradient-to-br ${c.tone} hover:shadow-md transition-all group`}
            >
              <div className="text-[11px] font-semibold opacity-80 truncate">{c.label}</div>
              <div className="text-lg font-extrabold mt-1 tracking-tight">{c.val}</div>
            </button>
          ))}
        </div>
      )}

      {/* Returns Mode */}
      {mode === 'orders_returns' ? (
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <RotateCcw className="w-4 h-4 text-rose-600" />
                {L('B2B Order Return Requests & QC Restock', 'B2B ऑर्डर रिटर्न अनुरोध और QC री-स्टॉक')}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {L('Inspect returned goods, approve QC restocking, and issue verified credit adjustments.', 'लौटाए गए सामान की जाँच करें, QC री-स्टॉकिंग स्वीकृत करें और क्रेडिट समायोजन जारी करें।')}
              </p>
            </div>
            <button
              onClick={() => refetchReturns()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
            >
              <RefreshCw className="w-3.5 h-3.5" /> {L('Refresh', 'रीफ़्रेश')}
            </button>
          </div>
          {returnsLoading ? (
            <div className="p-10 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-blue-600" /></div>
          ) : returnsList.length === 0 ? (
            <div className="p-10 text-center text-sm text-slate-500">{L('No B2B return requests found.', 'कोई B2B रिटर्न अनुरोध नहीं मिला।')}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Return Ref', 'रिटर्न नंबर')}</th>
                    <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                    <th className="px-4 py-3">{L('Items', 'आइटम')}</th>
                    <th className="px-4 py-3">{L('Refund / Credit', 'रिफंड / क्रेडिट')}</th>
                    <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                    <th className="px-4 py-3">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(returnsList as Array<{
                    _id: string;
                    returnNumber: string;
                    orderId: string;
                    buyerId?: { fullName?: string; mobile?: string };
                    items: Array<{ name: string; returnQty: number }>;
                    refundAmountPaise: number;
                    status: string;
                    reason: string;
                  }>).map((r) => (
                    <tr key={r._id} className="hover:bg-slate-50/70">
                      <td className="px-4 py-3 font-bold text-slate-900">
                        <div>{r.returnNumber}</div>
                        <button onClick={() => setSelectedOrderId(r.orderId)} className="text-[11px] text-blue-600 hover:underline mt-0.5">
                          {L('Open Order', 'ऑर्डर खोलें')}
                        </button>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{r.buyerId?.fullName || 'Retailer'}</div>
                        <div className="text-slate-500">{r.buyerId?.mobile || ''}</div>
                      </td>
                      <td className="px-4 py-3">
                        {(r.items || []).map((i, idx) => (
                          <div key={idx}>{i.name} × {i.returnQty}</div>
                        ))}
                        <div className="text-[11px] text-slate-500 mt-0.5">{r.reason}</div>
                      </td>
                      <td className="px-4 py-3 font-bold text-slate-900">{fmtInr(r.refundAmountPaise)}</td>
                      <td className="px-4 py-3">
                        <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200 uppercase">
                          {r.status}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() =>
                            setActiveReturnAction({
                              returnId: r._id,
                              returnNumber: r.returnNumber,
                              status: 'approved',
                              restockApproved: false,
                              creditAdjustmentInr: ((r.refundAmountPaise || 0) / 100).toFixed(2),
                              notes: '',
                            })
                          }
                          className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                        >
                          {L('Process Return', 'रिटर्न प्रोसेस करें')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      ) : (
        /* Filter Bar + Orders Table */
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <Package className="w-4 h-4 text-blue-600" />
                  {L('B2B Purchase Orders', 'B2B खरीद ऑर्डर')}
                </h2>
                <p className="text-xs text-slate-500">
                  {L('Real-time wholesale order fulfillment, negotiation, picking, packing, dispatch, delivery & GST billing.', 'रियल-टाइम थोक ऑर्डर पूर्ति, मोलभाव, पिकिंग, पैकिंग, डिस्पैच, डिलीवरी और GST बिलिंग।')}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  onClick={() => refetch()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-xs font-bold text-slate-700"
                >
                  <RefreshCw className="w-3.5 h-3.5" /> {L('Refresh', 'रीफ़्रेश')}
                </button>
                <button
                  onClick={() => downloadExport('csv')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-xs font-bold text-emerald-800"
                >
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button
                  onClick={() => downloadExport('xlsx')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-xs font-bold text-blue-800"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5" /> Excel
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder={L('Search Order ID, Retailer, Phone, Invoice...', 'ऑर्डर ID, खुदरा विक्रेता, फ़ोन, चालान खोजें...')}
                  className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>

              <select
                value={paymentFilter}
                onChange={(e) => {
                  setPaymentFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="all">{L('All Payments', 'सभी भुगतान')}</option>
                <option value="pending">{L('Payment Pending', 'भुगतान लंबित')}</option>
                <option value="partial">{L('Partial Paid', 'आंशिक भुगतान')}</option>
                <option value="paid">{L('Paid', 'भुगतान पूर्ण')}</option>
                <option value="credit_approved">{L('Credit Approved', 'क्रेडिट स्वीकृत')}</option>
              </select>

              <select
                value={buyerFilter}
                onChange={(e) => {
                  setBuyerFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{L('All Retailers', 'सभी खुदरा विक्रेता')}</option>
                {(listPayload?.filtersMeta?.retailers || []).map((r) => (
                  <option key={r.buyerId} value={r.buyerId}>{r.businessName}</option>
                ))}
              </select>

              <select
                value={warehouseFilter}
                onChange={(e) => {
                  setWarehouseFilter(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="">{L('All Warehouses', 'सभी गोदाम')}</option>
                {(listPayload?.filtersMeta?.warehouses || []).map((w) => (
                  <option key={w._id} value={w._id}>{w.name}</option>
                ))}
              </select>

              <input
                type="date"
                value={fromDate}
                onChange={(e) => {
                  setFromDate(e.target.value);
                  setPage(1);
                }}
                className="px-2.5 py-2 text-xs rounded-xl border border-slate-200"
              />

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                className="px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="date_desc">{L('Newest First', 'नवीनतम पहले')}</option>
                <option value="amount_desc">{L('Highest Value', 'अधिकतम मूल्य')}</option>
                <option value="amount_asc">{L('Lowest Value', 'न्यूनतम मूल्य')}</option>
                <option value="status">{L('By Status', 'स्थिति के अनुसार')}</option>
              </select>
            </div>
          </div>

          {isLoading ? (
            <div className="p-12 flex items-center justify-center">
              <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
            </div>
          ) : isError ? (
            <div className="p-10 text-center text-sm text-rose-600 font-semibold">
              {L('Unable to load B2B orders. Please retry.', 'B2B ऑर्डर लोड करने में समस्या आई। कृपया पुनः प्रयास करें।')}
            </div>
          ) : items.length === 0 ? (
            <div className="p-12 text-center text-sm text-slate-500">
              {L('No B2B orders found for the current filters.', 'वर्तमान फ़िल्टर के लिए कोई B2B ऑर्डर नहीं मिला।')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                  <tr>
                    <th className="px-4 py-3">{L('Order ID & Date', 'ऑर्डर ID व दिनांक')}</th>
                    <th className="px-4 py-3">{L('Retailer', 'खुदरा विक्रेता')}</th>
                    <th className="px-4 py-3">{L('Quantities', 'मात्रा विवरण')}</th>
                    <th className="px-4 py-3">{L('Amount & GST', 'राशि व GST')}</th>
                    <th className="px-4 py-3">{L('Payment & Invoice', 'भुगतान व चालान')}</th>
                    <th className="px-4 py-3">{L('Status', 'स्थिति')}</th>
                    <th className="px-4 py-3 text-right">{L('Actions', 'कार्रवाई')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((o) => (
                    <tr key={o._id} className="hover:bg-blue-50/30 transition-colors">
                      <td className="px-4 py-3">
                        <button
                          onClick={() => setSelectedOrderId(o._id)}
                          className="font-extrabold text-blue-700 hover:underline text-left"
                        >
                          {o.orderNumber}
                        </button>
                        <div className="text-[11px] text-slate-500 mt-0.5">{fmtDate(o.createdAt)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-bold text-slate-900">{o.retailerBusinessName}</div>
                        <div className="text-[11px] text-slate-500">{o.retailerName} · {o.retailerContact}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800">{o.totalProducts} {L('SKUs', 'उत्पाद')}</div>
                        <div className="text-[11px] text-slate-500">
                          {L('Ord', 'ऑर्डर')}: {o.totalOrderedQty} · {L('Disp', 'डिस्पैच')}: {o.totalDispatchedQty} · {L('Del', 'डिलीवर')}: {o.totalDeliveredQty}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-extrabold text-slate-900">{fmtInr(o.totalPaise)}</div>
                        <div className="text-[11px] text-slate-500">GST {fmtInr(o.taxPaise)}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-800 uppercase">{o.paymentMode} · {o.paymentStatus}</div>
                        <div className="text-[11px] text-slate-500">INV: {o.invoiceNumberDisplay}</div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border uppercase ${STATUS_BADGE[o.status] || 'bg-slate-100 text-slate-700 border-slate-200'}`}>
                          {o.status.replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {['pending', 'pending_acceptance'].includes(o.status) && (
                            <button
                              onClick={() => quickAcceptMutation.mutate(o._id)}
                              disabled={quickAcceptMutation.isPending}
                              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                            >
                              {L('Accept', 'स्वीकार')}
                            </button>
                          )}
                          <button
                            onClick={() => setSelectedOrderId(o._id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-bold"
                          >
                            <Eye className="w-3.5 h-3.5" /> {L('Manage', 'प्रबंधित करें')}
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Pagination */}
          {pagination.pages > 1 && (
            <div className="p-3 border-t border-slate-100 flex items-center justify-between text-xs text-slate-600">
              <span>
                {L('Showing page', 'पृष्ठ')} {pagination.page} / {pagination.pages} ({pagination.total} {L('orders', 'ऑर्डर')})
              </span>
              <div className="flex items-center gap-2">
                <button
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 font-bold"
                >
                  {L('Previous', 'पिछला')}
                </button>
                <button
                  disabled={page >= pagination.pages}
                  onClick={() => setPage((p) => p + 1)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 disabled:opacity-40 font-bold"
                >
                  {L('Next', 'अगला')}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Return Process Modal */}
      {activeReturnAction && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-extrabold text-slate-900 text-sm">
                {L('Process Return', 'रिटर्न प्रोसेस करें')} · {activeReturnAction.returnNumber}
              </h3>
              <button onClick={() => setActiveReturnAction(null)} className="p-1 text-slate-400 hover:text-slate-700">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Next Return Status', 'अगली रिटर्न स्थिति')}</label>
                <select
                  value={activeReturnAction.status}
                  onChange={(e) => setActiveReturnAction({ ...activeReturnAction, status: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                >
                  <option value="under_review">under_review</option>
                  <option value="approved">approved</option>
                  <option value="rejected">rejected</option>
                  <option value="pickup_arranged">pickup_arranged</option>
                  <option value="received">received</option>
                  <option value="quality_inspected">quality_inspected</option>
                  <option value="resolved">resolved</option>
                  <option value="closed">closed</option>
                </select>
              </div>
              <label className="flex items-center gap-2 font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={activeReturnAction.restockApproved}
                  onChange={(e) => setActiveReturnAction({ ...activeReturnAction, restockApproved: e.target.checked })}
                />
                {L('QC Passed — Restock returned qty into inventory', 'QC सफल — वापस माल को इन्वेंटरी में पुनः जोड़ें')}
              </label>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Credit Adjustment (INR)', 'क्रेडिट समायोजन (₹)')}</label>
                <input
                  type="number"
                  value={activeReturnAction.creditAdjustmentInr}
                  onChange={(e) => setActiveReturnAction({ ...activeReturnAction, creditAdjustmentInr: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="font-bold text-slate-700 block mb-1">{L('Inspection / Resolution Notes', 'निरीक्षण / समाधान नोट्स')}</label>
                <textarea
                  value={activeReturnAction.notes}
                  onChange={(e) => setActiveReturnAction({ ...activeReturnAction, notes: e.target.value })}
                  rows={2}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => setActiveReturnAction(null)} className="px-4 py-2 rounded-xl bg-slate-100 text-xs font-bold">
                {L('Cancel', 'रद्द करें')}
              </button>
              <button
                disabled={returnActionMutation.isPending}
                onClick={() =>
                  returnActionMutation.mutate({
                    returnId: activeReturnAction.returnId,
                    status: activeReturnAction.status,
                    restockApproved: activeReturnAction.restockApproved,
                    creditAdjustmentPaise: Math.round(Number(activeReturnAction.creditAdjustmentInr || 0) * 100),
                    notes: activeReturnAction.notes,
                  })
                }
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-bold"
              >
                {returnActionMutation.isPending ? L('Saving...', 'सहेजा जा रहा है...') : L('Confirm Action', 'पुष्टि करें')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 20-Section Full Order Detail & Lifecycle Workspace Modal */}
      {selectedOrderId && (
        <B2bOrderDetailModal
          orderId={selectedOrderId}
          data={detailData}
          loading={detailLoading}
          onClose={() => setSelectedOrderId(null)}
          onChanged={() => {
            refetchDetail();
            invalidateOrders();
          }}
          notify={notify}
        />
      )}
    </div>
  );
}

function B2bOrderDetailModal({
  orderId,
  data,
  loading,
  onClose,
  onChanged,
  notify,
}: {
  orderId: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data: any;
  loading: boolean;
  onClose: () => void;
  onChanged: () => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const L = (en: string, hi: string) => (isHindi ? hi : en);

  const [rejectReason, setRejectReason] = useState('');
  const [acceptRemarks, setAcceptRemarks] = useState('');
  const [propReason, setPropReason] = useState('');
  const [propDeliveryAt, setPropDeliveryAt] = useState('');
  const [propItems, setPropItems] = useState<Array<{ productId: string; quantity: number; unitPricePaise: number }>>([]);
  const [pickWarehouseId, setPickWarehouseId] = useState('');
  const [pickStaff, setPickStaff] = useState('');
  const [pickItems, setPickItems] = useState<Record<string, { pickedQty: number; batchNo: string; warehouseId: string }>>({});
  const [packCount, setPackCount] = useState(1);
  const [packWeight, setPackWeight] = useState('12');
  const [packDims, setPackDims] = useState('40x30x25 cm');
  const [packType, setPackType] = useState('Carton Box');
  const [packNotes, setPackNotes] = useState('');
  const [readyPartnerId, setReadyPartnerId] = useState('');
  const [dispTransport, setDispTransport] = useState('Own Wholesale Fleet');
  const [dispTracking, setDispTracking] = useState('');
  const [dispVehicle, setDispVehicle] = useState('');
  const [dispNotes, setDispNotes] = useState('');
  const [dispQtyMap, setDispQtyMap] = useState<Record<string, number>>({});
  const [trackStatus, setTrackStatus] = useState<'picked_up' | 'in_transit' | 'out_for_delivery' | 'exception'>('in_transit');
  const [trackLocation, setTrackLocation] = useState('');
  const [trackNote, setTrackNote] = useState('');
  const [delRecipient, setDelRecipient] = useState('');
  const [delNotes, setDelNotes] = useState('');
  const [delOtpVerified, setDelOtpVerified] = useState(true);
  const [delQtyMap, setDelQtyMap] = useState<Record<string, number>>({});
  const [discProdId, setDiscProdId] = useState('');
  const [discActualQty, setDiscActualQty] = useState(0);
  const [discType, setDiscType] = useState<'short_qty' | 'excess_qty' | 'damaged' | 'wrong_product' | 'expired' | 'missing' | 'incorrect_batch'>('short_qty');
  const [discRemarks, setDiscRemarks] = useState('');
  const [payAmountInr, setPayAmountInr] = useState('');
  const [payMode, setPayMode] = useState<'upi' | 'bank_transfer' | 'cash' | 'netbanking'>('upi');
  const [payRef, setPayRef] = useState('');
  const [payNotes, setPayNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const order = data?.order;
  const items: OrderItemRow[] = useMemo(() => data?.items || [], [data?.items]);
  const warehouses: Array<{ _id: string; name: string; code?: string }> = data?.warehouses || [];
  const invoices: Array<{ _id: string; invoiceNumber: string; documentType: string; totalPaise: number; status: string; issuedAt?: string }> = data?.invoices || [];
  const delivery = data?.delivery;
  const payments: Array<{ _id: string; paymentRef: string; amountPaise: number; mode: string; status: string; transactionId?: string; verifiedAt?: string }> = data?.payments || [];
  const creditAccount = data?.creditAccount;
  const creditTxns: Array<{ _id: string; type: string; amountPaise: number; balanceAfterPaise: number; reference: string; createdAt: string }> = data?.creditTransactions || [];
  const orderReturns: Array<{ _id: string; returnNumber: string; status: string; refundAmountPaise: number; reason: string }> = data?.returns || [];
  const partners: Array<{ _id: string; vehicleType?: string; vehicleNumber?: string; userId?: { fullName?: string; mobile?: string } }> = data?.deliveryPartners || [];

  useEffect(() => {
    if (!items.length) return;
    setPropItems(items.map((i) => ({ productId: String(i.productId), quantity: i.quantity, unitPricePaise: i.unitPricePaise })));
    const pMap: Record<string, { pickedQty: number; batchNo: string; warehouseId: string }> = {};
    const dMap: Record<string, number> = {};
    const delMap: Record<string, number> = {};
    for (const i of items) {
      const pid = String(i.productId);
      const targetQty = i.acceptedQty || i.quantity;
      pMap[pid] = {
        pickedQty: i.pickedQty || targetQty,
        batchNo: i.batches?.[0]?.batchNo || '',
        warehouseId: i.batches?.[0]?.warehouseId ? String(i.batches[0].warehouseId) : warehouses[0]?._id || '',
      };
      dMap[pid] = Math.max(0, (i.packedQty || targetQty) - (i.dispatchedQty || 0));
      delMap[pid] = Math.max(0, (i.dispatchedQty || targetQty) - (i.deliveredQty || 0));
    }
    setPickItems(pMap);
    setDispQtyMap(dMap);
    setDelQtyMap(delMap);
    setDiscProdId(String(items[0].productId));
    setDelRecipient(order?.deliveryAddress?.recipientName || data?.retailer?.businessName || '');
    if (order?.totalPaise) setPayAmountInr((order.totalPaise / 100).toFixed(2));
  }, [order?._id, items.length]);

  const runAction = async (fn: () => Promise<{ message?: string }>) => {
    try {
      setBusy(true);
      const res = await fn();
      notify(res.message || L('Updated successfully', 'सफलतापूर्वक अपडेट हुआ'));
      onChanged();
    } catch (e: unknown) {
      const err = e as { response?: { data?: { message?: string } } };
      notify(err.response?.data?.message || L('Action failed', 'कार्रवाई विफल रही'));
    } finally {
      setBusy(false);
    }
  };

  const downloadPdf = async (kind: 'invoice' | 'challan', filePrefix: string) => {
    try {
      const res = await api.get(`/wholesalers/b2b-orders/${orderId}/${kind}?download=pdf`, { responseType: 'blob' });
      const url = URL.createObjectURL(res.data);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${filePrefix}-${order?.orderNumber || orderId}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
      onChanged();
    } catch {
      notify(L('PDF generation failed', 'PDF डाउनलोड विफल रहा'));
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-2 sm:p-4">
      <div className="bg-slate-50 rounded-3xl max-w-6xl w-full max-h-[94vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
        {/* Header */}
        <div className="bg-white px-5 py-4 border-b border-slate-200 flex items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2.5 flex-wrap">
              <h2 className="text-lg font-extrabold text-slate-900">
                {order?.orderNumber || L('Loading Order...', 'ऑर्डर लोड हो रहा है...')}
              </h2>
              {order?.status && (
                <span className={`px-3 py-1 rounded-full text-xs font-bold border uppercase ${STATUS_BADGE[order.status] || 'bg-slate-100 text-slate-700'}`}>
                  {order.status.replace(/_/g, ' ')}
                </span>
              )}
              {order?.b2bFulfillment?.awaitingBuyerConfirmation && (
                <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-orange-100 text-orange-800 border border-orange-200">
                  {L('Awaiting Retailer Confirmation', 'खुदरा विक्रेता पुष्टि लंबित')}
                </span>
              )}
            </div>
            <p className="text-xs text-slate-500 mt-0.5">
              {L('20-Section Real-Time B2B Order Management Workspace', '20-अनुभाग रियल-टाइम B2B ऑर्डर प्रबंधन कार्यक्षेत्र')}
            </p>
          </div>
          <button onClick={onClose} className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600">
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
          {loading || !order ? (
            <div className="py-16 flex justify-center"><Loader2 className="w-7 h-7 animate-spin text-blue-600" /></div>
          ) : (
            <>
              {/* Sections 1, 2, 4: Overview, Retailer, Pricing */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-1.5">
                  <h4 className="font-extrabold text-slate-900 flex items-center gap-1.5 text-sm">
                    <ClipboardCheck className="w-4 h-4 text-blue-600" /> 1. {L('Order Overview', 'ऑर्डर सारांश')}
                  </h4>
                  <div><span className="text-slate-500">{L('Order ID', 'ऑर्डर ID')}:</span> <b>{order.orderNumber}</b></div>
                  <div><span className="text-slate-500">{L('Placed At', 'समय')}:</span> {fmtDate(order.createdAt)}</div>
                  <div><span className="text-slate-500">{L('Fulfillment', 'पूर्ति प्रकार')}:</span> {order.fulfillmentType}</div>
                  <div><span className="text-slate-500">{L('Expected Delivery', 'अपेक्षित डिलीवरी')}:</span> {fmtDate(order.expectedDeliveryAt)}</div>
                  <div><span className="text-slate-500">{L('Payment Mode', 'भुगतान माध्यम')}:</span> <b className="uppercase">{order.paymentMode} ({order.paymentStatus})</b></div>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-1.5">
                  <h4 className="font-extrabold text-slate-900 flex items-center gap-1.5 text-sm">
                    <MapPin className="w-4 h-4 text-indigo-600" /> 2. {L('Retailer Details', 'खुदरा विक्रेता विवरण')}
                  </h4>
                  <div className="font-bold text-slate-900">{data.retailer?.businessName || order.buyer?.fullName}</div>
                  <div>{L('Contact', 'संपर्क')}: {order.buyer?.mobile || order.deliveryAddress?.mobile}</div>
                  <div>{L('GSTIN', 'GSTIN')}: {data.retailer?.gstin || L('Unregistered', 'पंजीकृत नहीं')}</div>
                  <div className="text-slate-600">
                    {order.deliveryAddress?.line1}, {order.deliveryAddress?.city} - {order.deliveryAddress?.pincode}
                  </div>
                </div>

                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-1.5">
                  <h4 className="font-extrabold text-slate-900 flex items-center gap-1.5 text-sm">
                    <IndianRupee className="w-4 h-4 text-emerald-600" /> 4. {L('Pricing & Tax Breakdown', 'मूल्य व GST विवरण')}
                  </h4>
                  <div className="flex justify-between"><span>{L('Taxable Subtotal', 'कर योग्य योग')}:</span><b>{fmtInr(order.subtotalPaise)}</b></div>
                  <div className="flex justify-between"><span>{L('GST Total', 'कुल GST')}:</span><b>{fmtInr(order.taxPaise)}</b></div>
                  <div className="flex justify-between"><span>{L('Delivery Charge', 'डिलीवरी शुल्क')}:</span><b>{fmtInr(order.deliveryFeePaise)}</b></div>
                  <div className="flex justify-between border-t pt-1.5 text-sm font-extrabold text-emerald-700">
                    <span>{L('Grand Total', 'कुल राशि')}:</span><span>{fmtInr(order.totalPaise)}</span>
                  </div>
                </div>
              </div>

              {/* Sections 3, 5, 6: Ordered Products + Live Stock + Batch/Warehouse */}
              <div className="bg-white rounded-2xl p-4 border border-slate-200 overflow-x-auto">
                <h4 className="font-extrabold text-slate-900 text-sm mb-3 flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-blue-600" /> 3, 5 & 6. {L('Ordered Items, Live Inventory & Warehouse/Batch Allocation', 'ऑर्डर उत्पाद, लाइव स्टॉक व बैच आवंटन')}
                </h4>
                <table className="w-full text-left border-collapse">
                  <thead className="bg-slate-50 text-slate-600 font-bold border-b border-slate-200">
                    <tr>
                      <th className="p-2.5">{L('Product', 'उत्पाद')}</th>
                      <th className="p-2.5">{L('Confirmed', 'पुष्ट')}</th>
                      <th className="p-2.5">{L('Accepted', 'स्वीकृत')}</th>
                      <th className="p-2.5">{L('Picked / Packed', 'पिक / पैक')}</th>
                      <th className="p-2.5">{L('Dispatched / Deliv', 'डिस्पैच / डिलीवर')}</th>
                      <th className="p-2.5">{L('Rem / Ret', 'शेष / रिटर्न')}</th>
                      <th className="p-2.5">{L('Live Stock', 'लाइव स्टॉक')}</th>
                      <th className="p-2.5">{L('Line Total', 'कुल')}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {items.map((it) => (
                      <tr key={String(it.productId)}>
                        <td className="p-2.5">
                          <div className="font-bold text-slate-900">{it.name}</div>
                          <div className="text-[11px] text-slate-500">SKU: {it.sku || '-'} · {fmtInr(it.unitPricePaise)} / {it.unit || 'unit'}</div>
                        </td>
                        <td className="p-2.5 font-bold">{it.confirmedQty}</td>
                        <td className="p-2.5">{it.acceptedQty}</td>
                        <td className="p-2.5">{it.pickedQty} / {it.packedQty}</td>
                        <td className="p-2.5">{it.dispatchedQty} / {it.deliveredQty}</td>
                        <td className="p-2.5">{it.remainingToDeliverQty} / {it.returnedQty}</td>
                        <td className="p-2.5">
                          <span className="font-bold text-emerald-700">{it.availableStock ?? 0} {L('avail', 'उपलब्ध')}</span>
                          <div className="text-[11px] text-slate-400">{L('Res', 'आरक्षित')}: {it.reservedStock ?? 0}</div>
                        </td>
                        <td className="p-2.5 font-bold text-slate-900">{fmtInr(it.lineTotalPaise || it.unitPricePaise * it.quantity)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Sections 7 & 8: Accept / Reject / Propose Modifications */}
              {['pending', 'pending_acceptance', 'awaiting_retailer_confirmation'].includes(order.status) && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 7. {L('Order Acceptance or Rejection', 'ऑर्डर स्वीकृति या अस्वीकृति')}
                    </h4>
                    <input
                      value={acceptRemarks}
                      onChange={(e) => setAcceptRemarks(e.target.value)}
                      placeholder={L('Optional acceptance remarks...', 'स्वीकृति टिप्पणी...')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                    <div className="flex flex-wrap gap-2">
                      <button
                        disabled={busy}
                        onClick={() => runAction(async () => (await api.post(`/wholesalers/b2b-orders/${orderId}/accept`, { remarks: acceptRemarks || undefined })).data)}
                        className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        {L('Accept Complete Order', 'पूरा ऑर्डर स्वीकार करें')}
                      </button>
                    </div>
                    <div className="pt-2 border-t border-slate-100 flex gap-2">
                      <input
                        value={rejectReason}
                        onChange={(e) => setRejectReason(e.target.value)}
                        placeholder={L('Mandatory rejection reason...', 'अस्वीकृति कारण...')}
                        className="flex-1 px-3 py-2 rounded-xl border border-rose-200"
                      />
                      <button
                        disabled={busy || rejectReason.trim().length < 3}
                        onClick={() => runAction(async () => (await api.post(`/wholesalers/b2b-orders/${orderId}/reject`, { reason: rejectReason })).data)}
                        className="px-3 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold disabled:opacity-40"
                      >
                        <XCircle className="w-4 h-4 inline mr-1" /> {L('Reject', 'अस्वीकार')}
                      </button>
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                      <Clock3 className="w-4 h-4 text-orange-600" /> 8. {L('Propose Quantity / Price / Delivery Changes', 'मात्रा / मूल्य / डिलीवरी बदलाव प्रस्तावित करें')}
                    </h4>
                    <div className="space-y-1.5 max-h-32 overflow-y-auto">
                      {propItems.map((pi, idx) => (
                        <div key={pi.productId} className="flex items-center gap-2">
                          <span className="flex-1 truncate font-semibold">{items[idx]?.name || pi.productId}</span>
                          <input
                            type="number"
                            min={1}
                            value={pi.quantity}
                            onChange={(e) => {
                              const next = [...propItems];
                              next[idx] = { ...pi, quantity: Math.max(1, Number(e.target.value || 1)) };
                              setPropItems(next);
                            }}
                            className="w-20 px-2 py-1 rounded-lg border border-slate-200"
                          />
                        </div>
                      ))}
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <input
                        value={propReason}
                        onChange={(e) => setPropReason(e.target.value)}
                        placeholder={L('Reason for modification...', 'संशोधन का कारण...')}
                        className="px-3 py-2 rounded-xl border border-slate-200"
                      />
                      <input
                        type="datetime-local"
                        value={propDeliveryAt}
                        onChange={(e) => setPropDeliveryAt(e.target.value)}
                        className="px-3 py-2 rounded-xl border border-slate-200"
                      />
                    </div>
                    <button
                      disabled={busy || propReason.trim().length < 3}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/propose-changes`, {
                            reason: propReason,
                            proposedDeliveryAt: propDeliveryAt ? new Date(propDeliveryAt).toISOString() : undefined,
                            proposedItems: propItems,
                          })).data
                        )
                      }
                      className="px-4 py-2 rounded-xl bg-orange-600 hover:bg-orange-700 text-white font-bold disabled:opacity-40"
                    >
                      {L('Send Proposal for Retailer Confirmation', 'खुदरा विक्रेता पुष्टि हेतु भेजें')}
                    </button>
                    {order.status === 'pending_acceptance' && order.pendingModification && (
                      <button
                        disabled={busy}
                        onClick={() =>
                          runAction(async () =>
                            (await api.post(`/wholesalers/b2b-orders/${orderId}/confirm-changes`, {
                              decision: 'accept',
                              reason: L('Approved retailer counter-proposal', 'खुदरा विक्रेता का प्रस्ताव स्वीकृत'),
                            })).data
                          )
                        }
                        className="ml-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold"
                      >
                        {L('Accept Counter-Proposal', 'प्रति-प्रस्ताव स्वीकार करें')}
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Sections 9, 10 & 11: Processing, Picking, Packing, Ready for Dispatch */}
              {['accepted', 'confirmed', 'processing', 'packed', 'ready_for_dispatch', 'ready_for_pickup'].includes(order.status) && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <Warehouse className="w-4 h-4 text-indigo-600" /> 9. {L('Processing & Picking', 'प्रोसेसिंग व पिकिंग')}
                    </h4>
                    <select
                      value={pickWarehouseId}
                      onChange={(e) => setPickWarehouseId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="">{L('Select Source Warehouse', 'गोदाम चुनें')}</option>
                      {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
                    </select>
                    <input
                      value={pickStaff}
                      onChange={(e) => setPickStaff(e.target.value)}
                      placeholder={L('Assigned Picker / Staff Name', 'स्टाफ का नाम')}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200"
                    />
                    {['accepted', 'confirmed'].includes(order.status) && (
                      <button
                        disabled={busy}
                        onClick={() => runAction(async () => (await api.post(`/wholesalers/b2b-orders/${orderId}/start-processing`, { warehouseId: pickWarehouseId || undefined, assignedStaffName: pickStaff || undefined })).data)}
                        className="w-full py-2 rounded-xl bg-indigo-600 text-white font-bold"
                      >
                        {L('Start Processing', 'प्रोसेसिंग शुरू करें')}
                      </button>
                    )}
                    <button
                      disabled={busy}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/picking`, {
                            warehouseId: pickWarehouseId || undefined,
                            assignedStaffName: pickStaff || undefined,
                            lines: Object.entries(pickItems).map(([productId, v]) => ({
                              productId,
                              warehouseId: v.warehouseId || pickWarehouseId || undefined,
                              batchNo: v.batchNo || undefined,
                              pickedQty: v.pickedQty,
                            })),
                          })).data
                        )
                      }
                      className="w-full py-2 rounded-xl bg-blue-600 text-white font-bold"
                    >
                      {L('Save Picking Quantities', 'पिकिंग मात्रा सहेजें')}
                    </button>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <PackageCheck className="w-4 h-4 text-violet-600" /> 10. {L('Packing & Box Manifest', 'पैकिंग विवरण')}
                    </h4>
                    <div className="grid grid-cols-2 gap-2">
                      <input type="number" min={1} value={packCount} onChange={(e) => setPackCount(Math.max(1, Number(e.target.value || 1)))} placeholder={L('Boxes', 'पैकेट')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                      <input value={packWeight} onChange={(e) => setPackWeight(e.target.value)} placeholder={L('Weight (kg)', 'वज़न (kg)')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                      <input value={packDims} onChange={(e) => setPackDims(e.target.value)} placeholder={L('Dimensions', 'आकार')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                      <input value={packType} onChange={(e) => setPackType(e.target.value)} placeholder={L('Packaging Type', 'पैकेज प्रकार')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                    </div>
                    <input value={packNotes} onChange={(e) => setPackNotes(e.target.value)} placeholder={L('Packing notes...', 'पैकिंग नोट्स...')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <button
                      disabled={busy}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/packing`, {
                            packageCount: packCount,
                            totalWeightKg: Number(packWeight || 0) || undefined,
                            dimensionsCm: packDims,
                            packagingType: packType,
                            packagingNotes: packNotes || undefined,
                          })).data
                        )
                      }
                      className="w-full py-2 rounded-xl bg-violet-600 text-white font-bold"
                    >
                      {L('Mark Packed & Generate PKG IDs', 'पैक चिह्नित करें')}
                    </button>
                    {order.b2bFulfillment?.packing?.packageIds?.length > 0 && (
                      <div className="text-[11px] text-violet-700 font-semibold">
                        IDs: {order.b2bFulfillment.packing.packageIds.join(', ')}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-cyan-600" /> 11. {L('Ready for Dispatch', 'डिस्पैच के लिए तैयार')}
                    </h4>
                    <select
                      value={readyPartnerId}
                      onChange={(e) => setReadyPartnerId(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                    >
                      <option value="">{L('Assign Delivery Partner (Optional)', 'डिलीवरी पार्टनर चुनें')}</option>
                      {partners.map((p) => (
                        <option key={p._id} value={p._id}>
                          {p.userId?.fullName || p._id} ({p.vehicleType} {p.vehicleNumber})
                        </option>
                      ))}
                    </select>
                    <button
                      disabled={busy}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/ready-for-dispatch`, {
                            deliveryPartnerId: readyPartnerId || undefined,
                          })).data
                        )
                      }
                      className="w-full py-2 rounded-xl bg-cyan-600 text-white font-bold"
                    >
                      {L('Mark Ready for Dispatch', 'डिस्पैच तैयार चिह्नित करें')}
                    </button>
                  </div>
                </div>
              )}

              {/* Sections 12, 13 & 14: Dispatch, Tracking Checkpoints, Delivery Confirmation */}
              {['packed', 'ready_for_dispatch', 'ready_for_pickup', 'dispatched', 'out_for_delivery', 'partially_delivered'].includes(order.status) && (
                <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <Truck className="w-4 h-4 text-sky-600" /> 12. {L('Dispatch / Partial Dispatch', 'डिस्पैच प्रबंधन')}
                    </h4>
                    <input value={dispTransport} onChange={(e) => setDispTransport(e.target.value)} placeholder={L('Transport / Carrier', 'ट्रांसपोर्ट नाम')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <div className="grid grid-cols-2 gap-2">
                      <input value={dispTracking} onChange={(e) => setDispTracking(e.target.value)} placeholder={L('Tracking No / LR', 'ट्रैकिंग नंबर')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                      <input value={dispVehicle} onChange={(e) => setDispVehicle(e.target.value)} placeholder={L('Vehicle No', 'वाहन नंबर')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                    </div>
                    <input value={dispNotes} onChange={(e) => setDispNotes(e.target.value)} placeholder={L('Dispatch notes...', 'डिस्पैच नोट्स...')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <div className="space-y-1 max-h-24 overflow-y-auto">
                      {items.map((i) => (
                        <div key={String(i.productId)} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate">{i.name}</span>
                          <input
                            type="number"
                            min={0}
                            value={dispQtyMap[String(i.productId)] ?? 0}
                            onChange={(e) => setDispQtyMap({ ...dispQtyMap, [String(i.productId)]: Number(e.target.value || 0) })}
                            className="w-16 px-2 py-1 rounded border border-slate-200"
                          />
                        </div>
                      ))}
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/dispatch`, {
                            transportName: dispTransport || undefined,
                            trackingNumber: dispTracking || undefined,
                            vehicleNumber: dispVehicle || undefined,
                            notes: dispNotes || undefined,
                            items: Object.entries(dispQtyMap)
                              .filter(([, q]) => q > 0)
                              .map(([productId, quantity]) => ({ productId, quantity })),
                          })).data
                        )
                      }
                      className="w-full py-2 rounded-xl bg-sky-600 text-white font-bold"
                    >
                      {L('Dispatch Shipment', 'शिपमेंट डिस्पैच करें')}
                    </button>
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <MapPin className="w-4 h-4 text-blue-600" /> 13. {L('Live Tracking Checkpoints', 'लाइव ट्रैकिंग अपडेट')}
                    </h4>
                    <select value={trackStatus} onChange={(e) => setTrackStatus(e.target.value as typeof trackStatus)} className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white">
                      <option value="picked_up">picked_up</option>
                      <option value="in_transit">in_transit</option>
                      <option value="out_for_delivery">out_for_delivery</option>
                      <option value="exception">exception</option>
                    </select>
                    <input value={trackLocation} onChange={(e) => setTrackLocation(e.target.value)} placeholder={L('Current City / Hub', 'वर्तमान स्थान')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <input value={trackNote} onChange={(e) => setTrackNote(e.target.value)} placeholder={L('Checkpoint remark...', 'ट्रैकिंग विवरण...')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <button
                      disabled={busy || trackNote.trim().length < 2}
                      onClick={() => runAction(async () => (await api.post(`/wholesalers/b2b-orders/${orderId}/tracking`, { status: trackStatus, location: trackLocation || undefined, note: trackNote })).data)}
                      className="w-full py-2 rounded-xl bg-blue-600 text-white font-bold disabled:opacity-40"
                    >
                      {L('Add Tracking Checkpoint', 'चेकपॉइंट जोड़ें')}
                    </button>
                    {delivery?.timeline?.length > 0 && (
                      <div className="text-[11px] space-y-1 max-h-24 overflow-y-auto pt-1 border-t">
                        {(delivery.timeline as Array<{ status: string; note?: string; timestamp?: string }>).map((t, idx) => (
                          <div key={idx} className="text-slate-600">• <b>{t.status}</b>: {t.note}</div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                    <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" /> 14. {L('Delivery Confirmation (Full/Partial)', 'डिलीवरी पुष्टि')}
                    </h4>
                    <input value={delRecipient} onChange={(e) => setDelRecipient(e.target.value)} placeholder={L('Receiver Name', 'प्राप्तकर्ता का नाम')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <input value={delNotes} onChange={(e) => setDelNotes(e.target.value)} placeholder={L('POD / Delivery notes...', 'POD नोट्स...')} className="w-full px-3 py-2 rounded-xl border border-slate-200" />
                    <label className="flex items-center gap-2 font-semibold">
                      <input type="checkbox" checked={delOtpVerified} onChange={(e) => setDelOtpVerified(e.target.checked)} />
                      {L('OTP / Receiver Verified', 'OTP / प्राप्तकर्ता सत्यापित')}
                    </label>
                    <div className="space-y-1 max-h-20 overflow-y-auto">
                      {items.map((i) => (
                        <div key={String(i.productId)} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="truncate">{i.name}</span>
                          <input
                            type="number"
                            min={0}
                            value={delQtyMap[String(i.productId)] ?? 0}
                            onChange={(e) => setDelQtyMap({ ...delQtyMap, [String(i.productId)]: Number(e.target.value || 0) })}
                            className="w-16 px-2 py-1 rounded border border-slate-200"
                          />
                        </div>
                      ))}
                    </div>
                    <button
                      disabled={busy || delRecipient.trim().length < 2}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/delivery-confirmation`, {
                            recipientName: delRecipient,
                            notes: delNotes || undefined,
                            otpVerified: delOtpVerified,
                            deliveredItems: Object.entries(delQtyMap).map(([productId, deliveredQty]) => ({ productId, deliveredQty })),
                          })).data
                        )
                      }
                      className="w-full py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-40"
                    >
                      {L('Confirm Delivery', 'डिलीवरी पुष्ट करें')}
                    </button>
                  </div>
                </div>
              )}

              {/* Sections 15, 16, 17, 18: Discrepancies, Order Returns, Tax Invoice & Delivery Challan */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4 text-amber-600" /> 15 & 16. {L('Discrepancies & Order Returns', 'मात्रा विसंगति और ऑर्डर रिटर्न')}
                  </h4>
                  <div className="grid grid-cols-2 gap-2">
                    <select value={discProdId} onChange={(e) => setDiscProdId(e.target.value)} className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white">
                      {items.map((i) => <option key={String(i.productId)} value={String(i.productId)}>{i.name}</option>)}
                    </select>
                    <select value={discType} onChange={(e) => setDiscType(e.target.value as typeof discType)} className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white">
                      <option value="short_qty">short_qty</option>
                      <option value="excess_qty">excess_qty</option>
                      <option value="damaged">damaged</option>
                      <option value="wrong_product">wrong_product</option>
                      <option value="expired">expired</option>
                      <option value="missing">missing</option>
                    </select>
                    <input type="number" min={0} value={discActualQty} onChange={(e) => setDiscActualQty(Number(e.target.value || 0))} placeholder={L('Actual Qty', 'वास्तविक मात्रा')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                    <input value={discRemarks} onChange={(e) => setDiscRemarks(e.target.value)} placeholder={L('Discrepancy remark...', 'विसंगति विवरण...')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                  </div>
                  <button
                    disabled={busy || !discProdId || discRemarks.trim().length < 3}
                    onClick={() =>
                      runAction(async () =>
                        (await api.post(`/wholesalers/b2b-orders/${orderId}/discrepancies`, {
                          productId: discProdId,
                          actualQty: discActualQty,
                          type: discType,
                          remarks: discRemarks,
                        })).data
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-amber-600 text-white font-bold disabled:opacity-40"
                  >
                    {L('Report Discrepancy', 'विसंगति दर्ज करें')}
                  </button>
                  {order.b2bFulfillment?.discrepancies?.length > 0 && (
                    <div className="space-y-1.5 border-t pt-2">
                      {(order.b2bFulfillment.discrepancies as Array<{ discrepancyId: string; type: string; status: string; remarks: string }>).map((d) => (
                        <div key={d.discrepancyId} className="flex items-center justify-between p-2 rounded-xl bg-amber-50/70 border border-amber-100">
                          <div>
                            <b>{d.discrepancyId}</b> ({d.type}) — {d.status}
                            <div className="text-[11px] text-slate-600">{d.remarks}</div>
                          </div>
                          {d.status === 'open' && (
                            <button
                              onClick={() =>
                                runAction(async () =>
                                  (await api.patch(`/wholesalers/b2b-orders/${orderId}/discrepancies/${d.discrepancyId}`, {
                                    status: 'accepted_credit',
                                    resolutionNotes: 'Accepted by wholesaler after verification',
                                  })).data
                                )
                              }
                              className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white font-bold"
                            >
                              {L('Accept Credit', 'क्रेडिट स्वीकृत')}
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                  {orderReturns.length > 0 && (
                    <div className="space-y-1 border-t pt-2">
                      <div className="font-bold text-slate-700">{L('Order Returns', 'ऑर्डर रिटर्न')}:</div>
                      {orderReturns.map((r) => (
                        <div key={r._id} className="p-2 rounded-xl bg-rose-50 border border-rose-100 flex justify-between">
                          <span><b>{r.returnNumber}</b> · {r.reason}</span>
                          <span className="font-bold uppercase">{r.status}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                    <FileText className="w-4 h-4 text-blue-600" /> 17 & 18. {L('GST Tax Invoice & Delivery Challan', 'GST चालान और डिलीवरी चालान')}
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => downloadPdf('invoice', 'TAX-INVOICE')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold">
                      <Download className="w-3.5 h-3.5" /> {L('Tax Invoice PDF', 'टैक्स चालान PDF')}
                    </button>
                    <button onClick={() => downloadPdf('challan', 'CHALLAN')} className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold">
                      <Download className="w-3.5 h-3.5" /> {L('Delivery Challan PDF', 'डिलीवरी चालान PDF')}
                    </button>
                  </div>
                  <div className="space-y-1.5 pt-2 border-t border-slate-100">
                    {invoices.length === 0 ? (
                      <div className="text-slate-500">{L('No documents generated yet. Click PDF buttons above to issue automatically.', 'अभी कोई दस्तावेज़ नहीं बना है।')}</div>
                    ) : (
                      invoices.map((inv) => (
                        <div key={inv._id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between">
                          <div>
                            <div className="font-bold text-slate-900">{inv.invoiceNumber}</div>
                            <div className="text-[11px] text-slate-500 uppercase">{inv.documentType} · {inv.status}</div>
                          </div>
                          <div className="font-extrabold text-slate-900">{fmtInr(inv.totalPaise)}</div>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              </div>

              {/* Sections 19 & 20: Payments, Credit Ledger & Activity Timeline */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-3">
                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                    <IndianRupee className="w-4 h-4 text-emerald-600" /> 19. {L('Verified Payments & Supplier Credit', 'सत्यापित भुगतान व क्रेडिट लेज़र')}
                  </h4>
                  {creditAccount && (
                    <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200 flex justify-between font-bold text-blue-900">
                      <span>{L('Credit Limit', 'क्रेडिट सीमा')}: {fmtInr(creditAccount.creditLimitPaise)}</span>
                      <span>{L('Outstanding', 'बकाया')}: {fmtInr(creditAccount.outstandingPaise)}</span>
                    </div>
                  )}
                  <div className="grid grid-cols-3 gap-2">
                    <input value={payAmountInr} onChange={(e) => setPayAmountInr(e.target.value)} placeholder={L('Amount (INR)', 'राशि (₹)')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                    <select value={payMode} onChange={(e) => setPayMode(e.target.value as typeof payMode)} className="px-2.5 py-2 rounded-xl border border-slate-200 bg-white">
                      <option value="upi">UPI</option>
                      <option value="bank_transfer">Bank Transfer</option>
                      <option value="cash">Cash</option>
                      <option value="netbanking">Netbanking</option>
                    </select>
                    <input value={payRef} onChange={(e) => setPayRef(e.target.value)} placeholder={L('UTR / Ref No', 'UTR / रेफ नं')} className="px-2.5 py-2 rounded-xl border border-slate-200" />
                  </div>
                  <div className="flex gap-2">
                    <input value={payNotes} onChange={(e) => setPayNotes(e.target.value)} placeholder={L('Payment note...', 'भुगतान नोट...')} className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200" />
                    <button
                      disabled={busy || payRef.trim().length < 3 || Number(payAmountInr) <= 0}
                      onClick={() =>
                        runAction(async () =>
                          (await api.post(`/wholesalers/b2b-orders/${orderId}/payments`, {
                            amountPaise: Math.round(Number(payAmountInr) * 100),
                            mode: payMode,
                            transactionRef: payRef,
                            idempotencyKey: `pay_${orderId}_${payRef}`,
                            notes: payNotes || undefined,
                          })).data
                        )
                      }
                      className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-bold disabled:opacity-40"
                    >
                      {L('Verify Payment', 'भुगतान दर्ज करें')}
                    </button>
                  </div>
                  {payments.length > 0 && (
                    <div className="space-y-1 border-t pt-2">
                      {payments.map((p) => (
                        <div key={p._id} className="flex justify-between text-[11px] bg-emerald-50/60 p-2 rounded-lg">
                          <span><b>{p.paymentRef}</b> ({p.mode}) · {p.transactionId || '-'}</span>
                          <span className="font-bold text-emerald-700">{fmtInr(p.amountPaise)} ({p.status})</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {creditTxns.length > 0 && (
                    <div className="space-y-1 border-t pt-2">
                      {creditTxns.map((ct) => (
                        <div key={ct._id} className="flex justify-between text-[11px] text-slate-600">
                          <span>{ct.type} · {ct.reference}</span>
                          <b>{fmtInr(ct.amountPaise)}</b>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="bg-white rounded-2xl p-4 border border-slate-200 space-y-2.5">
                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center gap-1.5">
                    <PackageX className="w-4 h-4 text-slate-600" /> 20. {L('Status Activity Timeline & Documents', 'स्थिति गतिविधि और दस्तावेज़')}
                  </h4>
                  <div className="space-y-1.5 max-h-56 overflow-y-auto">
                    {((order.statusHistory || []) as Array<{ status: string; timestamp: string; note?: string; actorName?: string }>).map((h, i) => (
                      <div key={i} className="p-2 rounded-xl bg-slate-50 border border-slate-100">
                        <div className="flex justify-between font-bold text-slate-800">
                          <span className="uppercase">{h.status.replace(/_/g, ' ')}</span>
                          <span className="text-[11px] text-slate-400 font-normal">{fmtDate(h.timestamp)}</span>
                        </div>
                        {h.note && <div className="text-[11px] text-slate-600 mt-0.5">{h.note}</div>}
                        {h.actorName && <div className="text-[10px] text-slate-400">{L('By', 'द्वारा')}: {h.actorName}</div>}
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
