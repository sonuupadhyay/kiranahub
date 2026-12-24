import React, { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRightLeft,
  ArrowUpRight,
  Boxes,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileSpreadsheet,
  History,
  Layers,
  PackageX,
  Plus,
  RefreshCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Warehouse,
} from 'lucide-react';
import { api, getApiError } from '../../../services/api';
import { useAppStore } from '../../../store/useAppStore';
import { Badge, Button, Card } from '../../../components/ui/Primitives';
import { formatDateIST, formatINR, toPaiseInput } from '../../../utils/format';
import { useLanguage } from '../../../hooks/useLanguage';

export type InventorySubmenuMode =
  | 'inventory_dashboard'
  | 'inventory_current'
  | 'inventory_add'
  | 'inventory_adjustments'
  | 'inventory_stock_in'
  | 'inventory_stock_out'
  | 'inventory_batches'
  | 'inventory_expiry'
  | 'inventory_low_stock'
  | 'inventory_out_of_stock'
  | 'inventory_warehouse'
  | 'inventory_transfer'
  | 'inventory_ledger'
  | 'inventory_movements'
  | 'inventory_settings';

const SUBMENU_TABS: Array<{ id: InventorySubmenuMode; en: string; hi: string }> = [
  { id: 'inventory_dashboard', en: 'Inventory Dashboard', hi: 'इन्वेंटरी डैशबोर्ड' },
  { id: 'inventory_current', en: 'Current Stock', hi: 'वर्तमान स्टॉक' },
  { id: 'inventory_add', en: 'Add Stock', hi: 'स्टॉक जोड़ें' },
  { id: 'inventory_adjustments', en: 'Stock Adjustment', hi: 'स्टॉक समायोजन' },
  { id: 'inventory_stock_in', en: 'Stock In', hi: 'स्टॉक आवक' },
  { id: 'inventory_stock_out', en: 'Stock Out', hi: 'स्टॉक जावक' },
  { id: 'inventory_batches', en: 'Batch Management', hi: 'बैच प्रबंधन' },
  { id: 'inventory_expiry', en: 'Expiry Management', hi: 'समाप्ति प्रबंधन' },
  { id: 'inventory_low_stock', en: 'Low Stock', hi: 'कम स्टॉक' },
  { id: 'inventory_out_of_stock', en: 'Out of Stock', hi: 'स्टॉक समाप्त' },
  { id: 'inventory_warehouse', en: 'Warehouse-wise Stock', hi: 'गोदाम-वार स्टॉक' },
  { id: 'inventory_transfer', en: 'Stock Transfer', hi: 'स्टॉक स्थानांतरण' },
  { id: 'inventory_ledger', en: 'Inventory Ledger', hi: 'इन्वेंटरी बहीखाता' },
  { id: 'inventory_movements', en: 'Movement History', hi: 'आवाजाही इतिहास' },
  { id: 'inventory_settings', en: 'Inventory Settings', hi: 'इन्वेंटरी सेटिंग्स' },
];

