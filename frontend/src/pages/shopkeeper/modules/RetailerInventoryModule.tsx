import React, { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  BadgeIndianRupee,
  BarChart3,
  Boxes,
  Calendar,
  CalendarClock,
  CheckCircle2,
  Download,
  History,
  Layers,
  Package,
  PackageCheck,
  PackagePlus,
  PackageX,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Warehouse,
  XCircle,
} from 'lucide-react';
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
import { api, getApiError } from '../../../services/api';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';

export type InventorySubTab =
  | 'inventory_overview'
  | 'current_stock'
  | 'add_stock'
  | 'stock_in'
  | 'stock_out'
  | 'stock_adjustment'
  | 'low_stock'
  | 'out_of_stock'
  | 'stock_transfer'
  | 'batch_management'
  | 'expiry_tracking'
  | 'inventory_history'
  | 'stock_valuation'
  | 'stock_reports'
  | 'inventory_settings';

const INV_SECTIONS: Array<{ id: InventorySubTab; en: string; hi: string }> = [
  { id: 'inventory_overview', en: 'Overview', hi: 'अवलोकन' },
  { id: 'current_stock', en: 'Current Stock', hi: 'वर्तमान स्टॉक' },
  { id: 'add_stock', en: 'Add Stock', hi: 'स्टॉक जोड़ें' },
  { id: 'stock_in', en: 'Stock In', hi: 'स्टॉक इन' },
  { id: 'stock_out', en: 'Stock Out', hi: 'स्टॉक आउट' },
  { id: 'stock_adjustment', en: 'Adjustments', hi: 'समायोजन' },
  { id: 'low_stock', en: 'Low Stock', hi: 'कम स्टॉक' },
  { id: 'out_of_stock', en: 'Out of Stock', hi: 'स्टॉक समाप्त' },
  { id: 'stock_transfer', en: 'Transfers', hi: 'ट्रांसफर' },
  { id: 'batch_management', en: 'Batches', hi: 'बैच' },
  { id: 'expiry_tracking', en: 'Expiry', hi: 'एक्सपायरी' },
  { id: 'inventory_history', en: 'History', hi: 'इतिहास' },
  { id: 'stock_valuation', en: 'Valuation', hi: 'मूल्यांकन' },
  { id: 'stock_reports', en: 'Reports', hi: 'रिपोर्ट्स' },
  { id: 'inventory_settings', en: 'Settings', hi: 'सेटिंग्स' },
];

const CHART_COLORS = ['#2563eb', '#0ea5e9', '#10b981', '#f59e0b', '#ef4444', '#6366f1', '#ec4899', '#64748b'];

export function RetailerInventoryModule({
  activeSection,
  onNavigateSection,
  onNavigateGlobalTab,
  isHindi,
  onNotifySuccess,
  onNotifyError,
}: {
  activeSection: InventorySubTab;
  onNavigateSection: (sub: InventorySubTab) => void;
  onNavigateGlobalTab: (tab: string) => void;
  isHindi: boolean;
  onNotifySuccess: (msg: string) => void;
  onNotifyError: (msg: string) => void;
}) {
  const qc = useQueryClient();

  // Shared Date Range & Filter State
  const [datePreset, setDatePreset] = useState('last_30_days');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [rawSearch, setRawSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [stockFilter, setStockFilter] = useState('all');
  const [warehouseFilter, setWarehouseFilter] = useState('');
  const [sortBy, setSortBy] = useState('updated_desc');
  const [page, setPage] = useState(1);
  const [expiryBucket, setExpiryBucket] = useState('all');
  const [historyType, setHistoryType] = useState('all');

  useEffect(() => {
    const t = window.setTimeout(() => {
      setDebouncedSearch(rawSearch.trim());
      setPage(1);
    }, 300);
    return () => window.clearTimeout(t);
  }, [rawSearch]);

  // Queries
  const warehousesQ = useQuery({
    queryKey: ['retailer-inv-warehouses'],
    queryFn: async () => (await api.get('/retailer/inventory/warehouses')).data.data,
  });

  const overviewQ = useQuery({
    queryKey: ['retailer-inv-overview', datePreset, customFrom, customTo],
    queryFn: async () =>
      (
        await api.get('/retailer/inventory/overview', {
          params: {
            preset: datePreset,
            from: datePreset === 'custom' ? customFrom || undefined : undefined,
            to: datePreset === 'custom' ? customTo || undefined : undefined,
          },
        })
      ).data.data,
    enabled: activeSection === 'inventory_overview',
  });

  const currentStockQ = useQuery({
    queryKey: ['retailer-inv-current-stock', debouncedSearch, stockFilter, warehouseFilter, sortBy, page],
    queryFn: async () =>
      (
        await api.get('/retailer/inventory/current-stock', {
          params: {
            search: debouncedSearch || undefined,
            stockStatus: stockFilter !== 'all' ? stockFilter : undefined,
            warehouseId: warehouseFilter || undefined,
            sortBy,
            page,
            limit: 15,
          },
        })
      ).data.data,
  });

  const lowStockQ = useQuery({
    queryKey: ['retailer-inv-low-stock'],
    queryFn: async () => (await api.get('/retailer/inventory/low-stock')).data.data,
    enabled: activeSection === 'low_stock',
  });

  const outOfStockQ = useQuery({
    queryKey: ['retailer-inv-out-of-stock'],
    queryFn: async () => (await api.get('/retailer/inventory/out-of-stock')).data.data,
    enabled: activeSection === 'out_of_stock',
  });

  const stockInQ = useQuery({
    queryKey: ['retailer-inv-stock-in'],
    queryFn: async () => (await api.get('/retailer/inventory/stock-in', { params: { limit: 40 } })).data.data,
    enabled: activeSection === 'stock_in' || activeSection === 'add_stock',
  });

  const stockOutQ = useQuery({
    queryKey: ['retailer-inv-stock-out'],
    queryFn: async () => (await api.get('/retailer/inventory/stock-out', { params: { limit: 40 } })).data.data,
    enabled: activeSection === 'stock_out',
  });

  const adjustmentsQ = useQuery({
    queryKey: ['retailer-inv-adjustments'],
    queryFn: async () => (await api.get('/retailer/inventory/adjustments')).data.data,
    enabled: activeSection === 'stock_adjustment',
  });

  const transfersQ = useQuery({
    queryKey: ['retailer-inv-transfers'],
    queryFn: async () => (await api.get('/retailer/inventory/transfers')).data.data,
    enabled: activeSection === 'stock_transfer',
  });

  const batchesQ = useQuery({
    queryKey: ['retailer-inv-batches', debouncedSearch, warehouseFilter],
    queryFn: async () =>
      (
        await api.get('/retailer/inventory/batches', {
          params: { search: debouncedSearch || undefined, warehouseId: warehouseFilter || undefined },
        })
      ).data.data,
    enabled: activeSection === 'batch_management' || activeSection === 'stock_adjustment' || activeSection === 'stock_out' || activeSection === 'stock_transfer',
  });

  const expiryQ = useQuery({
    queryKey: ['retailer-inv-expiry', expiryBucket],
    queryFn: async () =>
      (await api.get('/retailer/inventory/expiry', { params: { bucket: expiryBucket !== 'all' ? expiryBucket : undefined } })).data.data,
    enabled: activeSection === 'expiry_tracking',
  });

  const historyQ = useQuery({
    queryKey: ['retailer-inv-history', historyType, debouncedSearch],
    queryFn: async () =>
      (
        await api.get('/retailer/inventory/history', {
          params: {
            movementType: historyType !== 'all' ? historyType : undefined,
            search: debouncedSearch || undefined,
            limit: 40,
          },
        })
      ).data.data,
    enabled: activeSection === 'inventory_history',
  });

  const valuationQ = useQuery({
    queryKey: ['retailer-inv-valuation'],
    queryFn: async () => (await api.get('/retailer/inventory/valuation')).data.data,
    enabled: activeSection === 'stock_valuation',
  });

  const reportsQ = useQuery({
    queryKey: ['retailer-inv-reports', datePreset, customFrom, customTo],
    queryFn: async () =>
      (
        await api.get('/retailer/inventory/reports', {
          params: {
            preset: datePreset,
            from: datePreset === 'custom' ? customFrom || undefined : undefined,
            to: datePreset === 'custom' ? customTo || undefined : undefined,
          },
        })
      ).data.data,
    enabled: activeSection === 'stock_reports',
  });

  const settingsQ = useQuery({
    queryKey: ['retailer-inv-settings'],
    queryFn: async () => (await api.get('/retailer/inventory/settings')).data.data,
    enabled: activeSection === 'inventory_settings',
  });

  // Form states
  const [addForm, setAddForm] = useState({
    productId: '',
    variantId: '',
    quantity: '10',
    damagedQty: '0',
    batchNo: `B-${Date.now().toString(36).toUpperCase().slice(-5)}`,
    manufacturingDate: '',
    expiryDate: '',
    purchaseRupees: '',
    supplierName: '',
    warehouseId: '',
    invoiceNumber: '',
    purchaseReference: '',
    sourceType: 'manual' as 'manual' | 'b2b_purchase' | 'opening_stock',
    status: 'accepted' as 'accepted' | 'pending' | 'draft',
    notes: '',
  });
  const [reviewAddStep, setReviewAddStep] = useState(false);

  const [outForm, setOutForm] = useState({
    productId: '',
    variantId: '',
    quantity: '1',
    warehouseId: '',
    batchId: '',
    sourceType: 'manual_adjustment' as 'manual_adjustment' | 'damaged' | 'expired' | 'supplier_return' | 'b2b_issue' | 'other',
    reason: '',
    referenceId: '',
  });

  const [adjForm, setAdjForm] = useState({
    productId: '',
    batchId: '',
    warehouseId: '',
    physicallyCountedStock: '0',
    adjustmentType: 'physical_count' as 'increase' | 'decrease' | 'damaged' | 'expired' | 'missing' | 'physical_count' | 'data_correction',
    reason: '',
  });

  const [newWarehouseForm, setNewWarehouseForm] = useState({
    name: '',
    locationType: 'backroom' as 'backroom' | 'branch' | 'warehouse' | 'cold_storage',
    address: '',
  });

  const [transferForm, setTransferForm] = useState({
    sourceWarehouseId: '',
    destinationWarehouseId: '',
    productId: '',
    batchId: '',
    requestedQty: '5',
    notes: '',
  });

  const [receiveTransferModal, setReceiveTransferModal] = useState<{
    transferId: string;
    inTransitQty: number;
    receivedQty: string;
    damagedQty: string;
    notes: string;
  } | null>(null);

  const [settingsForm, setSettingsForm] = useState({
    defaultLowStockThreshold: '10',
    expiryAlertWindowsDays: '3,7,15,30',
    requireReceiptApproval: false,
    requireAdjustmentApprovalThreshold: '100',
    requireTransferApproval: false,
    blockExpiredBatchSale: true,
    allocationPolicy: 'fefo' as 'fefo' | 'fifo',
    valuationMethod: 'weighted_average' as 'weighted_average' | 'fifo',
    autoMarkOutOfStock: true,
  });

  useEffect(() => {
    const s = settingsQ.data?.settings;
    if (s) {
      setSettingsForm({
        defaultLowStockThreshold: String(s.defaultLowStockThreshold ?? 10),
        expiryAlertWindowsDays: Array.isArray(s.expiryAlertWindowsDays) ? s.expiryAlertWindowsDays.join(',') : '3,7,15,30',
        requireReceiptApproval: Boolean(s.requireReceiptApproval),
        requireAdjustmentApprovalThreshold: String(s.requireAdjustmentApprovalThreshold ?? 100),
        requireTransferApproval: Boolean(s.requireTransferApproval),
        blockExpiredBatchSale: s.blockExpiredBatchSale !== false,
        allocationPolicy: s.allocationPolicy || 'fefo',
        valuationMethod: s.valuationMethod || 'weighted_average',
        autoMarkOutOfStock: s.autoMarkOutOfStock !== false,
      });
    }
  }, [settingsQ.data]);

  const invalidateAllInventory = async () => {
    await qc.invalidateQueries({
      predicate: (q) => String(q.queryKey[0] ?? '').startsWith('retailer-inv-') || String(q.queryKey[0] ?? '') === 'shopkeeper-products',
    });
  };

  const stockProducts = useMemo(
    () => (currentStockQ.data?.items || []) as Array<{
      _id: string;
      name: string;
      sku: string;
      barcode?: string;
      image?: string;
      categoryName: string;
      brand: string;
      unit: string;
      packSize: string;
      totalStock: number;
      reservedStock: number;
      availableStock: number;
      incomingStock: number;
      reorderLevel: number;
      stockStatus: string;
      warehouses: string[];
      batchNumbers: string[];
      variants: Array<{ variantId: string; label: string; sku: string; stockQty: number }>;
      wholesalePricePaise?: number | null;
      lastUpdated?: string;
    }>,
    [currentStockQ.data]
  );

  const selectedAddProduct = useMemo(
    () => stockProducts.find((p) => p._id === addForm.productId) || null,
    [stockProducts, addForm.productId]
  );

  const selectedAdjProduct = useMemo(
    () => stockProducts.find((p) => p._id === adjForm.productId) || null,
    [stockProducts, adjForm.productId]
  );

  const selectedAdjBatch = useMemo(() => {
    if (!adjForm.batchId || !Array.isArray(batchesQ.data)) return null;
    return (batchesQ.data as Array<{ _id: string; remainingQty: number; batchNo: string }>).find((b) => b._id === adjForm.batchId) || null;
  }, [batchesQ.data, adjForm.batchId]);

  const recordedQtyForAdj = selectedAdjBatch ? selectedAdjBatch.remainingQty : selectedAdjProduct?.totalStock ?? 0;
  const diffPreviewForAdj = Number(adjForm.physicallyCountedStock || 0) - recordedQtyForAdj;

  const warehouses = (warehousesQ.data || []) as Array<{
    _id: string;
    code: string;
    name: string;
    locationType: string;
    isPrimary: boolean;
  }>;

  const downloadCsv = async (path: string, filename: string) => {
    try {
      const resp = await api.get(path, { responseType: 'blob' });
      const blob = new Blob([resp.data], { type: 'text/csv;charset=utf-8;' });
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      a.click();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      onNotifyError(getApiError(err));
    }
  };

  return (
    <div className="space-y-5">
      {/* Sub-navigation Strip */}
      <Card className="p-3 bg-gradient-to-r from-sky-50/70 via-white to-blue-50/60 border-sky-200/80">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
          <div>
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Warehouse className="w-5 h-5 text-blue-600" />
              {isHindi ? 'इन्वेंटरी प्रबंधन प्रणाली' : 'Enterprise Store Inventory Management'}
            </h2>
            <p className="text-xs text-slate-500">
              {isHindi
                ? 'रीयल-टाइम स्टॉक, FEFO बैच, एक्सपायरी, B2C बिक्री एवं B2B GRN नियंत्रण'
                : 'Real-time store stock, FEFO batch & expiry tracking, atomic reservations, B2C/POS & B2B GRN synchronization'}
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={invalidateAllInventory}>
            <RefreshCw className="w-3.5 h-3.5 mr-1" />
            {isHindi ? 'रीफ़्रेश करें' : 'Sync Now'}
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {INV_SECTIONS.map((s) => {
            const active = activeSection === s.id;
            return (
              <button
                key={s.id}
                type="button"
                onClick={() => onNavigateSection(s.id)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition-all ${
                  active
                    ? 'bg-gradient-to-r from-blue-700 to-sky-600 text-white shadow-sm'
                    : 'bg-white border border-slate-200 text-slate-600 hover:border-blue-300 hover:text-blue-700'
                }`}
              >
                {isHindi ? s.hi : s.en}
              </button>
            );
          })}
        </div>
      </Card>

      {/* 1. INVENTORY OVERVIEW */}
      {activeSection === 'inventory_overview' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-1.5">
              {[
                ['today', isHindi ? 'आज' : 'Today'],
                ['yesterday', isHindi ? 'कल' : 'Yesterday'],
                ['last_7_days', isHindi ? '7 दिन' : 'Last 7 Days'],
                ['last_30_days', isHindi ? '30 दिन' : 'Last 30 Days'],
                ['this_month', isHindi ? 'इस माह' : 'This Month'],
                ['last_month', isHindi ? 'पिछला माह' : 'Last Month'],
                ['this_year', isHindi ? 'इस वर्ष' : 'This Year'],
                ['custom', isHindi ? 'कस्टम' : 'Custom Range'],
              ].map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setDatePreset(id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold ${
                    datePreset === id ? 'bg-blue-700 text-white' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
            {datePreset === 'custom' && (
              <div className="flex items-center gap-2 text-xs">
                <Calendar className="w-4 h-4 text-slate-400" />
                <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="px-2 py-1 border rounded-lg" />
                <span>to</span>
                <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="px-2 py-1 border rounded-lg" />
              </div>
            )}
          </Card>

          {overviewQ.isLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">Loading real-time inventory analytics...</Card>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
                {[
                  { label: isHindi ? 'कुल उत्पाद' : 'Total Products', val: overviewQ.data?.kpis?.totalProducts ?? 0, target: 'current_stock' as InventorySubTab, color: 'text-slate-900' },
                  { label: isHindi ? 'सक्रिय SKU' : 'Total Active SKUs', val: overviewQ.data?.kpis?.totalActiveSkus ?? 0, target: 'current_stock' as InventorySubTab, color: 'text-blue-700' },
                  { label: isHindi ? 'कुल स्टॉक मात्रा' : 'Total Stock Qty', val: overviewQ.data?.kpis?.totalStockQty ?? 0, target: 'current_stock' as InventorySubTab, color: 'text-slate-900' },
                  { label: isHindi ? 'उपलब्ध स्टॉक' : 'Available Stock', val: overviewQ.data?.kpis?.availableStockQty ?? 0, target: 'current_stock' as InventorySubTab, color: 'text-emerald-700' },
                  { label: isHindi ? 'आरक्षित स्टॉक' : 'Reserved Stock', val: overviewQ.data?.kpis?.reservedStockQty ?? 0, target: 'inventory_history' as InventorySubTab, color: 'text-indigo-700' },
                  { label: isHindi ? 'आगामी स्टॉक (PO)' : 'Incoming Stock', val: overviewQ.data?.kpis?.incomingStockQty ?? 0, target: 'stock_in' as InventorySubTab, color: 'text-sky-700' },
                  { label: isHindi ? 'कम स्टॉक उत्पाद' : 'Low Stock Products', val: overviewQ.data?.kpis?.lowStockProducts ?? 0, target: 'low_stock' as InventorySubTab, color: 'text-amber-600' },
                  { label: isHindi ? 'स्टॉक समाप्त' : 'Out-of-Stock Products', val: overviewQ.data?.kpis?.outOfStockProducts ?? 0, target: 'out_of_stock' as InventorySubTab, color: 'text-rose-600' },
                  { label: isHindi ? 'शीघ्र एक्सपायर' : 'Expiring Soon', val: overviewQ.data?.kpis?.expiringSoonProducts ?? 0, target: 'expiry_tracking' as InventorySubTab, color: 'text-amber-700' },
                  { label: isHindi ? 'एक्सपायर्ड उत्पाद' : 'Expired Products', val: overviewQ.data?.kpis?.expiredProducts ?? 0, target: 'expiry_tracking' as InventorySubTab, color: 'text-rose-700' },
                  { label: isHindi ? 'कुल स्टॉक मूल्य' : 'Total Stock Value', val: formatINR(overviewQ.data?.kpis?.totalStockValuePaise ?? 0), target: 'stock_valuation' as InventorySubTab, color: 'text-emerald-800' },
                  { label: isHindi ? 'कुल स्टॉक इन' : 'Total Stock In', val: overviewQ.data?.kpis?.totalStockInQty ?? 0, target: 'stock_in' as InventorySubTab, color: 'text-blue-700' },
                  { label: isHindi ? 'कुल स्टॉक आउट' : 'Total Stock Out', val: overviewQ.data?.kpis?.totalStockOutQty ?? 0, target: 'stock_out' as InventorySubTab, color: 'text-slate-700' },
                  { label: isHindi ? 'लंबित रसीदें' : 'Pending Receipts', val: overviewQ.data?.kpis?.pendingStockReceipts ?? 0, target: 'stock_in' as InventorySubTab, color: 'text-amber-700' },
                  { label: isHindi ? 'लंबित ट्रांसफर' : 'Pending Transfers', val: overviewQ.data?.kpis?.pendingStockTransfers ?? 0, target: 'stock_transfer' as InventorySubTab, color: 'text-indigo-700' },
                ].map((k, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => onNavigateSection(k.target)}
                    className="text-left p-3.5 rounded-2xl bg-white border border-slate-200/80 hover:border-blue-400 hover:shadow-md transition-all"
                  >
                    <p className="text-[11px] font-bold text-slate-500">{k.label}</p>
                    <p className={`text-lg font-black mt-1 ${k.color}`}>{k.val}</p>
                  </button>
                ))}
              </div>

              {/* 9 Live Analytics Charts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '1. स्टॉक मूवमेंट ट्रेंड' : '1. Stock Movement Trends'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overviewQ.data?.charts?.stockMovementTrends || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Area type="monotone" dataKey="stockIn" stroke="#10b981" fill="#d1fae5" name="Stock In" />
                        <Area type="monotone" dataKey="stockOut" stroke="#ef4444" fill="#fee2e2" name="Stock Out" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '2. दैनिक स्टॉक इन बनाम स्टॉक आउट' : '2. Daily Stock In vs Stock Out'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.dailyStockInVsOut || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="stockIn" fill="#2563eb" name="In" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="stockOut" fill="#f59e0b" name="Out" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '3. श्रेणी-वार स्टॉक वितरण' : '3. Category-Wise Stock Distribution'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie
                          data={overviewQ.data?.charts?.categoryStockDistribution || []}
                          dataKey="units"
                          nameKey="category"
                          cx="50%"
                          cy="50%"
                          outerRadius={78}
                          label
                        >
                          {(overviewQ.data?.charts?.categoryStockDistribution || []).map((_: unknown, idx: number) => (
                            <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />
                          ))}
                        </Pie>
                        <Tooltip />
                      </PieChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '4. शीर्ष स्टॉक वाले उत्पाद' : '4. Top Stocked Products'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.topStockedProducts || []} layout="vertical">
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis type="number" tick={{ fontSize: 10 }} />
                        <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="availableStock" fill="#0ea5e9" name="Available" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '5. कम स्टॉक उत्पाद' : '5. Low Stock Products'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.lowStockProducts || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="sku" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="availableStock" fill="#ef4444" name="Available" />
                        <Bar dataKey="reorderLevel" fill="#94a3b8" name="Reorder Level" />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '6. एक्सपायरी स्थिति वितरण' : '6. Expiry Status Distribution'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.expiryStatusDistribution || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="bucket" tick={{ fontSize: 9 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="count" fill="#8b5cf6" name="Batches" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '7. इन्वेंटरी मूल्यांकन ट्रेंड' : '7. Inventory Valuation Trends'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <AreaChart data={overviewQ.data?.charts?.inventoryValuationTrends || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip formatter={(val: number) => formatINR(val)} />
                        <Area type="monotone" dataKey="estimatedValuePaise" stroke="#059669" fill="#a7f3d0" name="Value" />
                      </AreaChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '8. B2C बिक्री बनाम स्टॉक खपत' : '8. B2C Sales vs Stock Consumption'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.b2cSalesVsConsumption || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Bar dataKey="salesUnits" fill="#2563eb" name="Units Consumed" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>

                <Card className="p-4 lg:col-span-2">
                  <h4 className="text-xs font-black text-slate-900 mb-3">
                    {isHindi ? '9. B2B खरीद बनाम स्टॉक प्राप्ति (GRN)' : '9. B2B Purchase vs Stock Receipts'}
                  </h4>
                  <div className="h-56">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={overviewQ.data?.charts?.b2bPurchaseVsReceipts || []}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="date" tick={{ fontSize: 10 }} />
                        <YAxis tick={{ fontSize: 10 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="orderedUnits" fill="#6366f1" name="PO Ordered Units" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="receivedUnits" fill="#10b981" name="GRN Accepted Units" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </Card>
              </div>
            </>
          )}
        </div>
      )}

      {/* 2. CURRENT STOCK */}
      {activeSection === 'current_stock' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={rawSearch}
                onChange={(e) => setRawSearch(e.target.value)}
                placeholder={isHindi ? 'नाम, SKU, बारकोड या ब्रांड खोजें...' : 'Search name, SKU, barcode, brand...'}
                className="w-full pl-9 pr-3 py-2 border rounded-xl text-xs"
              />
            </div>
            <select value={stockFilter} onChange={(e) => { setStockFilter(e.target.value); setPage(1); }} className="px-3 py-2 border rounded-xl text-xs bg-white">
              <option value="all">{isHindi ? 'सभी स्टॉक स्थिति' : 'All Stock Status'}</option>
              <option value="in_stock">{isHindi ? 'स्टॉक में' : 'In Stock'}</option>
              <option value="low_stock">{isHindi ? 'कम स्टॉक' : 'Low Stock'}</option>
              <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
            </select>
            <select value={warehouseFilter} onChange={(e) => { setWarehouseFilter(e.target.value); setPage(1); }} className="px-3 py-2 border rounded-xl text-xs bg-white">
              <option value="">{isHindi ? 'सभी स्टोरेज स्थान' : 'All Warehouses'}</option>
              {warehouses.map((w) => (
                <option key={w._id} value={w._id}>{w.name}</option>
              ))}
            </select>
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value)} className="px-3 py-2 border rounded-xl text-xs bg-white">
              <option value="updated_desc">{isHindi ? 'नवीनतम अपडेट' : 'Recently Updated'}</option>
              <option value="stock_asc">{isHindi ? 'न्यूनतम उपलब्ध' : 'Lowest Available'}</option>
              <option value="stock_desc">{isHindi ? 'अधिकतम उपलब्ध' : 'Highest Available'}</option>
              <option value="name_asc">{isHindi ? 'नाम A-Z' : 'Name A-Z'}</option>
            </select>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-left text-slate-500">
                  <th className="py-2 pr-3">{isHindi ? 'उत्पाद / SKU' : 'Product / SKU'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'श्रेणी / ब्रांड' : 'Category / Brand'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'बैच / गोदाम' : 'Batches / Storage'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'कुल (On-Hand)' : 'On-Hand'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'आरक्षित' : 'Reserved'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'उपलब्ध' : 'Available'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'आगामी' : 'Incoming'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'रीऑर्डर सीमा' : 'Reorder'}</th>
                  <th className="py-2 pr-3">{isHindi ? 'स्थिति' : 'Status'}</th>
                  <th className="py-2 text-right">{isHindi ? 'कार्य' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody>
                {stockProducts.map((p) => (
                  <tr key={p._id} className="border-b border-slate-100 hover:bg-blue-50/30">
                    <td className="py-2.5 pr-3">
                      <div className="flex items-center gap-2">
                        {p.image ? <img src={p.image} alt="" className="w-8 h-8 rounded-lg object-cover border" /> : <Package className="w-6 h-6 text-slate-400" />}
                        <div>
                          <div className="font-bold text-slate-900">{p.name}</div>
                          <div className="font-mono text-[10px] text-slate-500">{p.sku} {p.barcode ? `• ${p.barcode}` : ''} • {p.packSize} ({p.unit})</div>
                        </div>
                      </div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div>{p.categoryName}</div>
                      <div className="text-[11px] text-slate-500">{p.brand}</div>
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="text-[11px] font-mono">{p.batchNumbers.slice(0, 2).join(', ') || '—'}</div>
                      <div className="text-[10px] text-slate-500">{p.warehouses.join(', ') || 'Main Store'}</div>
                    </td>
                    <td className="py-2.5 pr-3 font-bold">{p.totalStock} {p.unit}</td>
                    <td className="py-2.5 pr-3 text-indigo-700 font-semibold">{p.reservedStock}</td>
                    <td className="py-2.5 pr-3 font-black text-slate-900">{p.availableStock}</td>
                    <td className="py-2.5 pr-3 text-sky-700 font-semibold">{p.incomingStock}</td>
                    <td className="py-2.5 pr-3">
                      <button
                        type="button"
                        className="underline text-blue-700 font-bold"
                        onClick={async () => {
                          const next = window.prompt('Set reorder threshold units:', String(p.reorderLevel));
                          if (next === null) return;
                          const num = Number(next);
                          if (!Number.isInteger(num) || num < 0) return onNotifyError('Enter a valid non-negative integer');
                          try {
                            await api.patch(`/retailer/inventory/reorder-level/${p._id}`, { lowStockThreshold: num });
                            onNotifySuccess('Reorder threshold updated');
                            await invalidateAllInventory();
                          } catch (err) {
                            onNotifyError(getApiError(err));
                          }
                        }}
                      >
                        {p.reorderLevel}
                      </button>
                    </td>
                    <td className="py-2.5 pr-3">
                      <Badge tone={p.stockStatus === 'out_of_stock' ? 'red' : p.stockStatus === 'low_stock' ? 'amber' : 'green'}>
                        {p.stockStatus}
                      </Badge>
                    </td>
                    <td className="py-2.5 text-right space-x-1 whitespace-nowrap">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAddForm((f) => ({ ...f, productId: p._id }));
                          onNavigateSection('add_stock');
                        }}
                      >
                        + Stock
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setAdjForm((f) => ({ ...f, productId: p._id, physicallyCountedStock: String(p.totalStock) }));
                          onNavigateSection('stock_adjustment');
                        }}
                      >
                        Adjust
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {currentStockQ.data?.pagination && currentStockQ.data.pagination.pages > 1 && (
            <div className="flex items-center justify-between text-xs pt-2">
              <span>Page {page} / {currentStockQ.data.pagination.pages}</span>
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Prev</Button>
                <Button size="sm" variant="outline" disabled={page >= currentStockQ.data.pagination.pages} onClick={() => setPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 3. ADD STOCK (Validated receipt + Review before commit) */}
      {activeSection === 'add_stock' && (
        <Card className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
              <PackagePlus className="w-4 h-4 text-blue-600" />
              {isHindi ? 'नया स्टॉक जोड़ें (बैच रसीद सत्यापन)' : 'Add Stock via Verified Stock Receipt'}
            </h3>
            <span className="text-[11px] font-semibold text-slate-500">
              {isHindi ? 'केवल बैकएंड सत्यापित रसीद ही स्टॉक बढ़ाती है' : 'Atomic transactional receipt • Never creates unverified stock'}
            </span>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">{isHindi ? 'उत्पाद चुनें *' : 'Product *'}</label>
              <select
                value={addForm.productId}
                onChange={(e) => setAddForm({ ...addForm, productId: e.target.value, variantId: '' })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="">-- Select Product --</option>
                {stockProducts.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>
                ))}
              </select>
            </div>

            {selectedAddProduct && selectedAddProduct.variants.length > 0 && (
              <div>
                <label className="block font-bold mb-1">{isHindi ? 'वेरिएंट' : 'Variant'}</label>
                <select
                  value={addForm.variantId}
                  onChange={(e) => setAddForm({ ...addForm, variantId: e.target.value })}
                  className="w-full px-3 py-2 border rounded-xl bg-white"
                >
                  <option value="">Product Level / Default</option>
                  {selectedAddProduct.variants.map((v) => (
                    <option key={v.variantId} value={v.variantId}>{v.label} ({v.sku})</option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'स्टोरेज / गोदाम' : 'Warehouse / Location'}</label>
              <select
                value={addForm.warehouseId}
                onChange={(e) => setAddForm({ ...addForm, warehouseId: e.target.value })}
                className="w-full px-3 py-2 border rounded-xl bg-white"
              >
                <option value="">Primary Store Warehouse</option>
                {warehouses.map((w) => (
                  <option key={w._id} value={w._id}>{w.name} ({w.code})</option>
                ))}
              </select>
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'प्राप्त मात्रा *' : 'Received Quantity *'}</label>
              <input type="number" min={1} value={addForm.quantity} onChange={(e) => setAddForm({ ...addForm, quantity: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'क्षतिग्रस्त मात्रा' : 'Damaged / Rejected Qty'}</label>
              <input type="number" min={0} value={addForm.damagedQty} onChange={(e) => setAddForm({ ...addForm, damagedQty: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'बैच नंबर *' : 'Batch Number *'}</label>
              <input value={addForm.batchNo} onChange={(e) => setAddForm({ ...addForm, batchNo: e.target.value.toUpperCase() })} className="w-full px-3 py-2 border rounded-xl font-mono" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'निर्माण तिथि' : 'Manufacturing Date'}</label>
              <input type="date" value={addForm.manufacturingDate} onChange={(e) => setAddForm({ ...addForm, manufacturingDate: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'एक्सपायरी तिथि' : 'Expiry Date'}</label>
              <input type="date" value={addForm.expiryDate} onChange={(e) => setAddForm({ ...addForm, expiryDate: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'खरीद मूल्य (₹/इकाई)' : 'Purchase Cost (₹ / unit)'}</label>
              <input type="number" step="0.01" min={0} value={addForm.purchaseRupees} onChange={(e) => setAddForm({ ...addForm, purchaseRupees: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'आपूर्तिकर्ता / होलसेलर' : 'Supplier / Wholesaler'}</label>
              <input value={addForm.supplierName} onChange={(e) => setAddForm({ ...addForm, supplierName: e.target.value })} className="w-full px-3 py-2 border rounded-xl" placeholder="Wholesaler or Vendor Name" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'चालान संख्या / संदर्भ' : 'Invoice # / Purchase Ref'}</label>
              <input value={addForm.invoiceNumber} onChange={(e) => setAddForm({ ...addForm, invoiceNumber: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>

            <div>
              <label className="block font-bold mb-1">{isHindi ? 'स्रोत प्रकार' : 'Receipt Source'}</label>
              <select value={addForm.sourceType} onChange={(e) => setAddForm({ ...addForm, sourceType: e.target.value as typeof addForm.sourceType })} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="manual">Manual Stock Receipt</option>
                <option value="opening_stock">Opening Stock</option>
                <option value="b2b_purchase">Wholesaler Purchase</option>
              </select>
            </div>

            <div className="sm:col-span-2 lg:col-span-3">
              <label className="block font-bold mb-1">{isHindi ? 'टिप्पणी' : 'Receipt Notes'}</label>
              <input value={addForm.notes} onChange={(e) => setAddForm({ ...addForm, notes: e.target.value })} className="w-full px-3 py-2 border rounded-xl" placeholder="Delivery condition, vehicle or GRN notes..." />
            </div>
          </div>

          {!reviewAddStep ? (
            <div className="flex gap-2">
              <Button
                onClick={() => {
                  if (!addForm.productId || !addForm.batchNo.trim() || Number(addForm.quantity) <= 0) {
                    return onNotifyError('Please select product, quantity (>0), and batch number.');
                  }
                  setReviewAddStep(true);
                }}
              >
                {isHindi ? 'रसीद की समीक्षा करें' : 'Review Stock Receipt'}
              </Button>
            </div>
          ) : (
            <div className="p-4 rounded-2xl bg-blue-50 border border-blue-200 space-y-2 text-xs">
              <p className="font-black text-blue-950">
                Confirm Receipt: {selectedAddProduct?.name} • +{Math.max(0, Number(addForm.quantity) - Number(addForm.damagedQty || 0))} accepted units (Damaged: {addForm.damagedQty || 0}) • Batch {addForm.batchNo}
              </p>
              <div className="flex gap-2">
                <Button
                  onClick={async () => {
                    try {
                      await api.post('/retailer/inventory/stock-in', {
                        productId: addForm.productId,
                        variantId: addForm.variantId || undefined,
                        quantity: Number(addForm.quantity),
                        damagedQty: Number(addForm.damagedQty || 0),
                        batchNo: addForm.batchNo,
                        manufacturingDate: addForm.manufacturingDate || undefined,
                        expiryDate: addForm.expiryDate || undefined,
                        purchasePricePaise: addForm.purchaseRupees ? toPaiseInput(Number(addForm.purchaseRupees)) : undefined,
                        supplierName: addForm.supplierName || undefined,
                        warehouseId: addForm.warehouseId || undefined,
                        invoiceNumber: addForm.invoiceNumber || undefined,
                        purchaseReference: addForm.purchaseReference || addForm.invoiceNumber || undefined,
                        sourceType: addForm.sourceType,
                        notes: addForm.notes || undefined,
                        idempotencyKey: `UI-ADD-${addForm.productId}-${addForm.batchNo}-${Date.now()}`,
                      });
                      setReviewAddStep(false);
                      setAddForm((f) => ({ ...f, batchNo: `B-${Date.now().toString(36).toUpperCase().slice(-5)}`, notes: '' }));
                      onNotifySuccess(isHindi ? 'स्टॉक सफलतापूर्वक जोड़ा गया!' : 'Stock receipt committed & inventory updated!');
                      await invalidateAllInventory();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  <CheckCircle2 className="w-4 h-4 mr-1" />
                  {isHindi ? 'पुष्टि करें और स्टॉक जोड़ें' : 'Confirm & Commit Stock Addition'}
                </Button>
                <Button variant="outline" onClick={() => setReviewAddStep(false)}>
                  {isHindi ? 'संपादित करें' : 'Back to Edit'}
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 4. STOCK IN */}
      {activeSection === 'stock_in' && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black flex items-center gap-2">
              <ArrowDownToLine className="w-4 h-4 text-emerald-600" />
              {isHindi ? 'स्टॉक इन रसीद प्रबंधन' : 'Stock In Receipts (Manual, B2B GRN & Verified Returns)'}
            </h3>
            <Button size="sm" onClick={() => onNavigateSection('add_stock')}>
              <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'नई रसीद जोड़ें' : 'New Stock Receipt'}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Receipt ID</th>
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Source</th>
                  <th className="py-2 pr-3">Qty (Accepted)</th>
                  <th className="py-2 pr-3">Supplier / PO</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 pr-3">Date</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(stockInQ.data?.items || []).map((r: {
                  _id: string;
                  receiptId: string;
                  sourceType: string;
                  productId?: { name?: string; sku?: string };
                  batchNo: string;
                  quantityReceived: number;
                  quantityAccepted: number;
                  quantityDamaged: number;
                  supplierName?: string;
                  purchaseReference?: string;
                  grnNumber?: string;
                  status: string;
                  receivedAt: string;
                }) => (
                  <tr key={r._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold text-blue-700">{r.receiptId}</td>
                    <td className="py-2 pr-3">
                      <div className="font-bold">{r.productId?.name || 'Product'}</div>
                      <div className="text-[11px] font-mono text-slate-500">Batch: {r.batchNo}</div>
                    </td>
                    <td className="py-2 pr-3 uppercase font-semibold">{r.sourceType.replace(/_/g, ' ')}</td>
                    <td className="py-2 pr-3 font-bold">
                      {r.quantityAccepted} / {r.quantityReceived} {r.quantityDamaged > 0 && <span className="text-rose-600">({r.quantityDamaged} dmg)</span>}
                    </td>
                    <td className="py-2 pr-3">{r.supplierName || 'Manual'} {r.purchaseReference ? `(${r.purchaseReference})` : ''}</td>
                    <td className="py-2 pr-3"><Badge tone={r.status === 'accepted' ? 'green' : r.status === 'rejected' ? 'red' : 'amber'}>{r.status}</Badge></td>
                    <td className="py-2 pr-3 text-slate-500">{formatDateIST(r.receivedAt)}</td>
                    <td className="py-2 text-right space-x-1">
                      {['draft', 'pending', 'partially_received', 'received'].includes(r.status) && (
                        <>
                          <Button
                            size="sm"
                            onClick={async () => {
                              try {
                                await api.patch(`/retailer/inventory/stock-in/${r.receiptId}/decide`, { decision: 'accept' });
                                onNotifySuccess(`Receipt ${r.receiptId} accepted into stock`);
                                await invalidateAllInventory();
                              } catch (err) {
                                onNotifyError(getApiError(err));
                              }
                            }}
                          >
                            Accept
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              const reason = window.prompt('Rejection reason:') || 'Rejected';
                              try {
                                await api.patch(`/retailer/inventory/stock-in/${r.receiptId}/decide`, { decision: 'reject', reason });
                                onNotifySuccess(`Receipt ${r.receiptId} rejected`);
                                await invalidateAllInventory();
                              } catch (err) {
                                onNotifyError(getApiError(err));
                              }
                            }}
                          >
                            Reject
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 5. STOCK OUT */}
      {activeSection === 'stock_out' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2">
              <ArrowUpFromLine className="w-4 h-4 text-rose-600" />
              {isHindi ? 'स्टॉक आउट दर्ज करें (कारण अनिवार्य)' : 'Record Authorized Stock Out (Damaged / Expired / Issue)'}
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <select value={outForm.productId} onChange={(e) => setOutForm({ ...outForm, productId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="">-- Select Product --</option>
                {stockProducts.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} (Avail: {p.availableStock})</option>
                ))}
              </select>
              <select value={outForm.sourceType} onChange={(e) => setOutForm({ ...outForm, sourceType: e.target.value as typeof outForm.sourceType })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="manual_adjustment">Approved Manual Adjustment</option>
                <option value="damaged">Damaged Stock</option>
                <option value="expired">Expired Stock</option>
                <option value="supplier_return">Approved Supplier Return</option>
                <option value="b2b_issue">B2B Stock Issue</option>
                <option value="other">Other Authorized Operation</option>
              </select>
              <input type="number" min={1} placeholder="Qty" value={outForm.quantity} onChange={(e) => setOutForm({ ...outForm, quantity: e.target.value })} className="px-3 py-2 border rounded-xl" />
              <input placeholder="Mandatory Reason (e.g. torn bags in godown)" value={outForm.reason} onChange={(e) => setOutForm({ ...outForm, reason: e.target.value })} className="px-3 py-2 border rounded-xl sm:col-span-2" />
              <Button
                onClick={async () => {
                  try {
                    await api.post('/retailer/inventory/stock-out', {
                      productId: outForm.productId,
                      quantity: Number(outForm.quantity),
                      sourceType: outForm.sourceType,
                      reason: outForm.reason,
                      referenceId: outForm.referenceId || undefined,
                    });
                    setOutForm((f) => ({ ...f, reason: '' }));
                    onNotifySuccess(isHindi ? 'स्टॉक आउट दर्ज किया गया' : 'Stock reduction logged in ledger');
                    await invalidateAllInventory();
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                {isHindi ? 'स्टॉक आउट दर्ज करें' : 'Confirm Stock Out'}
              </Button>
            </div>
          </Card>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Stock Out ID</th>
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Qty</th>
                  <th className="py-2 pr-3">Source / Reason</th>
                  <th className="py-2 pr-3">Processed By</th>
                  <th className="py-2 pr-3">Date</th>
                </tr>
              </thead>
              <tbody>
                {(stockOutQ.data?.items || []).map((o: {
                  _id: string;
                  stockOutId: string;
                  productId?: { name?: string };
                  batchNo?: string;
                  quantity: number;
                  sourceType: string;
                  reason: string;
                  processedByName?: string;
                  processedAt: string;
                }) => (
                  <tr key={o._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold text-rose-700">{o.stockOutId}</td>
                    <td className="py-2 pr-3 font-bold">{o.productId?.name || 'Product'} {o.batchNo ? `(${o.batchNo})` : ''}</td>
                    <td className="py-2 pr-3 font-black text-rose-700">-{o.quantity}</td>
                    <td className="py-2 pr-3">{o.sourceType} • {o.reason}</td>
                    <td className="py-2 pr-3">{o.processedByName || '—'}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatDateIST(o.processedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* 6. STOCK ADJUSTMENT */}
      {activeSection === 'stock_adjustment' && (
        <div className="space-y-4">
          <Card className="p-4 space-y-3">
            <h3 className="text-sm font-black flex items-center gap-2">
              <SlidersHorizontal className="w-4 h-4 text-blue-600" />
              {isHindi ? 'भौतिक गणना एवं स्टॉक समायोजन' : 'Physical Count Reconciliation & Stock Adjustment'}
            </h3>
            <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
              <select
                value={adjForm.productId}
                onChange={(e) => {
                  const p = stockProducts.find((x) => x._id === e.target.value);
                  setAdjForm({
                    ...adjForm,
                    productId: e.target.value,
                    batchId: '',
                    physicallyCountedStock: String(p?.totalStock ?? 0),
                  });
                }}
                className="px-3 py-2 border rounded-xl bg-white"
              >
                <option value="">-- Select Product --</option>
                {stockProducts.map((p) => (
                  <option key={p._id} value={p._id}>{p.name} (On-hand: {p.totalStock})</option>
                ))}
              </select>

              <select value={adjForm.batchId} onChange={(e) => setAdjForm({ ...adjForm, batchId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="">First Active Batch / Product</option>
                {(Array.isArray(batchesQ.data) ? batchesQ.data : [])
                  .filter((b: { productId?: { _id?: string } | string }) => String((b.productId as { _id?: string })?._id || b.productId) === adjForm.productId)
                  .map((b: { _id: string; batchNo: string; remainingQty: number }) => (
                    <option key={b._id} value={b._id}>{b.batchNo} (Rem: {b.remainingQty})</option>
                  ))}
              </select>

              <select value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value as typeof adjForm.adjustmentType })} className="px-3 py-2 border rounded-xl bg-white">
                <option value="physical_count">Physical Count Correction</option>
                <option value="increase">Increase Stock</option>
                <option value="decrease">Decrease Stock</option>
                <option value="damaged">Damaged Stock</option>
                <option value="expired">Expired Stock</option>
                <option value="missing">Missing Stock</option>
                <option value="data_correction">Data Correction</option>
              </select>

              <div className="px-3 py-2 rounded-xl bg-slate-50 border">
                <span className="text-slate-500">Current Recorded: </span>
                <strong>{recordedQtyForAdj}</strong>
              </div>
              <input
                type="number"
                min={0}
                value={adjForm.physicallyCountedStock}
                onChange={(e) => setAdjForm({ ...adjForm, physicallyCountedStock: e.target.value })}
                placeholder="Physically Counted Qty"
                className="px-3 py-2 border rounded-xl"
              />
              <div className={`px-3 py-2 rounded-xl border font-black ${diffPreviewForAdj >= 0 ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'}`}>
                Difference: {diffPreviewForAdj >= 0 ? `+${diffPreviewForAdj}` : diffPreviewForAdj}
              </div>

              <input
                placeholder="Mandatory Adjustment Reason..."
                value={adjForm.reason}
                onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })}
                className="px-3 py-2 border rounded-xl sm:col-span-2"
              />
              <Button
                onClick={async () => {
                  try {
                    const res = await api.post('/retailer/inventory/adjustments', {
                      productId: adjForm.productId,
                      batchId: adjForm.batchId || undefined,
                      physicallyCountedStock: Number(adjForm.physicallyCountedStock),
                      adjustmentType: adjForm.adjustmentType,
                      reason: adjForm.reason,
                    });
                    setAdjForm((f) => ({ ...f, reason: '' }));
                    onNotifySuccess(res.data?.message || 'Stock adjustment recorded');
                    await invalidateAllInventory();
                  } catch (err) {
                    onNotifyError(getApiError(err));
                  }
                }}
              >
                Submit Adjustment
              </Button>
            </div>
          </Card>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Adjustment ID</th>
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Recorded → Counted (Diff)</th>
                  <th className="py-2 pr-3">Reason</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(adjustmentsQ.data) ? adjustmentsQ.data : []).map((a: {
                  _id: string;
                  adjustmentId: string;
                  productId?: { name?: string };
                  batchNo?: string;
                  adjustmentType: string;
                  currentRecordedStock: number;
                  physicallyCountedStock: number;
                  differenceQty: number;
                  reason: string;
                  status: string;
                }) => (
                  <tr key={a._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold">{a.adjustmentId}</td>
                    <td className="py-2 pr-3 font-bold">{a.productId?.name || 'Product'} {a.batchNo ? `(${a.batchNo})` : ''}</td>
                    <td className="py-2 pr-3">{a.adjustmentType}</td>
                    <td className="py-2 pr-3 font-bold">
                      {a.currentRecordedStock} → {a.physicallyCountedStock}{' '}
                      <span className={a.differenceQty >= 0 ? 'text-emerald-700' : 'text-rose-700'}>
                        ({a.differenceQty >= 0 ? `+${a.differenceQty}` : a.differenceQty})
                      </span>
                    </td>
                    <td className="py-2 pr-3">{a.reason}</td>
                    <td className="py-2 pr-3"><Badge tone={a.status === 'completed' ? 'green' : a.status === 'rejected' ? 'red' : 'amber'}>{a.status}</Badge></td>
                    <td className="py-2 text-right space-x-1">
                      {a.status === 'pending_approval' && (
                        <>
                          <Button
                            size="sm"
                            onClick={async () => {
                              try {
                                await api.patch(`/retailer/inventory/adjustments/${a.adjustmentId}/decide`, { decision: 'approve' });
                                onNotifySuccess('Adjustment approved & committed');
                                await invalidateAllInventory();
                              } catch (err) {
                                onNotifyError(getApiError(err));
                              }
                            }}
                          >
                            Approve
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            onClick={async () => {
                              try {
                                await api.patch(`/retailer/inventory/adjustments/${a.adjustmentId}/decide`, { decision: 'reject', rejectionReason: 'Disputed count' });
                                onNotifySuccess('Adjustment rejected');
                                await invalidateAllInventory();
                              } catch (err) {
                                onNotifyError(getApiError(err));
                              }
                            }}
                          >
                            Reject
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* 7. LOW STOCK */}
      {activeSection === 'low_stock' && (
        <Card className="p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-600" />
              {isHindi ? 'कम स्टॉक उत्पाद एवं रीऑर्डर सुझाव' : 'Low Stock Products & Replenishment Shortcuts'}
            </h3>
            <Button size="sm" onClick={() => onNavigateGlobalTab('wholesale_discover')}>
              {isHindi ? 'थोक ऑर्डर (B2B PO) बनाएँ' : 'Open B2B Wholesale Purchasing'}
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Product / SKU</th>
                  <th className="py-2 pr-3">Available / Reserved</th>
                  <th className="py-2 pr-3">Reorder Threshold</th>
                  <th className="py-2 pr-3">Suggested Reorder</th>
                  <th className="py-2 pr-3">Preferred Wholesaler</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(lowStockQ.data || []).map((row: {
                  productId: string;
                  name: string;
                  sku: string;
                  availableStock: number;
                  reservedStock: number;
                  reorderLevel: number;
                  suggestedReorderQty: number;
                  preferredWholesaler?: string;
                }) => (
                  <tr key={row.productId} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold">{row.name} <span className="font-mono text-[10px] text-slate-500">{row.sku}</span></td>
                    <td className="py-2.5 pr-3 font-black text-amber-700">{row.availableStock} <span className="text-slate-400 font-normal">(Res: {row.reservedStock})</span></td>
                    <td className="py-2.5 pr-3">{row.reorderLevel}</td>
                    <td className="py-2.5 pr-3 font-bold text-blue-700">+{row.suggestedReorderQty}</td>
                    <td className="py-2.5 pr-3">{row.preferredWholesaler || 'Any Approved Wholesaler'}</td>
                    <td className="py-2.5 text-right space-x-1">
                      <Button size="sm" variant="outline" onClick={() => onNavigateGlobalTab('wholesale_discover')}>Create PO</Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setAddForm((f) => ({ ...f, productId: row.productId, quantity: String(row.suggestedReorderQty) }));
                          onNavigateSection('add_stock');
                        }}
                      >
                        Receive Stock
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 8. OUT OF STOCK */}
      {activeSection === 'out_of_stock' && (
        <Card className="p-4 space-y-3">
          <h3 className="text-sm font-black flex items-center gap-2">
            <PackageX className="w-4 h-4 text-rose-600" />
            {isHindi ? 'स्टॉक समाप्त उत्पाद (ग्राहक खरीद अवरुद्ध)' : 'Out-of-Stock SKUs (Customer Orders Blocked Automatically)'}
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Product / SKU</th>
                  <th className="py-2 pr-3">Last Known / Reserved</th>
                  <th className="py-2 pr-3">Out-of-Stock Since</th>
                  <th className="py-2 pr-3">Replenishment Status</th>
                  <th className="py-2 text-right">Replenish</th>
                </tr>
              </thead>
              <tbody>
                {(outOfStockQ.data || []).map((row: {
                  productId: string;
                  name: string;
                  sku: string;
                  lastKnownStock: number;
                  reservedQty: number;
                  outOfStockSince: string;
                  replenishmentStatus: string;
                }) => (
                  <tr key={row.productId} className="border-b border-slate-100">
                    <td className="py-2.5 pr-3 font-bold text-rose-900">{row.name} <span className="font-mono text-[10px] text-slate-500">{row.sku}</span></td>
                    <td className="py-2.5 pr-3">{row.lastKnownStock} (Res: {row.reservedQty})</td>
                    <td className="py-2.5 pr-3 text-slate-500">{formatDateIST(row.outOfStockSince)}</td>
                    <td className="py-2.5 pr-3"><Badge tone="red">{row.replenishmentStatus}</Badge></td>
                    <td className="py-2.5 text-right space-x-1">
                      <Button size="sm" variant="outline" onClick={() => onNavigateGlobalTab('wholesale_discover')}>Order B2B</Button>
                      <Button
                        size="sm"
                        onClick={() => {
                          setAddForm((f) => ({ ...f, productId: row.productId }));
                          onNavigateSection('add_stock');
                        }}
                      >
                        Add Stock
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 9. STOCK TRANSFER */}
      {activeSection === 'stock_transfer' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-black flex items-center gap-2">
                <Warehouse className="w-4 h-4 text-blue-600" />
                {isHindi ? 'स्टोरेज स्थान / गोदाम जोड़ें' : 'Add Storage Location / Branch'}
              </h3>
              <div className="grid sm:grid-cols-2 gap-2 text-xs">
                <input placeholder="Location Name (e.g. Backroom Rack B)" value={newWarehouseForm.name} onChange={(e) => setNewWarehouseForm({ ...newWarehouseForm, name: e.target.value })} className="px-3 py-2 border rounded-xl" />
                <select value={newWarehouseForm.locationType} onChange={(e) => setNewWarehouseForm({ ...newWarehouseForm, locationType: e.target.value as typeof newWarehouseForm.locationType })} className="px-3 py-2 border rounded-xl bg-white">
                  <option value="backroom">Backroom Storage</option>
                  <option value="branch">Store Branch</option>
                  <option value="warehouse">External Godown</option>
                  <option value="cold_storage">Cold Storage / Chiller</option>
                </select>
                <input placeholder="Address / Floor Note" value={newWarehouseForm.address} onChange={(e) => setNewWarehouseForm({ ...newWarehouseForm, address: e.target.value })} className="px-3 py-2 border rounded-xl sm:col-span-2" />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.post('/retailer/inventory/warehouses', newWarehouseForm);
                      setNewWarehouseForm({ name: '', locationType: 'backroom', address: '' });
                      onNotifySuccess('Storage location created');
                      await invalidateAllInventory();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  Create Storage Location
                </Button>
              </div>
            </Card>

            <Card className="p-4 space-y-3">
              <h3 className="text-sm font-black flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-indigo-600" />
                {isHindi ? 'स्टॉक ट्रांसफर अनुरोध' : 'Create Inter-Location Stock Transfer'}
              </h3>
              <div className="grid sm:grid-cols-2 gap-2 text-xs">
                <select value={transferForm.sourceWarehouseId} onChange={(e) => setTransferForm({ ...transferForm, sourceWarehouseId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                  <option value="">Source Location *</option>
                  {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
                </select>
                <select value={transferForm.destinationWarehouseId} onChange={(e) => setTransferForm({ ...transferForm, destinationWarehouseId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                  <option value="">Destination Location *</option>
                  {warehouses.map((w) => <option key={w._id} value={w._id}>{w.name}</option>)}
                </select>
                <select value={transferForm.productId} onChange={(e) => setTransferForm({ ...transferForm, productId: e.target.value })} className="px-3 py-2 border rounded-xl bg-white">
                  <option value="">Product *</option>
                  {stockProducts.map((p) => <option key={p._id} value={p._id}>{p.name} ({p.availableStock})</option>)}
                </select>
                <input type="number" min={1} value={transferForm.requestedQty} onChange={(e) => setTransferForm({ ...transferForm, requestedQty: e.target.value })} placeholder="Qty" className="px-3 py-2 border rounded-xl" />
                <Button
                  size="sm"
                  className="sm:col-span-2"
                  onClick={async () => {
                    try {
                      await api.post('/retailer/inventory/transfers', {
                        sourceWarehouseId: transferForm.sourceWarehouseId,
                        destinationWarehouseId: transferForm.destinationWarehouseId,
                        productId: transferForm.productId,
                        requestedQty: Number(transferForm.requestedQty),
                        notes: transferForm.notes || undefined,
                      });
                      onNotifySuccess('Stock transfer initiated');
                      await invalidateAllInventory();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  Submit Transfer
                </Button>
              </div>
            </Card>
          </div>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Transfer ID</th>
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Route</th>
                  <th className="py-2 pr-3">Req / Disp / Rec (In Transit)</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Workflow Actions</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(transfersQ.data) ? transfersQ.data : []).map((t: {
                  _id: string;
                  transferId: string;
                  productId?: { name?: string };
                  batchNo?: string;
                  sourceWarehouseName?: string;
                  destinationWarehouseName?: string;
                  requestedQty: number;
                  dispatchedQty: number;
                  receivedQty: number;
                  inTransitQty: number;
                  status: string;
                }) => (
                  <tr key={t._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold text-indigo-700">{t.transferId}</td>
                    <td className="py-2 pr-3 font-bold">{t.productId?.name || 'Product'} {t.batchNo ? `(${t.batchNo})` : ''}</td>
                    <td className="py-2 pr-3">{t.sourceWarehouseName} → {t.destinationWarehouseName}</td>
                    <td className="py-2 pr-3 font-bold">{t.requestedQty} / {t.dispatchedQty} / {t.receivedQty} ({t.inTransitQty} transit)</td>
                    <td className="py-2 pr-3"><Badge tone={t.status === 'received' ? 'green' : t.status === 'in_transit' ? 'blue' : 'amber'}>{t.status}</Badge></td>
                    <td className="py-2 text-right space-x-1">
                      {t.status === 'pending_approval' && (
                        <Button size="sm" onClick={async () => { await api.patch(`/retailer/inventory/transfers/${t.transferId}/approve`, { decision: 'approve' }); await invalidateAllInventory(); }}>Approve</Button>
                      )}
                      {t.status === 'approved' && (
                        <Button size="sm" onClick={async () => { try { await api.patch(`/retailer/inventory/transfers/${t.transferId}/dispatch`); onNotifySuccess('Dispatched to transit'); await invalidateAllInventory(); } catch (err) { onNotifyError(getApiError(err)); } }}>Dispatch</Button>
                      )}
                      {['dispatched', 'in_transit', 'partially_received'].includes(t.status) && (
                        <Button
                          size="sm"
                          onClick={() =>
                            setReceiveTransferModal({
                              transferId: t.transferId,
                              inTransitQty: t.inTransitQty,
                              receivedQty: String(t.inTransitQty),
                              damagedQty: '0',
                              notes: '',
                            })
                          }
                        >
                          Receive
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {receiveTransferModal && (
            <Card className="p-4 border-indigo-200 bg-indigo-50/60 space-y-2 text-xs">
              <div className="font-black">Confirm Receipt for {receiveTransferModal.transferId} (In Transit: {receiveTransferModal.inTransitQty})</div>
              <div className="flex flex-wrap gap-2">
                <input type="number" min={0} value={receiveTransferModal.receivedQty} onChange={(e) => setReceiveTransferModal({ ...receiveTransferModal, receivedQty: e.target.value })} placeholder="Good Received" className="px-3 py-1.5 border rounded-lg bg-white" />
                <input type="number" min={0} value={receiveTransferModal.damagedQty} onChange={(e) => setReceiveTransferModal({ ...receiveTransferModal, damagedQty: e.target.value })} placeholder="Damaged Qty" className="px-3 py-1.5 border rounded-lg bg-white" />
                <input value={receiveTransferModal.notes} onChange={(e) => setReceiveTransferModal({ ...receiveTransferModal, notes: e.target.value })} placeholder="Discrepancy notes" className="px-3 py-1.5 border rounded-lg bg-white flex-1" />
                <Button
                  size="sm"
                  onClick={async () => {
                    try {
                      await api.patch(`/retailer/inventory/transfers/${receiveTransferModal.transferId}/receive`, {
                        receivedQty: Number(receiveTransferModal.receivedQty),
                        damagedQty: Number(receiveTransferModal.damagedQty || 0),
                        discrepancyNotes: receiveTransferModal.notes || undefined,
                      });
                      setReceiveTransferModal(null);
                      onNotifySuccess('Destination stock updated & reconciled');
                      await invalidateAllInventory();
                    } catch (err) {
                      onNotifyError(getApiError(err));
                    }
                  }}
                >
                  Confirm Receipt
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setReceiveTransferModal(null)}>Cancel</Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 10. BATCH MANAGEMENT */}
      {activeSection === 'batch_management' && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black flex items-center gap-2">
              <Layers className="w-4 h-4 text-blue-600" />
              {isHindi ? 'बैच-स्तरीय इन्वेंटरी प्रबंधन (FEFO/FIFO)' : 'Batch-Level Traceability & Quarantine Controls'}
            </h3>
            <input value={rawSearch} onChange={(e) => setRawSearch(e.target.value)} placeholder="Search batch no / supplier..." className="px-3 py-1.5 border rounded-xl text-xs" />
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Batch # / Location</th>
                  <th className="py-2 pr-3">Product</th>
                  <th className="py-2 pr-3">Supplier / Ref</th>
                  <th className="py-2 pr-3">Cost</th>
                  <th className="py-2 pr-3">Rem / Rec / Res</th>
                  <th className="py-2 pr-3">Expiry</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {(Array.isArray(batchesQ.data) ? batchesQ.data : []).map((b: {
                  _id: string;
                  batchId: string;
                  batchNo: string;
                  warehouseName?: string;
                  productId?: { name?: string; sku?: string };
                  supplierName?: string;
                  purchaseReference?: string;
                  purchasePricePaise?: number;
                  remainingQty: number;
                  receivedQty: number;
                  reservedQty: number;
                  expiryDate?: string;
                  status: string;
                }) => (
                  <tr key={b._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3">
                      <div className="font-mono font-bold text-slate-900">{b.batchNo}</div>
                      <div className="text-[10px] text-slate-500">{b.warehouseName || 'Main Store'}</div>
                    </td>
                    <td className="py-2 pr-3 font-bold">{b.productId?.name || 'Product'}</td>
                    <td className="py-2 pr-3">{b.supplierName || 'Manual'} {b.purchaseReference ? `(${b.purchaseReference})` : ''}</td>
                    <td className="py-2 pr-3 font-semibold">{b.purchasePricePaise ? formatINR(b.purchasePricePaise) : '—'}</td>
                    <td className="py-2 pr-3 font-bold">{b.remainingQty} / {b.receivedQty} <span className="text-indigo-600">(Res: {b.reservedQty})</span></td>
                    <td className="py-2 pr-3">{b.expiryDate ? formatDateIST(b.expiryDate) : 'No Expiry'}</td>
                    <td className="py-2 pr-3"><Badge tone={b.status === 'expired' || b.status === 'quarantined' ? 'red' : b.status === 'expiring_soon' ? 'amber' : 'green'}>{b.status}</Badge></td>
                    <td className="py-2 text-right space-x-1">
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={async () => {
                          const q = b.status !== 'quarantined';
                          const reason = window.prompt(q ? 'Quarantine reason:' : 'Reason to release quarantine:') || 'Inspection';
                          try {
                            await api.patch(`/retailer/inventory/batches/${b.batchId}/quarantine`, { quarantine: q, reason });
                            onNotifySuccess(q ? 'Batch quarantined' : 'Batch activated');
                            await invalidateAllInventory();
                          } catch (err) {
                            onNotifyError(getApiError(err));
                          }
                        }}
                      >
                        {b.status === 'quarantined' ? 'Release' : 'Quarantine'}
                      </Button>
                      {b.remainingQty > 0 && (b.status === 'expired' || b.status === 'quarantined') && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.post(`/retailer/inventory/batches/${b.batchId}/dispose`, {
                                sourceType: b.status === 'expired' ? 'expired' : 'damaged',
                                reason: `Disposed ${b.status} batch ${b.batchNo}`,
                              });
                              onNotifySuccess('Batch disposed cleanly');
                              await invalidateAllInventory();
                            } catch (err) {
                              onNotifyError(getApiError(err));
                            }
                          }}
                        >
                          <Trash2 className="w-3.5 h-3.5 mr-1" /> Dispose
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 11. EXPIRY TRACKING */}
      {activeSection === 'expiry_tracking' && (
        <div className="space-y-4">
          <div className="flex flex-wrap gap-1.5">
            {[
              ['all', 'All Dated Batches'],
              ['expired', `Expired (${expiryQ.data?.summary?.expired ?? 0})`],
              ['expiring_today', `Today (${expiryQ.data?.summary?.expiring_today ?? 0})`],
              ['expiring_3_days', `<= 3 Days (${expiryQ.data?.summary?.expiring_3_days ?? 0})`],
              ['expiring_7_days', `<= 7 Days (${expiryQ.data?.summary?.expiring_7_days ?? 0})`],
              ['expiring_15_days', `<= 15 Days (${expiryQ.data?.summary?.expiring_15_days ?? 0})`],
              ['expiring_30_days', `<= 30 Days (${expiryQ.data?.summary?.expiring_30_days ?? 0})`],
              ['safe', `Safe (${expiryQ.data?.summary?.safe ?? 0})`],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setExpiryBucket(id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold ${
                  expiryBucket === id ? 'bg-rose-600 text-white' : 'bg-white border border-slate-200 text-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <Card className="p-4 overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Warehouse</th>
                  <th className="py-2 pr-3">Expiry Date</th>
                  <th className="py-2 pr-3">Days Left</th>
                  <th className="py-2 pr-3">Remaining Qty</th>
                  <th className="py-2 pr-3">Bucket Status</th>
                  <th className="py-2 text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {(expiryQ.data?.items || []).map((b: {
                  _id: string;
                  batchId: string;
                  batchNo: string;
                  productId?: { name?: string; sku?: string };
                  warehouseName?: string;
                  expiryDate: string;
                  daysRemaining: number | null;
                  remainingQty: number;
                  expiryBucket: string;
                }) => (
                  <tr key={b._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-bold">{b.productId?.name || 'Product'} <span className="font-mono text-[10px] text-slate-500">{b.batchNo}</span></td>
                    <td className="py-2 pr-3">{b.warehouseName || 'Main Store'}</td>
                    <td className="py-2 pr-3">{formatDateIST(b.expiryDate)}</td>
                    <td className={`py-2 pr-3 font-black ${(b.daysRemaining ?? 99) <= 0 ? 'text-rose-700' : (b.daysRemaining ?? 99) <= 7 ? 'text-amber-700' : 'text-emerald-700'}`}>
                      {b.daysRemaining !== null ? `${b.daysRemaining}d` : '—'}
                    </td>
                    <td className="py-2 pr-3 font-bold">{b.remainingQty}</td>
                    <td className="py-2 pr-3"><Badge tone={b.expiryBucket === 'expired' ? 'red' : b.expiryBucket === 'safe' ? 'green' : 'amber'}>{b.expiryBucket}</Badge></td>
                    <td className="py-2 text-right">
                      {b.remainingQty > 0 && (b.expiryBucket === 'expired' || (b.daysRemaining ?? 1) <= 0) && (
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={async () => {
                            try {
                              await api.post(`/retailer/inventory/batches/${b.batchId}/dispose`, { sourceType: 'expired', reason: 'Expiry disposal write-off' });
                              onNotifySuccess('Expired batch disposed');
                              await invalidateAllInventory();
                            } catch (err) {
                              onNotifyError(getApiError(err));
                            }
                          }}
                        >
                          Dispose Expired
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </div>
      )}

      {/* 12. INVENTORY HISTORY (Immutable Stock Ledger) */}
      {activeSection === 'inventory_history' && (
        <Card className="p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-2 items-center">
              <History className="w-4 h-4 text-blue-600" />
              <h3 className="text-sm font-black">{isHindi ? 'इन्वेंटरी मूवमेंट लेजर (अपरिवर्तनीय)' : 'Append-Only Stock Movement Ledger'}</h3>
              <input value={rawSearch} onChange={(e) => setRawSearch(e.target.value)} placeholder="Search batch, ref, product..." className="px-3 py-1.5 border rounded-xl text-xs" />
              <select value={historyType} onChange={(e) => setHistoryType(e.target.value)} className="px-3 py-1.5 border rounded-xl text-xs bg-white">
                <option value="all">All Movement Types</option>
                <option value="stock_in">Stock In / B2B Receipt</option>
                <option value="sale">B2C Sale / POS</option>
                <option value="reserve">Order Reservation</option>
                <option value="release">Reservation Release</option>
                <option value="return">Customer Return</option>
                <option value="adjustment">Adjustments</option>
                <option value="transfer">Transfers</option>
                <option value="damaged">Damaged</option>
                <option value="expired">Expired</option>
              </select>
            </div>
            <Button size="sm" variant="outline" onClick={() => downloadCsv('/retailer/inventory/history?export=csv', 'inventory-ledger.csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> Export CSV
            </Button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Movement ID</th>
                  <th className="py-2 pr-3">Product / Batch</th>
                  <th className="py-2 pr-3">Type</th>
                  <th className="py-2 pr-3">Prev → New (Delta)</th>
                  <th className="py-2 pr-3">Reference / Reason</th>
                  <th className="py-2 pr-3">Actor</th>
                  <th className="py-2 pr-3">Timestamp</th>
                </tr>
              </thead>
              <tbody>
                {(historyQ.data?.items || []).map((m: {
                  _id: string;
                  ledgerEntryId: string;
                  productId?: { name?: string };
                  batchNo?: string;
                  type: string;
                  movementType?: string;
                  previousQty?: number;
                  newQty?: number;
                  deltaQty: number;
                  referenceId?: string;
                  reason?: string;
                  notes?: string;
                  staffMemberName?: string;
                  createdAt: string;
                }) => (
                  <tr key={m._id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono font-bold text-slate-700">{m.ledgerEntryId}</td>
                    <td className="py-2 pr-3 font-bold">{m.productId?.name || 'Product'} {m.batchNo ? `(${m.batchNo})` : ''}</td>
                    <td className="py-2 pr-3"><Badge tone={m.deltaQty > 0 ? 'green' : m.deltaQty < 0 ? 'red' : 'blue'}>{m.movementType || m.type}</Badge></td>
                    <td className="py-2 pr-3 font-bold">{m.previousQty ?? '—'} → {m.newQty ?? '—'} ({m.deltaQty > 0 ? `+${m.deltaQty}` : m.deltaQty})</td>
                    <td className="py-2 pr-3">{m.referenceId || ''} {m.reason || m.notes || ''}</td>
                    <td className="py-2 pr-3">{m.staffMemberName || 'System'}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatDateIST(m.createdAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 13. STOCK VALUATION */}
      {activeSection === 'stock_valuation' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-black flex items-center gap-2">
                <BadgeIndianRupee className="w-4 h-4 text-emerald-600" />
                {isHindi ? 'खरीद लागत आधारित स्टॉक मूल्यांकन' : 'Purchase-Cost Inventory Valuation'}
              </h3>
              <p className="text-xs text-slate-500">
                Method: <strong>{valuationQ.data?.valuationMethod || 'weighted_average'}</strong> • Total Cost Value:{' '}
                <strong className="text-emerald-700">{formatINR(valuationQ.data?.totalCostValuePaise || 0)}</strong>
              </p>
            </div>
            {(valuationQ.data?.missingCostRecordsCount ?? 0) > 0 && (
              <Badge tone="amber">
                <ShieldAlert className="w-3.5 h-3.5 inline mr-1" />
                {valuationQ.data.missingCostRecordsCount} records missing verified purchase cost
              </Badge>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Product / SKU</th>
                  <th className="py-2 pr-3">Batch / Location</th>
                  <th className="py-2 pr-3">Qty</th>
                  <th className="py-2 pr-3">Purchase Cost</th>
                  <th className="py-2 pr-3">Total Stock Value</th>
                  <th className="py-2 pr-3">Valuation Date</th>
                </tr>
              </thead>
              <tbody>
                {(valuationQ.data?.items || []).map((v: {
                  batchId: string;
                  batchNo: string;
                  productName: string;
                  sku: string;
                  warehouseName: string;
                  quantity: number;
                  purchaseCostPaise: number | null;
                  totalStockValuePaise: number;
                  costComplete: boolean;
                  valuationDate: string;
                }, idx: number) => (
                  <tr key={`${v.batchId}-${idx}`} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-bold">{v.productName} <span className="font-mono text-[10px] text-slate-500">{v.sku}</span></td>
                    <td className="py-2 pr-3">{v.batchNo} • {v.warehouseName}</td>
                    <td className="py-2 pr-3 font-bold">{v.quantity}</td>
                    <td className="py-2 pr-3">{v.costComplete && v.purchaseCostPaise ? formatINR(v.purchaseCostPaise) : <Badge tone="amber">Cost Missing</Badge>}</td>
                    <td className="py-2 pr-3 font-black text-emerald-700">{v.costComplete ? formatINR(v.totalStockValuePaise) : '—'}</td>
                    <td className="py-2 pr-3 text-slate-500">{formatDateIST(v.valuationDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 14. STOCK REPORTS */}
      {activeSection === 'stock_reports' && (
        <Card className="p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-black flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-blue-600" />
              {isHindi ? 'इन्वेंटरी एवं खपत रिपोर्ट्स' : 'Stock Movement, Fast/Slow Mover & Loss Reports'}
            </h3>
            <Button size="sm" variant="outline" onClick={() => downloadCsv(`/retailer/inventory/reports?preset=${datePreset}&export=csv`, 'stock-report.csv')}>
              <Download className="w-3.5 h-3.5 mr-1" /> Export CSV
            </Button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500">Movements</span><div className="text-lg font-black">{reportsQ.data?.summary?.totalMovements ?? 0}</div></div>
            <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500">Total On-Hand</span><div className="text-lg font-black">{reportsQ.data?.summary?.totalOnHand ?? 0}</div></div>
            <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500">Active Reservations</span><div className="text-lg font-black text-indigo-700">{reportsQ.data?.summary?.activeReservations ?? 0}</div></div>
            <div className="p-3 rounded-xl bg-slate-50 border"><span className="text-slate-500">Total SKUs</span><div className="text-lg font-black">{reportsQ.data?.summary?.totalSkus ?? 0}</div></div>
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200"><span className="text-amber-800">Zero-Movement SKUs</span><div className="text-lg font-black text-amber-800">{reportsQ.data?.summary?.deadStockSkus ?? 0}</div></div>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b text-left text-slate-500">
                  <th className="py-2 pr-3">Product / SKU</th>
                  <th className="py-2 pr-3">Stock In</th>
                  <th className="py-2 pr-3">Stock Out</th>
                  <th className="py-2 pr-3">Sales Consumption</th>
                  <th className="py-2 pr-3">Damaged / Expired</th>
                </tr>
              </thead>
              <tbody>
                {(reportsQ.data?.productPerformance || []).map((r: {
                  productId: string;
                  name: string;
                  sku: string;
                  stockIn: number;
                  stockOut: number;
                  salesUnits: number;
                  expiredOrDamaged: number;
                }) => (
                  <tr key={r.productId} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-bold">{r.name} <span className="font-mono text-[10px] text-slate-500">{r.sku}</span></td>
                    <td className="py-2 pr-3 text-emerald-700 font-bold">+{r.stockIn}</td>
                    <td className="py-2 pr-3 font-bold">-{r.stockOut}</td>
                    <td className="py-2 pr-3 text-blue-700 font-bold">{r.salesUnits}</td>
                    <td className="py-2 pr-3 text-rose-700">{r.expiredOrDamaged}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 15. INVENTORY SETTINGS */}
      {activeSection === 'inventory_settings' && (
        <Card className="p-5 space-y-4">
          <h3 className="text-sm font-black flex items-center gap-2">
            <Settings className="w-4 h-4 text-blue-600" />
            {isHindi ? 'इन्वेंटरी नीति और नियंत्रण सेटिंग्स' : 'Store Inventory Policy, FEFO/FIFO & Threshold Settings'}
          </h3>
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div>
              <label className="block font-bold mb-1">Default Low Stock Threshold (Units)</label>
              <input type="number" min={0} value={settingsForm.defaultLowStockThreshold} onChange={(e) => setSettingsForm({ ...settingsForm, defaultLowStockThreshold: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Adjustment Approval Threshold (Units)</label>
              <input type="number" min={1} value={settingsForm.requireAdjustmentApprovalThreshold} onChange={(e) => setSettingsForm({ ...settingsForm, requireAdjustmentApprovalThreshold: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Expiry Alert Windows (Days, comma-separated)</label>
              <input value={settingsForm.expiryAlertWindowsDays} onChange={(e) => setSettingsForm({ ...settingsForm, expiryAlertWindowsDays: e.target.value })} className="w-full px-3 py-2 border rounded-xl" />
            </div>
            <div>
              <label className="block font-bold mb-1">Allocation Policy</label>
              <select value={settingsForm.allocationPolicy} onChange={(e) => setSettingsForm({ ...settingsForm, allocationPolicy: e.target.value as 'fefo' | 'fifo' })} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="fefo">FEFO (First Expired, First Out — Recommended)</option>
                <option value="fifo">FIFO (First In, First Out)</option>
              </select>
            </div>
            <div>
              <label className="block font-bold mb-1">Valuation Method</label>
              <select value={settingsForm.valuationMethod} onChange={(e) => setSettingsForm({ ...settingsForm, valuationMethod: e.target.value as 'weighted_average' | 'fifo' })} className="w-full px-3 py-2 border rounded-xl bg-white">
                <option value="weighted_average">Weighted Average Cost</option>
                <option value="fifo">FIFO Lot Cost</option>
              </select>
            </div>
            <div className="space-y-2 pt-2">
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={settingsForm.blockExpiredBatchSale} onChange={(e) => setSettingsForm({ ...settingsForm, blockExpiredBatchSale: e.target.checked })} />
                Block Expired Batches from Customer Sale
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={settingsForm.autoMarkOutOfStock} onChange={(e) => setSettingsForm({ ...settingsForm, autoMarkOutOfStock: e.target.checked })} />
                Auto-sync Out-of-Stock Product Availability
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={settingsForm.requireTransferApproval} onChange={(e) => setSettingsForm({ ...settingsForm, requireTransferApproval: e.target.checked })} />
                Require Manager Approval for Transfers
              </label>
              <label className="flex items-center gap-2 font-semibold">
                <input type="checkbox" checked={settingsForm.requireReceiptApproval} onChange={(e) => setSettingsForm({ ...settingsForm, requireReceiptApproval: e.target.checked })} />
                Require Approval Before Receipt Credits Stock
              </label>
            </div>
          </div>
          <Button
            onClick={async () => {
              try {
                const windows = settingsForm.expiryAlertWindowsDays
                  .split(',')
                  .map((x) => Number(x.trim()))
                  .filter((n) => Number.isInteger(n) && n > 0);
                await api.put('/retailer/inventory/settings', {
                  defaultLowStockThreshold: Number(settingsForm.defaultLowStockThreshold),
                  requireAdjustmentApprovalThreshold: Number(settingsForm.requireAdjustmentApprovalThreshold),
                  expiryAlertWindowsDays: windows.length ? windows : [3, 7, 15, 30],
                  requireReceiptApproval: settingsForm.requireReceiptApproval,
                  requireTransferApproval: settingsForm.requireTransferApproval,
                  blockExpiredBatchSale: settingsForm.blockExpiredBatchSale,
                  allocationPolicy: settingsForm.allocationPolicy,
                  valuationMethod: settingsForm.valuationMethod,
                  autoMarkOutOfStock: settingsForm.autoMarkOutOfStock,
                });
                onNotifySuccess('Inventory policy settings saved');
                await invalidateAllInventory();
              } catch (err) {
                onNotifyError(getApiError(err));
              }
            }}
          >
            <Save className="w-4 h-4 mr-1" /> Save Inventory Policy
          </Button>
        </Card>
      )}
    </div>
  );
}