export function WholesalerInventoryModule({
  mode,
  initialStockFilter,
  onNavigateTab,
  notify,
}: {
  mode: InventorySubmenuMode;
  initialStockFilter?: string;
  onNavigateTab: (tab: string) => void;
  notify: (msg: string) => void;
}) {
  const { isHindi } = useLanguage();
  const { accessToken } = useAppStore();
  const qc = useQueryClient();

  const [tab, setTab] = useState<InventorySubmenuMode>(mode || 'inventory_dashboard');
  useEffect(() => {
    setTab(mode || 'inventory_dashboard');
  }, [mode]);

  // Dashboard & Common Filters
  const [dashWhId, setDashWhId] = useState('');
  const [dashProdId, setDashProdId] = useState('');
  const [dashCatId, setDashCatId] = useState('');
  const [dashBrand, setDashBrand] = useState('');
  const [dashStockStatus, setDashStockStatus] = useState('');
  const [dashBatchStatus, setDashBatchStatus] = useState('');
  const [dashFrom, setDashFrom] = useState('');
  const [dashTo, setDashTo] = useState('');

  // Current Stock Filters
  const [csSearch, setCsSearch] = useState('');
  const [csWhId, setCsWhId] = useState('');
  const [csCatId, setCsCatId] = useState('');
  const [csStatus, setCsStatus] = useState(initialStockFilter || 'all');
  const [csSort, setCsSort] = useState('updated_desc');
  const [csPage, setCsPage] = useState(1);

  useEffect(() => {
    if (initialStockFilter) setCsStatus(initialStockFilter);
  }, [initialStockFilter]);

  // Forms
  const [addForm, setAddForm] = useState({
    productId: '',
    variantId: '',
    warehouseId: '',
    batchNo: '',
    quantity: '50',
    manufacturingDate: '',
    expiryDate: '',
    sourceType: 'purchase_receipt' as 'purchase_receipt' | 'opening_inventory' | 'manual_addition' | 'return_receipt' | 'warehouse_transfer',
    sourceRef: '',
    supplierName: '',
    unitCostRupees: '',
    entryDate: '',
    remarks: '',
    documentUrl: '',
  });

  const [adjForm, setAdjForm] = useState({
    productId: '',
    variantId: '',
    warehouseId: '',
    batchId: '',
    adjustmentType: 'physical_count' as 'increase' | 'decrease' | 'damaged' | 'expired' | 'missing' | 'physical_count' | 'other',
    adjustmentQty: '10',
    reason: '',
    remarks: '',
    evidenceUrl: '',
  });

  const [outForm, setOutForm] = useState({
    productId: '',
    variantId: '',
    warehouseId: '',
    batchId: '',
    quantity: '5',
    sourceType: 'manual_removal' as 'b2b_order' | 'order_fulfilment' | 'damaged_removal' | 'expired_disposal' | 'manual_removal' | 'warehouse_dispatch',
    sourceRef: '',
    reason: '',
  });

  const [batchForm, setBatchForm] = useState({
    productId: '',
    variantId: '',
    warehouseId: '',
    batchNo: '',
    manufacturingDate: '',
    expiryDate: '',
    initialQty: '40',
    purchaseRupees: '',
    stockReceiptRef: '',
  });

  const [expiryWindow, setExpiryWindow] = useState('all');
  const [selectedWhId, setSelectedWhId] = useState('');

  const [trfForm, setTrfForm] = useState({
    sourceWarehouseId: '',
    destinationWarehouseId: '',
    productId: '',
    batchId: '',
    requestedQty: '10',
    expectedArrivalDate: '',
    reason: '',
    remarks: '',
  });
  const [receiveQtyMap, setReceiveQtyMap] = useState<Record<string, { qty: string; notes: string }>>({});

  // Ledger Filters
  const [ledType, setLedType] = useState('all');
  const [ledProdId, setLedProdId] = useState('');
  const [ledWhId, setLedWhId] = useState('');
  const [ledSku, setLedSku] = useState('');
  const [ledRef, setLedRef] = useState('');
  const [ledFrom, setLedFrom] = useState('');
  const [ledTo, setLedTo] = useState('');

  const [busy, setBusy] = useState(false);
  const [thresholdDraft, setThresholdDraft] = useState<Record<string, string>>({});

  const dashParams = new URLSearchParams();
  if (dashWhId) dashParams.set('warehouseId', dashWhId);
  if (dashProdId) dashParams.set('productId', dashProdId);
  if (dashCatId) dashParams.set('categoryId', dashCatId);
  if (dashBrand) dashParams.set('brand', dashBrand);
  if (dashStockStatus) dashParams.set('stockStatus', dashStockStatus);
  if (dashBatchStatus) dashParams.set('batchStatus', dashBatchStatus);
  if (dashFrom) dashParams.set('from', dashFrom);
  if (dashTo) dashParams.set('to', dashTo);

  const { data: dashData, isLoading: dashLoading, refetch: refetchDash } = useQuery({
    queryKey: ['ws-inventory-dashboard', dashParams.toString()],
    queryFn: async () => (await api.get(`/wholesaler/inventory?${dashParams.toString()}`)).data.data,
  });

  const csParams = new URLSearchParams({
    page: String(csPage),
    limit: '20',
    sortBy: csSort,
  });
  if (csSearch) csParams.set('search', csSearch);
  if (csWhId) csParams.set('warehouseId', csWhId);
  if (csCatId) csParams.set('categoryId', csCatId);
  if (csStatus && csStatus !== 'all') csParams.set('stockStatus', csStatus);

  const { data: currentStockData, isFetching: csLoading } = useQuery({
    queryKey: ['ws-inventory-current', csParams.toString()],
    queryFn: async () => (await api.get(`/wholesaler/inventory/current-stock?${csParams.toString()}`)).data.data,
    enabled: tab === 'inventory_current',
  });

  const { data: stockInList = [] } = useQuery({
    queryKey: ['ws-inventory-stock-in'],
    queryFn: async () => (await api.get('/wholesaler/inventory/stock-in')).data.data,
    enabled: tab === 'inventory_stock_in' || tab === 'inventory_add',
  });

  const { data: adjList = [] } = useQuery({
    queryKey: ['ws-inventory-adjustments'],
    queryFn: async () => (await api.get('/wholesaler/inventory/adjustments')).data.data,
    enabled: tab === 'inventory_adjustments',
  });

  const { data: stockOutList = [] } = useQuery({
    queryKey: ['ws-inventory-stock-out'],
    queryFn: async () => (await api.get('/wholesaler/inventory/stock-out')).data.data,
    enabled: tab === 'inventory_stock_out',
  });

  const { data: batchesList = [] } = useQuery({
    queryKey: ['ws-inventory-batches'],
    queryFn: async () => (await api.get('/wholesaler/inventory/batches')).data.data,
    enabled: ['inventory_batches', 'inventory_adjustments', 'inventory_stock_out', 'inventory_transfer'].includes(tab),
  });

  const { data: expiryData } = useQuery({
    queryKey: ['ws-inventory-expiry', expiryWindow],
    queryFn: async () => (await api.get(`/wholesaler/inventory/expiry?window=${expiryWindow}`)).data.data,
    enabled: tab === 'inventory_expiry',
  });

  const { data: lowStockList = [] } = useQuery({
    queryKey: ['ws-inventory-low-stock'],
    queryFn: async () => (await api.get('/wholesaler/inventory/low-stock')).data.data,
    enabled: tab === 'inventory_low_stock',
  });

  const { data: outStockList = [] } = useQuery({
    queryKey: ['ws-inventory-out-stock'],
    queryFn: async () => (await api.get('/wholesaler/inventory/out-of-stock')).data.data,
    enabled: tab === 'inventory_out_of_stock',
  });

  const { data: whSummaryList = [] } = useQuery({
    queryKey: ['ws-inventory-warehouses'],
    queryFn: async () => (await api.get('/wholesaler/inventory/warehouses')).data.data,
    enabled: tab === 'inventory_warehouse',
  });

  const activeWhIdForDetail = selectedWhId || whSummaryList[0]?._id || '';
  const { data: whDetail } = useQuery({
    queryKey: ['ws-inventory-wh-detail', activeWhIdForDetail],
    queryFn: async () => (await api.get(`/wholesaler/inventory/warehouse/${activeWhIdForDetail}`)).data.data,
    enabled: tab === 'inventory_warehouse' && Boolean(activeWhIdForDetail),
  });

  const { data: transfersList = [] } = useQuery({
    queryKey: ['ws-inventory-transfers'],
    queryFn: async () => (await api.get('/wholesaler/inventory/transfers')).data.data,
    enabled: tab === 'inventory_transfer',
  });

  const ledParams = new URLSearchParams();
  if (ledType !== 'all') ledParams.set('type', ledType);
  if (ledProdId) ledParams.set('productId', ledProdId);
  if (ledWhId) ledParams.set('warehouseId', ledWhId);
  if (ledSku) ledParams.set('sku', ledSku);
  if (ledRef) ledParams.set('referenceId', ledRef);
  if (ledFrom) ledParams.set('from', ledFrom);
  if (ledTo) ledParams.set('to', ledTo);

  const { data: ledgerRows = [], isFetching: ledLoading } = useQuery({
    queryKey: ['ws-inventory-ledger', ledParams.toString()],
    queryFn: async () => (await api.get(`/wholesaler/inventory/ledger?${ledParams.toString()}`)).data.data,
    enabled: tab === 'inventory_ledger' || tab === 'inventory_movements',
  });

  const { data: settingsData } = useQuery({
    queryKey: ['ws-inventory-settings'],
    queryFn: async () => (await api.get('/wholesaler/inventory/settings')).data.data,
    enabled: tab === 'inventory_settings',
  });

  const [settingsForm, setSettingsForm] = useState({
    defaultLowStockThreshold: '20',
    expiryAlertWindowsDays: '7, 15, 30, 60',
    requireStockInVerification: false,
    requireAdjustmentApprovalThreshold: '500',
    blockExpiredBatchSale: true,
    requireTransferApproval: false,
    autoReactivateOnRestock: false,
  });

  useEffect(() => {
    if (settingsData) {
      setSettingsForm({
        defaultLowStockThreshold: String(settingsData.defaultLowStockThreshold ?? 20),
        expiryAlertWindowsDays: (settingsData.expiryAlertWindowsDays || [7, 15, 30, 60]).join(', '),
        requireStockInVerification: Boolean(settingsData.requireStockInVerification),
        requireAdjustmentApprovalThreshold: String(settingsData.requireAdjustmentApprovalThreshold ?? 500),
        blockExpiredBatchSale: settingsData.blockExpiredBatchSale !== false,
        requireTransferApproval: Boolean(settingsData.requireTransferApproval),
        autoReactivateOnRestock: Boolean(settingsData.autoReactivateOnRestock),
      });
    }
  }, [settingsData]);

  const filterOpts = dashData?.filterOptions || { warehouses: [], categories: [], brands: [], products: [] };
  const warehouses = filterOpts.warehouses || [];
  const products = filterOpts.products || [];
  const categories = filterOpts.categories || [];
  const brands = filterOpts.brands || [];
  const kpis = dashData?.kpis || {};

  const invalidateInventory = async () => {
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['ws-inventory'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-dashboard'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-current'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-stock-in'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-stock-out'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-adjustments'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-batches'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-expiry'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-low-stock'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-out-stock'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-warehouses'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-wh-detail'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-transfers'] }),
      qc.invalidateQueries({ queryKey: ['ws-inventory-ledger'] }),
      qc.invalidateQueries({ queryKey: ['ws-live-dashboard'] }),
      qc.invalidateQueries({ queryKey: ['ws-products'] }),
    ]);
  };

  const switchSubTab = (next: InventorySubmenuMode, prefilterStatus?: string) => {
    if (prefilterStatus) setCsStatus(prefilterStatus);
    setTab(next);
    onNavigateTab(next);
  };

  const downloadLedger = async (fmt: 'csv' | 'xlsx') => {
    try {
      const p = new URLSearchParams(ledParams.toString());
      p.set('export', fmt);
      const res = await fetch(`/api/wholesaler/inventory/ledger?${p.toString()}`, {
        headers: accessToken ? { Authorization: `Bearer ${accessToken}` } : {},
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `wholesaler-inventory-ledger.${fmt}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      notify(getApiError(err));
    }
  };

  const handleAddStock = async (e: React.FormEvent, endpoint: 'add-stock' | 'stock-in') => {
    e.preventDefault();
    const productId = addForm.productId || products[0]?._id;
    const warehouseId = addForm.warehouseId || warehouses[0]?._id;
    if (!productId || !warehouseId) return notify(isHindi ? 'उत्पाद और गोदाम चुनें' : 'Select product and warehouse');
    try {
      setBusy(true);
      await api.post(`/wholesaler/inventory/${endpoint}`, {
        productId,
        ...(addForm.variantId ? { variantId: addForm.variantId } : {}),
        warehouseId,
        ...(addForm.batchNo.trim() ? { batchNo: addForm.batchNo.trim() } : {}),
        quantity: Number(addForm.quantity),
        ...(addForm.manufacturingDate ? { manufacturingDate: addForm.manufacturingDate } : {}),
        ...(addForm.expiryDate ? { expiryDate: addForm.expiryDate } : {}),
        sourceType: addForm.sourceType,
        ...(addForm.sourceRef.trim() ? { sourceRef: addForm.sourceRef.trim() } : {}),
        ...(addForm.supplierName.trim() ? { supplierName: addForm.supplierName.trim() } : {}),
        ...(addForm.unitCostRupees ? { unitCostPaise: toPaiseInput(Number(addForm.unitCostRupees)) } : {}),
        ...(addForm.entryDate ? { entryDate: addForm.entryDate } : {}),
        ...(addForm.remarks.trim() ? { remarks: addForm.remarks.trim() } : {}),
        ...(addForm.documentUrl.trim() ? { documentUrl: addForm.documentUrl.trim() } : {}),
        idempotencyKey: `ui_${endpoint}_${Date.now()}`,
      });
      setAddForm((prev) => ({ ...prev, batchNo: '', sourceRef: '', remarks: '' }));
      await invalidateInventory();
      notify(isHindi ? 'स्टॉक सफलतापूर्वक अपडेट और बहीखाते में दर्ज हुआ' : 'Stock updated & ledger entry posted');
    } catch (err) {
      notify(getApiError(err));
    } finally {
      setBusy(false);
    }
  };

  const selectedAddProduct = products.find((p: { _id: string }) => p._id === (addForm.productId || products[0]?._id));

  return (
    <div className="space-y-5">
      {/* Top 15-Submenu Navigation Strip */}
      <Card className="p-3">
        <div className="flex flex-wrap gap-1.5">
          {SUBMENU_TABS.map((tItem) => (
            <button
              key={tItem.id}
              type="button"
              onClick={() => switchSubTab(tItem.id)}
              className={`px-3 py-1.5 rounded-xl text-[11px] font-bold transition-all ${
                tab === tItem.id
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              {isHindi ? tItem.hi : tItem.en}
            </button>
          ))}
        </div>
      </Card>

      {/* 1. INVENTORY DASHBOARD */}
      {tab === 'inventory_dashboard' && (
        <div className="space-y-5">
          <Card className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2 text-xs">
              <select value={dashWhId} onChange={(e) => setDashWhId(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी गोदाम' : 'All Warehouses'}</option>
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
              <select value={dashCatId} onChange={(e) => setDashCatId(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी श्रेणियाँ' : 'All Categories'}</option>
                {categories.map((c: { _id: string; name: string }) => <option key={c._id} value={c._id}>{c.name}</option>)}
              </select>
              <select value={dashBrand} onChange={(e) => setDashBrand(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी ब्रांड' : 'All Brands'}</option>
                {brands.map((b: string) => <option key={b} value={b}>{b}</option>)}
              </select>
              <select value={dashProdId} onChange={(e) => setDashProdId(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'सभी उत्पाद' : 'All Products'}</option>
                {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <select value={dashStockStatus} onChange={(e) => setDashStockStatus(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'स्टॉक स्थिति' : 'Stock Status'}</option>
                <option value="in_stock">{isHindi ? 'उपलब्ध' : 'In Stock'}</option>
                <option value="low_stock">{isHindi ? 'कम स्टॉक' : 'Low Stock'}</option>
                <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
              </select>
              <select value={dashBatchStatus} onChange={(e) => setDashBatchStatus(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
                <option value="">{isHindi ? 'बैच स्थिति' : 'Batch Status'}</option>
                <option value="active">Active</option>
                <option value="near_expiry">Near Expiry</option>
                <option value="expired">Expired</option>
                <option value="quarantined">Quarantined</option>
              </select>
              <input type="date" value={dashFrom} onChange={(e) => setDashFrom(e.target.value)} className="h-9 px-2 border rounded-xl" />
              <input type="date" value={dashTo} onChange={(e) => setDashTo(e.target.value)} className="h-9 px-2 border rounded-xl" />
            </div>
            <Button size="sm" variant="secondary" onClick={() => refetchDash()}>
              <RefreshCcw className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'रीफ़्रेश' : 'Refresh'}
            </Button>
          </Card>

          {dashLoading ? (
            <Card className="p-8 text-center text-xs text-slate-500">
              {isHindi ? 'लाइव इन्वेंटरी आँकड़े लोड हो रहे हैं...' : 'Loading live warehouse inventory metrics...'}
            </Card>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-3">
              {[
                { label: isHindi ? 'कुल उत्पाद' : 'Total Products', val: kpis.totalProducts ?? 0, target: 'inventory_current' as const, status: 'all' },
                { label: isHindi ? 'कुल स्टॉक मात्रा' : 'Total Stock Qty', val: kpis.totalStockQuantity ?? 0, target: 'inventory_current' as const, status: 'all' },
                { label: isHindi ? 'कुल उपलब्ध स्टॉक' : 'Total Available Stock', val: kpis.totalAvailableStock ?? 0, target: 'inventory_current' as const, status: 'in_stock' },
                { label: isHindi ? 'कुल आरक्षित स्टॉक' : 'Total Reserved Stock', val: kpis.totalReservedStock ?? 0, target: 'inventory_current' as const, status: 'all' },
                { label: isHindi ? 'कुल गोदाम स्टॉक' : 'Total Warehouse Stock', val: kpis.totalWarehouseStock ?? 0, target: 'inventory_warehouse' as const },
                {
                  label: isHindi ? 'कुल स्टॉक मूल्य' : 'Total Stock Value',
                  val: kpis.totalStockValuePaise === null || kpis.totalStockValuePaise === undefined ? '—' : formatINR(kpis.totalStockValuePaise),
                  target: 'inventory_current' as const,
                },
                { label: isHindi ? 'कम स्टॉक उत्पाद' : 'Low Stock Products', val: kpis.lowStockProducts ?? 0, target: 'inventory_low_stock' as const, tone: 'amber' as const },
                { label: isHindi ? 'स्टॉक समाप्त उत्पाद' : 'Out-of-Stock Products', val: kpis.outOfStockProducts ?? 0, target: 'inventory_out_of_stock' as const, tone: 'red' as const },
                { label: isHindi ? 'समाप्ति के करीब' : 'Near-Expiry Products', val: kpis.nearExpiryProducts ?? 0, target: 'inventory_expiry' as const, tone: 'amber' as const },
                { label: isHindi ? 'समय-सीमा समाप्त' : 'Expired Products', val: kpis.expiredProducts ?? 0, target: 'inventory_expiry' as const, tone: 'red' as const },
                { label: isHindi ? 'कुल बैच' : 'Total Batches', val: kpis.totalBatches ?? 0, target: 'inventory_batches' as const },
                { label: isHindi ? 'लंबित ट्रांसफर' : 'Pending Stock Transfers', val: kpis.pendingStockTransfers ?? 0, target: 'inventory_transfer' as const },
                { label: isHindi ? 'आज की आवक' : "Today's Stock In", val: kpis.todaysStockIn ?? 0, target: 'inventory_stock_in' as const, tone: 'green' as const },
                { label: isHindi ? 'आज की जावक' : "Today's Stock Out", val: kpis.todaysStockOut ?? 0, target: 'inventory_stock_out' as const },
                { label: isHindi ? 'आज के समायोजन' : "Today's Adjustments", val: kpis.todaysStockAdjustments ?? 0, target: 'inventory_adjustments' as const },
              ].map((card) => (
                <button
                  key={card.label}
                  type="button"
                  onClick={() => switchSubTab(card.target, card.status)}
                  className="text-left p-4 rounded-2xl border border-slate-200 bg-white hover:border-blue-400 hover:shadow-md transition"
                >
                  <div className="text-[11px] font-bold text-slate-500">{card.label}</div>
                  <div className="text-2xl font-black text-slate-900 mt-1 tabular-nums">{card.val}</div>
                  <Badge tone={card.tone || 'blue'} className="mt-2">
                    {isHindi ? 'फ़िल्टर खोलें →' : 'Inspect View →'}
                  </Badge>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 2. CURRENT STOCK */}
      {tab === 'inventory_current' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Boxes className="w-5 h-5 text-blue-600" />
              {isHindi ? 'वर्तमान गोदाम स्टॉक' : 'Current Stock Inventory'}
            </h2>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => switchSubTab('inventory_add')}>
                <Plus className="w-3.5 h-3.5 mr-1" /> {isHindi ? 'स्टॉक जोड़ें' : 'Add Stock'}
              </Button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-2 text-xs">
            <div className="relative lg:col-span-2">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-3" />
              <input
                value={csSearch}
                onChange={(e) => { setCsSearch(e.target.value); setCsPage(1); }}
                placeholder={isHindi ? 'उत्पाद नाम, SKU या बारकोड खोजें...' : 'Search product name, SKU or barcode...'}
                className="w-full h-9 pl-8 pr-3 border rounded-xl"
              />
            </div>
            <select value={csWhId} onChange={(e) => { setCsWhId(e.target.value); setCsPage(1); }} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="">{isHindi ? 'सभी गोदाम' : 'All Warehouses'}</option>
              {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
            </select>
            <select value={csStatus} onChange={(e) => { setCsStatus(e.target.value); setCsPage(1); }} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="all">{isHindi ? 'सभी स्थितियाँ' : 'All Statuses'}</option>
              <option value="in_stock">{isHindi ? 'उपलब्ध' : 'In Stock'}</option>
              <option value="low_stock">{isHindi ? 'कम स्टॉक' : 'Low Stock'}</option>
              <option value="out_of_stock">{isHindi ? 'स्टॉक समाप्त' : 'Out of Stock'}</option>
            </select>
            <select value={csSort} onChange={(e) => setCsSort(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="updated_desc">{isHindi ? 'नवीनतम अपडेट' : 'Last Updated'}</option>
              <option value="qty_desc">{isHindi ? 'मात्रा: अधिक से कम' : 'Quantity High → Low'}</option>
              <option value="qty_asc">{isHindi ? 'मात्रा: कम से अधिक' : 'Quantity Low → High'}</option>
            </select>
          </div>

          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 text-slate-600 font-bold">
                <tr>
                  <th className="text-left p-3">{isHindi ? 'उत्पाद / SKU' : 'Product / SKU'}</th>
                  <th className="text-left p-3">{isHindi ? 'श्रेणी / वेरिएंट' : 'Category / Variant'}</th>
                  <th className="text-left p-3">{isHindi ? 'गोदाम / बैच' : 'Warehouse / Batch'}</th>
                  <th className="text-right p-3">{isHindi ? 'कुल' : 'Total'}</th>
                  <th className="text-right p-3">{isHindi ? 'उपलब्ध' : 'Available'}</th>
                  <th className="text-right p-3">{isHindi ? 'आरक्षित' : 'Reserved'}</th>
                  <th className="text-right p-3">{isHindi ? 'खराब / समाप्त' : 'Dmg / Exp'}</th>
                  <th className="text-left p-3">{isHindi ? 'स्थिति व अंतिम हलचल' : 'Status & Last Move'}</th>
                  <th className="text-right p-3">{isHindi ? 'कार्रवाई' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {csLoading ? (
                  <tr><td colSpan={9} className="p-6 text-center text-slate-500">Loading stock...</td></tr>
                ) : (currentStockData?.items || []).length === 0 ? (
                  <tr><td colSpan={9} className="p-6 text-center text-slate-500">{isHindi ? 'कोई स्टॉक रिकॉर्ड नहीं मिला' : 'No stock records match filters'}</td></tr>
                ) : (
                  (currentStockData?.items || []).map((r: {
                    productId: string;
                    image?: string;
                    name: string;
                    sku: string;
                    barcode: string;
                    category: string;
                    variantSummary: string;
                    warehouseSummary: string;
                    batchNumber: string;
                    totalStock: number;
                    availableStock: number;
                    reservedStock: number;
                    damagedStock: number;
                    expiredStock: number;
                    unit: string;
                    lowStockThreshold: number;
                    stockStatus: string;
                    lastMovementLabel: string;
                    lastMovementAt?: string;
                  }) => (
                    <tr key={r.productId} className="hover:bg-slate-50">
                      <td className="p-3">
                        <div className="flex items-center gap-2.5">
                          {r.image ? <img src={r.image} alt={r.name} className="w-8 h-8 rounded-lg object-cover border" /> : <div className="w-8 h-8 rounded-lg bg-slate-100" />}
                          <div>
                            <div className="font-bold text-slate-900">{r.name}</div>
                            <div className="text-[10px] font-mono text-slate-500">{r.sku} • {r.barcode}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3">
                        <div className="font-semibold">{r.category}</div>
                        <div className="text-[10px] text-slate-500">{r.variantSummary}</div>
                      </td>
                      <td className="p-3">
                        <div className="max-w-[180px] truncate font-medium">{r.warehouseSummary}</div>
                        <div className="text-[10px] font-mono text-slate-500">Batch: {r.batchNumber}</div>
                      </td>
                      <td className="p-3 text-right font-bold tabular-nums">{r.totalStock} {r.unit}</td>
                      <td className="p-3 text-right font-black text-blue-700 tabular-nums">{r.availableStock}</td>
                      <td className="p-3 text-right text-amber-700 font-semibold tabular-nums">{r.reservedStock}</td>
                      <td className="p-3 text-right text-slate-600 tabular-nums">{r.damagedStock} / {r.expiredStock}</td>
                      <td className="p-3">
                        <Badge tone={r.stockStatus === 'out_of_stock' ? 'red' : r.stockStatus === 'low_stock' ? 'amber' : 'green'}>
                          {r.stockStatus.replace(/_/g, ' ')}
                        </Badge>
                        <div className="text-[10px] text-slate-500 mt-0.5">{r.lastMovementLabel}</div>
                      </td>
                      <td className="p-3 text-right space-x-1">
                        <Button size="sm" variant="secondary" onClick={() => { setLedProdId(r.productId); switchSubTab('inventory_ledger'); }}>
                          {isHindi ? 'इतिहास' : 'History'}
                        </Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
          {currentStockData?.pagination && (
            <div className="flex items-center justify-between text-xs text-slate-500">
              <span>Page {currentStockData.pagination.page} / {currentStockData.pagination.pages} ({currentStockData.pagination.total} items)</span>
              <div className="flex gap-2">
                <Button size="sm" variant="secondary" disabled={csPage <= 1} onClick={() => setCsPage((p) => p - 1)}>Prev</Button>
                <Button size="sm" variant="secondary" disabled={csPage >= currentStockData.pagination.pages} onClick={() => setCsPage((p) => p + 1)}>Next</Button>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* 3 & 5. ADD STOCK / STOCK IN */}
      {(tab === 'inventory_add' || tab === 'inventory_stock_in') && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ArrowDownLeft className="w-5 h-5 text-emerald-600" />
              {tab === 'inventory_add'
                ? (isHindi ? 'नया स्टॉक जोड़ें (सोर्स और बैच सहित)' : 'Add Stock with Batch, Warehouse & Source Traceability')
                : (isHindi ? 'स्टॉक आवक रसीद दर्ज करें' : 'Record Stock-In Receipt')}
            </h2>
            <form onSubmit={(e) => handleAddStock(e, tab === 'inventory_add' ? 'add-stock' : 'stock-in')} className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <select value={addForm.productId || products[0]?._id || ''} onChange={(e) => setAddForm({ ...addForm, productId: e.target.value, variantId: '' })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string; sku: string }) => <option key={p._id} value={p._id}>{p.name} ({p.sku})</option>)}
              </select>
              <select value={addForm.variantId} onChange={(e) => setAddForm({ ...addForm, variantId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="">{isHindi ? 'मानक पैक (कोई वेरिएंट नहीं)' : 'Base Product (No Variant)'}</option>
                {(selectedAddProduct?.variants || []).map((v: { variantId: string; label: string }) => <option key={v.variantId} value={v.variantId}>{v.label}</option>)}
              </select>
              <select value={addForm.warehouseId || warehouses[0]?._id || ''} onChange={(e) => setAddForm({ ...addForm, warehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {warehouses.map((w: { _id: string; name: string; code: string }) => <option key={w._id} value={w._id}>{w.name} ({w.code})</option>)}
              </select>
              <input required type="number" min={1} value={addForm.quantity} onChange={(e) => setAddForm({ ...addForm, quantity: e.target.value })} placeholder={isHindi ? 'मात्रा *' : 'Quantity to add *'} className="h-10 px-3 border rounded-xl" />

              <input value={addForm.batchNo} onChange={(e) => setAddForm({ ...addForm, batchNo: e.target.value })} placeholder={isHindi ? 'बैच नंबर (वैकल्पिक/ऑटो)' : 'Batch No (auto if blank)'} className="h-10 px-3 border rounded-xl font-mono uppercase" />
              <select value={addForm.sourceType} onChange={(e) => setAddForm({ ...addForm, sourceType: e.target.value as typeof addForm.sourceType })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="purchase_receipt">Purchase Receipt</option>
                <option value="opening_inventory">Opening Inventory</option>
                <option value="manual_addition">Authorized Manual Addition</option>
                <option value="return_receipt">Return Receipt</option>
                <option value="warehouse_transfer">Warehouse Transfer Receipt</option>
              </select>
              <input value={addForm.sourceRef} onChange={(e) => setAddForm({ ...addForm, sourceRef: e.target.value })} placeholder={isHindi ? 'स्रोत रेफरेंस / बिल नं.' : 'Source Ref / Invoice / PO #'} className="h-10 px-3 border rounded-xl" />
              <input value={addForm.supplierName} onChange={(e) => setAddForm({ ...addForm, supplierName: e.target.value })} placeholder={isHindi ? 'आपूर्तिकर्ता नाम' : 'Supplier Name'} className="h-10 px-3 border rounded-xl" />

              <div>
                <label className="text-[10px] font-bold text-slate-500">{isHindi ? 'निर्माण तिथि' : 'Mfg Date'}</label>
                <input type="date" value={addForm.manufacturingDate} onChange={(e) => setAddForm({ ...addForm, manufacturingDate: e.target.value })} className="w-full h-9 px-2 border rounded-xl" />
              </div>
              <div>
                <label className="text-[10px] font-bold text-slate-500">{isHindi ? 'समाप्ति तिथि' : 'Expiry Date'}</label>
                <input type="date" value={addForm.expiryDate} onChange={(e) => setAddForm({ ...addForm, expiryDate: e.target.value })} className="w-full h-9 px-2 border rounded-xl" />
              </div>
              <input type="number" step="0.01" min="0" value={addForm.unitCostRupees} onChange={(e) => setAddForm({ ...addForm, unitCostRupees: e.target.value })} placeholder={isHindi ? 'इकाई लागत (₹)' : 'Purchase Cost (₹/unit)'} className="h-10 px-3 border rounded-xl self-end" />
              <input value={addForm.remarks} onChange={(e) => setAddForm({ ...addForm, remarks: e.target.value })} placeholder={isHindi ? 'टिप्पणी' : 'Remarks'} className="h-10 px-3 border rounded-xl self-end" />

              <div className="sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={busy}>
                  <CheckCircle2 className="w-4 h-4 mr-1" /> {isHindi ? 'स्टॉक जोड़ें और बहीखाते में दर्ज करें' : 'Confirm Stock Addition & Post Ledger'}
                </Button>
              </div>
            </form>
          </Card>

          <Card className="p-5 space-y-3">
            <h3 className="text-sm font-black text-slate-900">{isHindi ? 'हालिया स्टॉक आवक रसीदें' : 'Stock-In Receipts'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 text-slate-600 font-bold">
                  <tr>
                    <th className="text-left p-3">Stock-In ID</th>
                    <th className="text-left p-3">{isHindi ? 'उत्पाद व बैच' : 'Product & Batch'}</th>
                    <th className="text-left p-3">{isHindi ? 'गोदाम' : 'Warehouse'}</th>
                    <th className="text-right p-3">{isHindi ? 'मात्रा' : 'Qty'}</th>
                    <th className="text-left p-3">{isHindi ? 'स्रोत संदर्भ' : 'Source Reference'}</th>
                    <th className="text-left p-3">{isHindi ? 'स्थिति' : 'Status'}</th>
                    <th className="text-right p-3">{isHindi ? 'कार्रवाई' : 'Verify'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {stockInList.map((s: { _id: string; stockInId: string; productId?: { name?: string; sku?: string }; batchNo: string; warehouseId?: { name?: string }; quantity: number; unit: string; sourceType: string; sourceRef: string; status: string }) => (
                    <tr key={s._id}>
                      <td className="p-3 font-mono font-bold">{s.stockInId}</td>
                      <td className="p-3">{s.productId?.name} <span className="text-[10px] font-mono text-slate-500">({s.batchNo})</span></td>
                      <td className="p-3">{s.warehouseId?.name || 'Main'}</td>
                      <td className="p-3 text-right font-black text-emerald-700">+{s.quantity} {s.unit}</td>
                      <td className="p-3">{s.sourceType} · <span className="font-mono">{s.sourceRef}</span></td>
                      <td className="p-3"><Badge tone={s.status === 'confirmed' ? 'green' : s.status === 'pending_verification' ? 'amber' : 'red'}>{s.status}</Badge></td>
                      <td className="p-3 text-right">
                        {s.status === 'pending_verification' && (
                          <Button size="sm" onClick={async () => {
                            try {
                              await api.patch(`/wholesaler/inventory/stock-in/${s._id}/verify`, { decision: 'confirmed' });
                              await invalidateInventory();
                              notify('Stock-in confirmed');
                            } catch (err) { notify(getApiError(err)); }
                          }}>Confirm</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 4. STOCK ADJUSTMENT */}
      {tab === 'inventory_adjustments' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <SlidersHorizontal className="w-5 h-5 text-blue-600" />
              {isHindi ? 'नियंत्रित स्टॉक समायोजन' : 'Controlled Stock Adjustment'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setBusy(true);
                  await api.post('/wholesaler/inventory/adjustments', {
                    productId: adjForm.productId || products[0]?._id,
                    warehouseId: adjForm.warehouseId || warehouses[0]?._id,
                    ...(adjForm.batchId ? { batchId: adjForm.batchId } : {}),
                    adjustmentType: adjForm.adjustmentType,
                    adjustmentQty: Number(adjForm.adjustmentQty),
                    reason: adjForm.reason,
                    ...(adjForm.remarks ? { remarks: adjForm.remarks } : {}),
                    idempotencyKey: `adj_${Date.now()}`,
                  });
                  setAdjForm((prev) => ({ ...prev, reason: '', remarks: '' }));
                  await invalidateInventory();
                  notify(isHindi ? 'समायोजन सफलतापूर्वक दर्ज किया गया' : 'Stock adjustment submitted');
                } catch (err) {
                  notify(getApiError(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <select value={adjForm.productId || products[0]?._id || ''} onChange={(e) => setAdjForm({ ...adjForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <select value={adjForm.warehouseId || warehouses[0]?._id || ''} onChange={(e) => setAdjForm({ ...adjForm, warehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
              <select value={adjForm.batchId} onChange={(e) => setAdjForm({ ...adjForm, batchId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="">{isHindi ? 'कोई विशिष्ट बैच नहीं (कुल गोदाम)' : 'Warehouse-level (Optional Batch)'}</option>
                {batchesList.map((b: { _id: string; batchNo: string; availableQty: number }) => <option key={b._id} value={b._id}>{b.batchNo} ({b.availableQty} avail)</option>)}
              </select>
              <select value={adjForm.adjustmentType} onChange={(e) => setAdjForm({ ...adjForm, adjustmentType: e.target.value as typeof adjForm.adjustmentType })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="increase">Increase Stock (+)</option>
                <option value="decrease">Decrease Stock (-)</option>
                <option value="damaged">Damaged Stock (-)</option>
                <option value="expired">Expired Stock (-)</option>
                <option value="missing">Missing / Shrinkage (-)</option>
                <option value="physical_count">Physical Count Correction (=)</option>
                <option value="other">Other Authorized Adjustment (+)</option>
              </select>
              <input required type="number" min={0} value={adjForm.adjustmentQty} onChange={(e) => setAdjForm({ ...adjForm, adjustmentQty: e.target.value })} placeholder="Qty / Physical Target" className="h-10 px-3 border rounded-xl" />
              <input required value={adjForm.reason} onChange={(e) => setAdjForm({ ...adjForm, reason: e.target.value })} placeholder={isHindi ? 'वैध कारण अनिवार्य *' : 'Mandatory Audit Reason *'} className="h-10 px-3 border rounded-xl sm:col-span-2" />
              <input value={adjForm.remarks} onChange={(e) => setAdjForm({ ...adjForm, remarks: e.target.value })} placeholder={isHindi ? 'टिप्पणी' : 'Remarks'} className="h-10 px-3 border rounded-xl" />
              <div className="sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={busy}>{isHindi ? 'समायोजन पोस्ट करें' : 'Post Audited Stock Adjustment'}</Button>
              </div>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-black mb-3">{isHindi ? 'समायोजन इतिहास व स्वीकृतियाँ' : 'Adjustment Log & Approvals'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">ID</th>
                    <th className="text-left p-3">Product / Warehouse</th>
                    <th className="text-left p-3">Type</th>
                    <th className="text-right p-3">Prev → New (Delta)</th>
                    <th className="text-left p-3">Reason / Staff</th>
                    <th className="text-left p-3">Status</th>
                    <th className="text-right p-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {adjList.map((a: { _id: string; adjustmentId: string; productId?: { name?: string }; warehouseId?: { name?: string }; adjustmentType: string; previousQty: number; newQty: number; adjustmentQty: number; reason: string; requestedByName?: string; status: string }) => (
                    <tr key={a._id}>
                      <td className="p-3 font-mono font-bold">{a.adjustmentId}</td>
                      <td className="p-3">{a.productId?.name} · <span className="text-slate-500">{a.warehouseId?.name}</span></td>
                      <td className="p-3 uppercase font-bold text-[10px]">{a.adjustmentType}</td>
                      <td className="p-3 text-right font-mono">{a.previousQty} → <b>{a.newQty}</b> ({a.adjustmentQty > 0 ? `+${a.adjustmentQty}` : a.adjustmentQty})</td>
                      <td className="p-3">{a.reason} <span className="text-[10px] text-slate-400">({a.requestedByName})</span></td>
                      <td className="p-3"><Badge tone={a.status === 'completed' ? 'green' : a.status === 'pending_approval' ? 'amber' : 'red'}>{a.status}</Badge></td>
                      <td className="p-3 text-right space-x-1">
                        {a.status === 'pending_approval' && (
                          <>
                            <Button size="sm" onClick={async () => { await api.patch(`/wholesaler/inventory/adjustments/${a._id}/decision`, { decision: 'approved' }); await invalidateInventory(); }}>Approve</Button>
                            <Button size="sm" variant="secondary" onClick={async () => { await api.patch(`/wholesaler/inventory/adjustments/${a._id}/decision`, { decision: 'rejected' }); await invalidateInventory(); }}>Reject</Button>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 6. STOCK OUT */}
      {tab === 'inventory_stock_out' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ArrowUpRight className="w-5 h-5 text-rose-600" />
              {isHindi ? 'स्टॉक जावक (स्रोत संदर्भ सहित)' : 'Controlled Stock Out'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setBusy(true);
                  await api.post('/wholesaler/inventory/stock-out', {
                    productId: outForm.productId || products[0]?._id,
                    warehouseId: outForm.warehouseId || warehouses[0]?._id,
                    ...(outForm.batchId ? { batchId: outForm.batchId } : {}),
                    quantity: Number(outForm.quantity),
                    sourceType: outForm.sourceType,
                    sourceRef: outForm.sourceRef,
                    reason: outForm.reason,
                    idempotencyKey: `out_${Date.now()}`,
                  });
                  setOutForm((prev) => ({ ...prev, sourceRef: '', reason: '' }));
                  await invalidateInventory();
                  notify(isHindi ? 'स्टॉक जावक सफलतापूर्वक दर्ज हुआ' : 'Stock out recorded cleanly');
                } catch (err) {
                  notify(getApiError(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <select value={outForm.productId || products[0]?._id || ''} onChange={(e) => setOutForm({ ...outForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <select value={outForm.warehouseId || warehouses[0]?._id || ''} onChange={(e) => setOutForm({ ...outForm, warehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
              <select value={outForm.sourceType} onChange={(e) => setOutForm({ ...outForm, sourceType: e.target.value as typeof outForm.sourceType })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="manual_removal">Authorized Manual Stock Removal</option>
                <option value="damaged_removal">Damaged Stock Removal</option>
                <option value="expired_disposal">Expired Stock Disposal</option>
                <option value="order_fulfilment">Order Fulfilment</option>
                <option value="warehouse_dispatch">Warehouse Dispatch</option>
              </select>
              <input required type="number" min={1} value={outForm.quantity} onChange={(e) => setOutForm({ ...outForm, quantity: e.target.value })} placeholder="Qty" className="h-10 px-3 border rounded-xl" />
              <input required value={outForm.sourceRef} onChange={(e) => setOutForm({ ...outForm, sourceRef: e.target.value })} placeholder={isHindi ? 'स्रोत लेनदेन ID (अनिवार्य) *' : 'Source Transaction ID (Required) *'} className="h-10 px-3 border rounded-xl sm:col-span-2" />
              <input required value={outForm.reason} onChange={(e) => setOutForm({ ...outForm, reason: e.target.value })} placeholder={isHindi ? 'कारण *' : 'Removal Reason *'} className="h-10 px-3 border rounded-xl sm:col-span-2" />
              <div className="sm:col-span-2 lg:col-span-4">
                <Button type="submit" disabled={busy}>{isHindi ? 'स्टॉक घटाएँ' : 'Post Stock Out'}</Button>
              </div>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-black mb-3">{isHindi ? 'स्टॉक जावक रिकॉर्ड' : 'Stock-Out Records'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">Stock-Out ID</th>
                    <th className="text-left p-3">Product / Batch</th>
                    <th className="text-left p-3">Warehouse</th>
                    <th className="text-right p-3">Qty Removed</th>
                    <th className="text-left p-3">Source Ref & Reason</th>
                    <th className="text-left p-3">Date / Staff</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {stockOutList.map((o: { _id: string; stockOutId: string; productId?: { name?: string }; batchNo?: string; warehouseId?: { name?: string }; quantity: number; unit: string; sourceType: string; sourceRef: string; reason: string; entryDate: string; processedByName?: string }) => (
                    <tr key={o._id}>
                      <td className="p-3 font-mono font-bold">{o.stockOutId}</td>
                      <td className="p-3">{o.productId?.name} {o.batchNo ? `(${o.batchNo})` : ''}</td>
                      <td className="p-3">{o.warehouseId?.name}</td>
                      <td className="p-3 text-right font-black text-rose-700">-{o.quantity} {o.unit}</td>
                      <td className="p-3">{o.sourceType} · <b className="font-mono">{o.sourceRef}</b> — {o.reason}</td>
                      <td className="p-3 text-slate-500">{formatDateIST(o.entryDate)} · {o.processedByName}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 7. BATCH MANAGEMENT */}
      {tab === 'inventory_batches' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Layers className="w-5 h-5 text-blue-600" />
              {isHindi ? 'बैच बनाएँ और प्रबंधित करें' : 'Batch Management'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setBusy(true);
                  await api.post('/wholesaler/inventory/batches', {
                    productId: batchForm.productId || products[0]?._id,
                    warehouseId: batchForm.warehouseId || warehouses[0]?._id,
                    batchNo: batchForm.batchNo,
                    initialQty: Number(batchForm.initialQty),
                    ...(batchForm.manufacturingDate ? { manufacturingDate: batchForm.manufacturingDate } : {}),
                    ...(batchForm.expiryDate ? { expiryDate: batchForm.expiryDate } : {}),
                    ...(batchForm.purchaseRupees ? { purchasePricePaise: toPaiseInput(Number(batchForm.purchaseRupees)) } : {}),
                    ...(batchForm.stockReceiptRef ? { stockReceiptRef: batchForm.stockReceiptRef } : {}),
                  });
                  setBatchForm((prev) => ({ ...prev, batchNo: '', stockReceiptRef: '' }));
                  await invalidateInventory();
                  notify(isHindi ? 'नया बैच बनाया गया' : 'Batch created');
                } catch (err) {
                  notify(getApiError(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <select value={batchForm.productId || products[0]?._id || ''} onChange={(e) => setBatchForm({ ...batchForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <select value={batchForm.warehouseId || warehouses[0]?._id || ''} onChange={(e) => setBatchForm({ ...batchForm, warehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
              </select>
              <input required value={batchForm.batchNo} onChange={(e) => setBatchForm({ ...batchForm, batchNo: e.target.value })} placeholder="Batch No *" className="h-10 px-3 border rounded-xl font-mono uppercase" />
              <input required type="number" min={1} value={batchForm.initialQty} onChange={(e) => setBatchForm({ ...batchForm, initialQty: e.target.value })} placeholder="Initial Qty *" className="h-10 px-3 border rounded-xl" />
              <input type="date" value={batchForm.manufacturingDate} onChange={(e) => setBatchForm({ ...batchForm, manufacturingDate: e.target.value })} className="h-10 px-3 border rounded-xl" />
              <input type="date" value={batchForm.expiryDate} onChange={(e) => setBatchForm({ ...batchForm, expiryDate: e.target.value })} className="h-10 px-3 border rounded-xl" />
              <input value={batchForm.stockReceiptRef} onChange={(e) => setBatchForm({ ...batchForm, stockReceiptRef: e.target.value })} placeholder="Stock Receipt Ref" className="h-10 px-3 border rounded-xl" />
              <Button type="submit" disabled={busy}>{isHindi ? 'बैच जोड़ें' : '+ Create Batch'}</Button>
            </form>
          </Card>

          <Card className="p-5">
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">Batch No</th>
                    <th className="text-left p-3">Product / Warehouse</th>
                    <th className="text-left p-3">Mfg / Expiry</th>
                    <th className="text-right p-3">Avail / Init</th>
                    <th className="text-left p-3">Status</th>
                    <th className="text-right p-3">Controls</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {batchesList.map((b: { _id: string; batchNo: string; productId?: { name?: string; sku?: string }; warehouseId?: { name?: string }; manufacturingDate?: string; expiryDate?: string; availableQty: number; initialQty: number; status: string }) => (
                    <tr key={b._id}>
                      <td className="p-3 font-mono font-bold">{b.batchNo}</td>
                      <td className="p-3">{b.productId?.name} · <span className="text-slate-500">{b.warehouseId?.name}</span></td>
                      <td className="p-3 text-slate-600">{b.manufacturingDate ? formatDateIST(b.manufacturingDate) : '—'} → <b>{b.expiryDate ? formatDateIST(b.expiryDate) : 'No Expiry'}</b></td>
                      <td className="p-3 text-right font-bold tabular-nums">{b.availableQty} / {b.initialQty}</td>
                      <td className="p-3"><Badge tone={b.status === 'active' ? 'green' : b.status === 'near_expiry' ? 'amber' : 'red'}>{b.status}</Badge></td>
                      <td className="p-3 text-right space-x-1">
                        {b.status === 'active' && (
                          <Button size="sm" variant="secondary" onClick={async () => { await api.patch(`/wholesaler/inventory/batches/${b._id}`, { status: 'quarantined', quarantineReason: 'Manual QC quarantine' }); await invalidateInventory(); }}>Quarantine</Button>
                        )}
                        {(b.status === 'quarantined' || b.status === 'blocked') && (
                          <Button size="sm" onClick={async () => { await api.patch(`/wholesaler/inventory/batches/${b._id}`, { status: 'active' }); await invalidateInventory(); }}>Release</Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 8. EXPIRY MANAGEMENT */}
      {tab === 'inventory_expiry' && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <Clock className="w-5 h-5 text-amber-600" />
              {isHindi ? 'समाप्ति ट्रैकिंग और अलर्ट' : 'Batch & Product Expiry Tracking'}
            </h2>
            <div className="flex flex-wrap gap-1.5 text-xs">
              {[
                { id: 'all', label: `All` },
                { id: '7', label: `≤ 7 Days (${expiryData?.counts?.in7Days ?? 0})` },
                { id: '15', label: `≤ 15 Days (${expiryData?.counts?.in15Days ?? 0})` },
                { id: '30', label: `≤ 30 Days (${expiryData?.counts?.in30Days ?? 0})` },
                { id: '60', label: `≤ 60 Days (${expiryData?.counts?.in60Days ?? 0})` },
                { id: 'expired', label: `Expired (${expiryData?.counts?.expired ?? 0})` },
              ].map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => setExpiryWindow(w.id)}
                  className={`px-3 py-1.5 rounded-xl font-bold ${expiryWindow === w.id ? 'bg-amber-600 text-white' : 'bg-slate-100 text-slate-700'}`}
                >
                  {w.label}
                </button>
              ))}
            </div>
          </div>

          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Product / Batch</th>
                  <th className="text-left p-3">Warehouse</th>
                  <th className="text-left p-3">Expiry Date</th>
                  <th className="text-right p-3">Days Left</th>
                  <th className="text-right p-3">Available</th>
                  <th className="text-left p-3">Status</th>
                  <th className="text-right p-3">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {(expiryData?.items || []).map((b: { _id: string; batchNo: string; productId?: { name?: string; sku?: string }; warehouseId?: { name?: string }; expiryDate: string; daysRemaining: number | null; availableQty: number; status: string }) => (
                  <tr key={b._id}>
                    <td className="p-3"><b>{b.productId?.name}</b> <span className="font-mono text-[10px]">({b.batchNo})</span></td>
                    <td className="p-3">{b.warehouseId?.name}</td>
                    <td className="p-3 font-semibold">{formatDateIST(b.expiryDate)}</td>
                    <td className="p-3 text-right font-black tabular-nums">{b.daysRemaining !== null ? `${b.daysRemaining}d` : '—'}</td>
                    <td className="p-3 text-right font-bold">{b.availableQty}</td>
                    <td className="p-3"><Badge tone={b.status === 'expired' ? 'red' : 'amber'}>{b.status}</Badge></td>
                    <td className="p-3 text-right space-x-1">
                      {b.availableQty > 0 && (
                        <>
                          <Button size="sm" variant="secondary" onClick={async () => { await api.post(`/wholesaler/inventory/expiry/${b._id}/action`, { action: 'quarantine', reason: 'Expiry quarantine hold' }); await invalidateInventory(); }}>Quarantine</Button>
                          <Button size="sm" variant="secondary" onClick={async () => { await api.post(`/wholesaler/inventory/expiry/${b._id}/action`, { action: 'dispose', reason: 'Authorized expired disposal' }); await invalidateInventory(); }}>Dispose</Button>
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

      {/* 9. LOW STOCK */}
      {tab === 'inventory_low_stock' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-600" />
            {isHindi ? 'कम स्टॉक अलर्ट और रीस्टॉक' : 'Low Stock Alert & Threshold Controls'}
          </h2>
          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Product / SKU</th>
                  <th className="text-right p-3">Available / Reserved</th>
                  <th className="text-right p-3">Low Threshold</th>
                  <th className="text-right p-3">Replenish Need</th>
                  <th className="text-right p-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {lowStockList.length === 0 ? (
                  <tr><td colSpan={5} className="p-6 text-center text-slate-500">All stocked SKUs are above threshold.</td></tr>
                ) : (
                  lowStockList.map((l: { productId: string; name: string; sku: string; availableStock: number; reservedStock: number; lowStockThreshold: number; requiredReplenishmentQty: number; unit: string }) => (
                    <tr key={l.productId}>
                      <td className="p-3"><b>{l.name}</b> <span className="font-mono text-[10px]">({l.sku})</span></td>
                      <td className="p-3 text-right font-black text-amber-700">{l.availableStock} / {l.reservedStock} {l.unit}</td>
                      <td className="p-3 text-right">
                        <div className="inline-flex items-center gap-1">
                          <input
                            type="number"
                            value={thresholdDraft[l.productId] ?? String(l.lowStockThreshold)}
                            onChange={(e) => setThresholdDraft({ ...thresholdDraft, [l.productId]: e.target.value })}
                            className="w-16 h-8 px-2 border rounded-lg text-right"
                          />
                          <Button size="sm" variant="secondary" onClick={async () => {
                            await api.patch(`/wholesaler/inventory/threshold/${l.productId}`, { lowStockThreshold: Number(thresholdDraft[l.productId] ?? l.lowStockThreshold) });
                            await invalidateInventory();
                            notify('Threshold updated');
                          }}>Save</Button>
                        </div>
                      </td>
                      <td className="p-3 text-right font-bold text-blue-700">+{l.requiredReplenishmentQty}</td>
                      <td className="p-3 text-right">
                        <Button size="sm" onClick={() => { setAddForm((f) => ({ ...f, productId: l.productId })); switchSubTab('inventory_add'); }}>+ Restock</Button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 10. OUT OF STOCK */}
      {tab === 'inventory_out_of_stock' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <PackageX className="w-5 h-5 text-rose-600" />
            {isHindi ? 'स्टॉक समाप्त उत्पाद' : 'Out-of-Stock Products'}
          </h2>
          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Product / SKU</th>
                  <th className="text-left p-3">Product Status</th>
                  <th className="text-right p-3">Reserved</th>
                  <th className="text-left p-3">Last Stock-Out Ref</th>
                  <th className="text-right p-3">Restock</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {outStockList.map((o: { productId: string; name: string; sku: string; productStatus: string; isProductInactive: boolean; reservedStock: number; lastStockOutRef: string; lastUpdated?: string }) => (
                  <tr key={o.productId}>
                    <td className="p-3"><b>{o.name}</b> <span className="font-mono text-[10px]">({o.sku})</span></td>
                    <td className="p-3"><Badge tone={o.isProductInactive ? 'slate' : 'red'}>{o.isProductInactive ? 'Inactive (Disabled)' : o.productStatus}</Badge></td>
                    <td className="p-3 text-right">{o.reservedStock}</td>
                    <td className="p-3 font-mono">{o.lastStockOutRef} · {o.lastUpdated ? formatDateIST(o.lastUpdated) : ''}</td>
                    <td className="p-3 text-right">
                      <Button size="sm" onClick={() => { setAddForm((f) => ({ ...f, productId: o.productId })); switchSubTab('inventory_add'); }}>+ Add Stock</Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 11. WAREHOUSE-WISE STOCK */}
      {tab === 'inventory_warehouse' && (
        <div className="space-y-5">
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {whSummaryList.map((w: { _id: string; code: string; name: string; address: string; city: string; pincode: string; isActive: boolean; productsStored: number; totalQuantity: number; lowStockCount: number; outOfStockCount: number }) => (
              <button
                key={w._id}
                type="button"
                onClick={() => setSelectedWhId(w._id)}
                className={`text-left p-4 rounded-2xl border transition ${activeWhIdForDetail === w._id ? 'border-blue-600 bg-blue-50/40 shadow-sm' : 'border-slate-200 bg-white hover:border-blue-300'}`}
              >
                <div className="flex items-center justify-between mb-1">
                  <Badge tone="blue">{w.code}</Badge>
                  <Badge tone={w.isActive ? 'green' : 'slate'}>{w.isActive ? 'Active' : 'Inactive'}</Badge>
                </div>
                <div className="font-black text-sm text-slate-900">{w.name}</div>
                <div className="text-[11px] text-slate-500">{w.address}, {w.city} - {w.pincode}</div>
                <div className="grid grid-cols-4 gap-1 mt-3 pt-2 border-t text-center text-[10px]">
                  <div><b className="text-xs block">{w.productsStored}</b>SKUs</div>
                  <div><b className="text-xs block text-blue-700">{w.totalQuantity}</b>Units</div>
                  <div><b className="text-xs block text-amber-600">{w.lowStockCount}</b>Low</div>
                  <div><b className="text-xs block text-rose-600">{w.outOfStockCount}</b>Out</div>
                </div>
              </button>
            ))}
          </div>

          {whDetail && (
            <Card className="p-5 space-y-3">
              <h3 className="text-sm font-black flex items-center gap-2">
                <Warehouse className="w-4 h-4 text-blue-600" />
                {whDetail.warehouse?.name} — {isHindi ? 'उत्पाद व बैच स्टॉक' : 'Warehouse Stock Breakdown'}
              </h3>
              <div className="overflow-x-auto border rounded-2xl">
                <table className="w-full text-xs">
                  <thead className="bg-slate-50 font-bold text-slate-600">
                    <tr>
                      <th className="text-left p-3">Product</th>
                      <th className="text-right p-3">Warehouse Qty</th>
                      <th className="text-right p-3">Global Available</th>
                      <th className="text-right p-3">Global Reserved</th>
                      <th className="text-right p-3">Batches</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {(whDetail.items || []).map((i: { productId: string; name: string; sku: string; warehouseQty: number; globalAvailableStock: number; globalReservedStock: number; unit: string; batches: unknown[] }) => (
                      <tr key={i.productId}>
                        <td className="p-3"><b>{i.name}</b> <span className="font-mono text-[10px]">({i.sku})</span></td>
                        <td className="p-3 text-right font-black text-blue-700">{i.warehouseQty} {i.unit}</td>
                        <td className="p-3 text-right">{i.globalAvailableStock}</td>
                        <td className="p-3 text-right text-amber-700">{i.globalReservedStock}</td>
                        <td className="p-3 text-right">{i.batches.length}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* 12. STOCK TRANSFER */}
      {tab === 'inventory_transfer' && (
        <div className="space-y-5">
          <Card className="p-5 space-y-4">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              <ArrowRightLeft className="w-5 h-5 text-blue-600" />
              {isHindi ? 'गोदाम-से-गोदाम स्टॉक स्थानांतरण' : 'Warehouse-to-Warehouse Stock Transfer'}
            </h2>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                try {
                  setBusy(true);
                  await api.post('/wholesaler/inventory/transfers', {
                    sourceWarehouseId: trfForm.sourceWarehouseId || warehouses[0]?._id,
                    destinationWarehouseId: trfForm.destinationWarehouseId || warehouses[1]?._id || '',
                    productId: trfForm.productId || products[0]?._id,
                    ...(trfForm.batchId ? { batchId: trfForm.batchId } : {}),
                    requestedQty: Number(trfForm.requestedQty),
                    ...(trfForm.expectedArrivalDate ? { expectedArrivalDate: trfForm.expectedArrivalDate } : {}),
                    ...(trfForm.reason ? { reason: trfForm.reason } : {}),
                    ...(trfForm.remarks ? { remarks: trfForm.remarks } : {}),
                    idempotencyKey: `trf_${Date.now()}`,
                  });
                  setTrfForm((prev) => ({ ...prev, reason: '', remarks: '' }));
                  await invalidateInventory();
                  notify(isHindi ? 'ट्रांसफर अनुरोध दर्ज किया गया' : 'Stock transfer initiated');
                } catch (err) {
                  notify(getApiError(err));
                } finally {
                  setBusy(false);
                }
              }}
              className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs"
            >
              <select value={trfForm.sourceWarehouseId || warehouses[0]?._id || ''} onChange={(e) => setTrfForm({ ...trfForm, sourceWarehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>From: {w.name}</option>)}
              </select>
              <select value={trfForm.destinationWarehouseId || warehouses[1]?._id || ''} onChange={(e) => setTrfForm({ ...trfForm, destinationWarehouseId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="">{isHindi ? 'गंतव्य गोदाम चुनें *' : 'Select Destination Warehouse *'}</option>
                {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>To: {w.name}</option>)}
              </select>
              <select value={trfForm.productId || products[0]?._id || ''} onChange={(e) => setTrfForm({ ...trfForm, productId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
              </select>
              <input required type="number" min={1} value={trfForm.requestedQty} onChange={(e) => setTrfForm({ ...trfForm, requestedQty: e.target.value })} placeholder="Transfer Qty *" className="h-10 px-3 border rounded-xl" />
              <select value={trfForm.batchId} onChange={(e) => setTrfForm({ ...trfForm, batchId: e.target.value })} className="h-10 px-3 border rounded-xl bg-white">
                <option value="">{isHindi ? 'बैच (वैकल्पिक)' : 'Batch (Optional)'}</option>
                {batchesList.map((b: { _id: string; batchNo: string; availableQty: number }) => <option key={b._id} value={b._id}>{b.batchNo} ({b.availableQty})</option>)}
              </select>
              <input value={trfForm.reason} onChange={(e) => setTrfForm({ ...trfForm, reason: e.target.value })} placeholder="Transfer Reason" className="h-10 px-3 border rounded-xl sm:col-span-2" />
              <Button type="submit" disabled={busy}>{isHindi ? 'ट्रांसफर बनाएँ' : 'Create Transfer'}</Button>
            </form>
          </Card>

          <Card className="p-5">
            <h3 className="text-sm font-black mb-3">{isHindi ? 'स्थानांतरण वर्कफ़्लो (डिस्पैच और प्राप्ति)' : 'Active & Historical Stock Transfers'}</h3>
            <div className="overflow-x-auto border rounded-2xl">
              <table className="w-full text-xs">
                <thead className="bg-slate-50 font-bold text-slate-600">
                  <tr>
                    <th className="text-left p-3">Transfer ID</th>
                    <th className="text-left p-3">Product & Batch</th>
                    <th className="text-left p-3">Route</th>
                    <th className="text-right p-3">Req / Disp / Recv / Disc</th>
                    <th className="text-left p-3">Status</th>
                    <th className="text-right p-3">Workflow Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {transfersList.map((t: { _id: string; transferId: string; productId?: { name?: string }; batchNo?: string; sourceWarehouseId?: { name?: string }; destinationWarehouseId?: { name?: string }; requestedQty: number; dispatchedQty: number; receivedQty: number; discrepancyQty: number; status: string }) => (
                    <tr key={t._id}>
                      <td className="p-3 font-mono font-bold">{t.transferId}</td>
                      <td className="p-3">{t.productId?.name} {t.batchNo ? `(${t.batchNo})` : ''}</td>
                      <td className="p-3">{t.sourceWarehouseId?.name} → <b>{t.destinationWarehouseId?.name}</b></td>
                      <td className="p-3 text-right font-mono">{t.requestedQty} / {t.dispatchedQty} / {t.receivedQty} / <span className="text-rose-600">{t.discrepancyQty}</span></td>
                      <td className="p-3"><Badge tone={t.status === 'completed' ? 'green' : t.status === 'in_transit' ? 'blue' : t.status === 'partially_received' ? 'amber' : 'slate'}>{t.status}</Badge></td>
                      <td className="p-3 text-right space-x-1">
                        {t.status === 'requested' && (
                          <Button size="sm" variant="secondary" onClick={async () => { await api.patch(`/wholesaler/inventory/transfers/${t._id}/status`, { status: 'approved' }); await invalidateInventory(); }}>Approve</Button>
                        )}
                        {['requested', 'approved', 'draft'].includes(t.status) && (
                          <Button size="sm" onClick={async () => {
                            try { await api.post(`/wholesaler/inventory/transfers/${t._id}/dispatch`, {}); await invalidateInventory(); notify('Dispatched cleanly'); } catch (err) { notify(getApiError(err)); }
                          }}>Dispatch</Button>
                        )}
                        {['dispatched', 'in_transit'].includes(t.status) && (
                          <div className="inline-flex items-center gap-1">
                            <input
                              type="number"
                              min={0}
                              max={t.dispatchedQty}
                              value={receiveQtyMap[t._id]?.qty ?? String(t.dispatchedQty)}
                              onChange={(e) => setReceiveQtyMap({ ...receiveQtyMap, [t._id]: { qty: e.target.value, notes: receiveQtyMap[t._id]?.notes || '' } })}
                              className="w-16 h-8 px-2 border rounded-lg text-right"
                            />
                            <Button size="sm" onClick={async () => {
                              try {
                                const q = Number(receiveQtyMap[t._id]?.qty ?? t.dispatchedQty);
                                await api.post(`/wholesaler/inventory/transfers/${t._id}/receive`, { receivedQty: q, discrepancyNotes: receiveQtyMap[t._id]?.notes || undefined });
                                await invalidateInventory();
                                notify('Transfer received');
                              } catch (err) { notify(getApiError(err)); }
                            }}>Receive</Button>
                          </div>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {/* 13 & 14. INVENTORY LEDGER & MOVEMENT HISTORY */}
      {(tab === 'inventory_ledger' || tab === 'inventory_movements') && (
        <Card className="p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
              {tab === 'inventory_ledger' ? <ClipboardCheck className="w-5 h-5 text-blue-600" /> : <History className="w-5 h-5 text-blue-600" />}
              {tab === 'inventory_ledger'
                ? (isHindi ? 'इन्वेंटरी ऑडिट बहीखाता (Append-Only Ledger)' : 'Auditable Append-Only Inventory Ledger')
                : (isHindi ? 'स्टॉक आवाजाही इतिहास' : 'Stock Movement History')}
            </h2>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" onClick={() => downloadLedger('csv')}>
                <Download className="w-3.5 h-3.5 mr-1" /> CSV
              </Button>
              <Button size="sm" variant="secondary" onClick={() => downloadLedger('xlsx')}>
                <FileSpreadsheet className="w-3.5 h-3.5 mr-1" /> Excel (.xlsx)
              </Button>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-6 gap-2 text-xs">
            <select value={ledType} onChange={(e) => setLedType(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="all">All Movement Types</option>
              <option value="stock_in">Stock In</option>
              <option value="stock_out">Stock Out</option>
              <option value="reserve">Order Reservation</option>
              <option value="release">Reservation Release</option>
              <option value="sale">Order Fulfilment</option>
              <option value="return">Return Receipt</option>
              <option value="adjustment">Stock Adjustment</option>
              <option value="damaged">Damage Adjustment</option>
              <option value="expired">Expiry Disposal</option>
              <option value="transfer">Warehouse Transfer</option>
            </select>
            <select value={ledProdId} onChange={(e) => setLedProdId(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="">All Products</option>
              {products.map((p: { _id: string; name: string }) => <option key={p._id} value={p._id}>{p.name}</option>)}
            </select>
            <select value={ledWhId} onChange={(e) => setLedWhId(e.target.value)} className="h-9 px-2.5 border rounded-xl bg-white">
              <option value="">All Warehouses</option>
              {warehouses.map((w: { _id: string; name: string }) => <option key={w._id} value={w._id}>{w.name}</option>)}
            </select>
            <input value={ledSku} onChange={(e) => setLedSku(e.target.value)} placeholder="SKU filter..." className="h-9 px-2.5 border rounded-xl" />
            <input value={ledRef} onChange={(e) => setLedRef(e.target.value)} placeholder="Source Ref / Order / TRF..." className="h-9 px-2.5 border rounded-xl" />
            <div className="flex gap-1">
              <input type="date" value={ledFrom} onChange={(e) => setLedFrom(e.target.value)} className="w-1/2 h-9 px-1.5 border rounded-xl" />
              <input type="date" value={ledTo} onChange={(e) => setLedTo(e.target.value)} className="w-1/2 h-9 px-1.5 border rounded-xl" />
            </div>
          </div>

          <div className="overflow-x-auto border rounded-2xl">
            <table className="w-full text-xs">
              <thead className="bg-slate-50 font-bold text-slate-600">
                <tr>
                  <th className="text-left p-3">Ledger Entry / Date</th>
                  <th className="text-left p-3">Product / Batch</th>
                  <th className="text-left p-3">Warehouse</th>
                  <th className="text-left p-3">Movement & Source Ref</th>
                  <th className="text-right p-3">In / Out</th>
                  <th className="text-right p-3">Prev → New</th>
                  <th className="text-left p-3">Actor & Remarks</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {ledLoading ? (
                  <tr><td colSpan={7} className="p-6 text-center text-slate-500">Loading ledger...</td></tr>
                ) : ledgerRows.length === 0 ? (
                  <tr><td colSpan={7} className="p-6 text-center text-slate-500">No ledger movements found.</td></tr>
                ) : (
                  ledgerRows.map((m: { _id: string; ledgerEntryId?: string; createdAt: string; productId?: { name?: string; sku?: string; unit?: string }; batchNo?: string; warehouseName?: string; movementType?: string; type: string; referenceType?: string; referenceId?: string; qtyIn?: number; qtyOut?: number; deltaQty: number; previousQty?: number; previousStock?: number; newQty?: number; updatedStock?: number; staffMemberName?: string; notes?: string }) => (
                    <tr key={m._id}>
                      <td className="p-3">
                        <div className="font-mono font-bold text-[11px]">{m.ledgerEntryId || m._id.slice(-8)}</div>
                        <div className="text-[10px] text-slate-500">{formatDateIST(m.createdAt)}</div>
                      </td>
                      <td className="p-3"><b>{m.productId?.name}</b> <span className="text-[10px] font-mono text-slate-500">{m.batchNo ? `• ${m.batchNo}` : ''}</span></td>
                      <td className="p-3">{m.warehouseName || 'Main'}</td>
                      <td className="p-3">
                        <Badge tone={m.deltaQty > 0 ? 'green' : m.type === 'reserve' ? 'amber' : 'blue'}>{m.movementType || m.type}</Badge>
                        <div className="text-[10px] font-mono text-slate-600 mt-0.5">{m.referenceType}: {m.referenceId || '—'}</div>
                      </td>
                      <td className="p-3 text-right font-black tabular-nums">
                        {m.deltaQty > 0 ? <span className="text-emerald-700">+{m.qtyIn ?? m.deltaQty}</span> : <span className="text-rose-700">-{m.qtyOut ?? Math.abs(m.deltaQty)}</span>}
                      </td>
                      <td className="p-3 text-right font-mono">{m.previousQty ?? m.previousStock ?? '—'} → <b>{m.newQty ?? m.updatedStock ?? '—'}</b></td>
                      <td className="p-3 text-[11px] text-slate-600"><b>{m.staffMemberName || 'System'}</b> · {m.notes}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {/* 15. INVENTORY SETTINGS */}
      {tab === 'inventory_settings' && (
        <Card className="p-5 space-y-4">
          <h2 className="text-base font-black text-slate-900 flex items-center gap-2">
            <Settings className="w-5 h-5 text-blue-600" />
            {isHindi ? 'इन्वेंटरी नीति और नियंत्रण सेटिंग्स' : 'Inventory Control & Policy Settings'}
          </h2>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                await api.put('/wholesaler/inventory/settings', {
                  defaultLowStockThreshold: Number(settingsForm.defaultLowStockThreshold || 20),
                  expiryAlertWindowsDays: settingsForm.expiryAlertWindowsDays.split(',').map((s) => Number(s.trim())).filter((n) => n > 0),
                  requireStockInVerification: settingsForm.requireStockInVerification,
                  requireAdjustmentApprovalThreshold: Number(settingsForm.requireAdjustmentApprovalThreshold || 500),
                  blockExpiredBatchSale: settingsForm.blockExpiredBatchSale,
                  requireTransferApproval: settingsForm.requireTransferApproval,
                  autoReactivateOnRestock: settingsForm.autoReactivateOnRestock,
                });
                await invalidateInventory();
                notify(isHindi ? 'इन्वेंटरी सेटिंग्स सहेजी गईं' : 'Inventory policy settings saved');
              } catch (err) {
                notify(getApiError(err));
              }
            }}
            className="grid sm:grid-cols-2 gap-4 text-xs"
          >
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'डिफ़ॉल्ट कम-स्टॉक सीमा' : 'Default Low-Stock Threshold'}</label>
              <input type="number" min={0} value={settingsForm.defaultLowStockThreshold} onChange={(e) => setSettingsForm({ ...settingsForm, defaultLowStockThreshold: e.target.value })} className="w-full h-10 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'समाप्ति अलर्ट दिन (कॉमा से)' : 'Expiry Alert Windows (Days)'}</label>
              <input value={settingsForm.expiryAlertWindowsDays} onChange={(e) => setSettingsForm({ ...settingsForm, expiryAlertWindowsDays: e.target.value })} className="w-full h-10 px-3 border rounded-xl" />
            </div>
            <div>
              <label className="font-bold text-slate-700 block mb-1">{isHindi ? 'समायोजन स्वीकृति सीमा (इकाइयाँ)' : 'Adjustment Approval Threshold (Units)'}</label>
              <input type="number" min={0} value={settingsForm.requireAdjustmentApprovalThreshold} onChange={(e) => setSettingsForm({ ...settingsForm, requireAdjustmentApprovalThreshold: e.target.value })} className="w-full h-10 px-3 border rounded-xl" />
            </div>
            <div className="space-y-2 pt-2">
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.requireStockInVerification} onChange={(e) => setSettingsForm({ ...settingsForm, requireStockInVerification: e.target.checked })} /> {isHindi ? 'स्टॉक आवक के लिए सत्यापन अनिवार्य करें' : 'Require verification before confirming Stock-In'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.blockExpiredBatchSale} onChange={(e) => setSettingsForm({ ...settingsForm, blockExpiredBatchSale: e.target.checked })} /> {isHindi ? 'समाप्त बैच की बिक्री रोकें' : 'Block expired batches from sales/dispatches'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.requireTransferApproval} onChange={(e) => setSettingsForm({ ...settingsForm, requireTransferApproval: e.target.checked })} /> {isHindi ? 'स्थानांतरण से पहले अनुमोदन आवश्यक' : 'Require approval before warehouse transfer dispatch'}</label>
              <label className="flex items-center gap-2 font-semibold"><input type="checkbox" checked={settingsForm.autoReactivateOnRestock} onChange={(e) => setSettingsForm({ ...settingsForm, autoReactivateOnRestock: e.target.checked })} /> {isHindi ? 'स्टॉक भरने पर Out-of-Stock उत्पाद पुनः सक्रिय करें' : 'Auto-reactivate approved Out-of-Stock SKUs on restock'}</label>
            </div>
            <div className="sm:col-span-2">
              <Button type="submit">{isHindi ? 'सेटिंग्स सहेजें' : 'Save Inventory Settings'}</Button>
            </div>
          </form>
        </Card>
      )}
    </div>
  );
}
