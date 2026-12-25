import fs from 'fs/promises';
import path from 'path';
import { Types } from 'mongoose';
import { BusinessProfile, Wholesaler, WholesalerWarehouse } from '../models/Business.js';
import { Category, Inventory, Product, StockMovement } from '../models/Catalog.js';
import { CommissionReversal, CommissionTransaction } from '../models/CommissionManagement.js';
import {
  FinancialLedgerEntry,
  Payment,
  Refund,
  Settlement,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import {
  CustomReportTemplate,
  ReportAuditLog,
  ReportExportJob,
  ScheduledReport,
  WholesalerReportSettings,
} from '../models/ReportManagement.js';
import { User } from '../models/User.js';
import { WholesalePayout } from '../models/WholesaleFinance.js';
import {
  InventoryBatch,
  StockAdjustmentRecord,
  StockInRecord,
  StockOutRecord,
  StockTransfer,
} from '../models/WholesaleInventory.js';
import { WholesaleDispatch } from '../models/WholesaleLogistics.js';
import { RetailerRelationship, WholesaleInvoice } from '../models/WholesalerErp.js';
import { generateRef } from '../utils/crypto.js';
import { AppError } from '../utils/errors.js';
import { buildCsvBuffer, buildPdfBuffer, buildXlsxBuffer } from '../utils/reportExporters.js';
import { internalEventBus, publishDomainEvent } from './events.js';
import { notificationService } from './notifications.js';
import {
  buildFinanceDateWindow,
  computeWholesalerFinanceSnapshot,
  getOrCreateWholesalerFinanceSettings,
  inDateWindow,
} from './wholesaleFinanceService.js';

export type WholesaleReportType =
  | 'sales'
  | 'retailer_sales'
  | 'product_sales'
  | 'purchase_orders'
  | 'inventory'
  | 'credit'
  | 'outstanding'
  | 'collections'
  | 'commission'
  | 'settlements'
  | 'gst';

export interface WholesaleReportFilters {
  range: string;
  from?: Date;
  to?: Date;
  dateLabel: string;
  retailerId?: string;
  retailerScope?: string;
  retailerSearch?: string;
  pincode?: string;
  city?: string;
  state?: string;
  warehouseId?: string;
  categoryId?: string;
  subcategoryId?: string;
  brand?: string;
  productId?: string;
  sku?: string;
  productStatus?: string;
  paymentStatus?: string;
  paymentMethod?: string;
  orderStatus?: string;
  invoiceStatus?: string;
  settlementStatus?: string;
  commissionStatus?: string;
  creditStatus?: string;
  promotionType?: string;
  subReport?: string;
  search?: string;
  sortBy?: string;
  sortDir: 'asc' | 'desc';
  page: number;
  limit: number;
  maskPii?: boolean;
  fresh?: boolean;
}

export interface WholesaleReportColumn {
  key: string;
  label: string;
  labelHi: string;
  type?: 'text' | 'currency_paise' | 'number' | 'date' | 'status';
}

export interface WholesaleReportResult {
  reportType: WholesaleReportType;
  title: string;
  titleHi: string;
  disclaimer?: string;
  generatedAt: string;
  appliedFiltersSummary: string;
  columns: WholesaleReportColumn[];
  summary: Record<string, unknown>;
  analytics?: Record<string, unknown>;
  rows: Array<Record<string, unknown>>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

const WHOLESALER_REPORTS_DIR = path.resolve(process.cwd(), 'private_reports', 'wholesaler');
const CANCELLED_STATUSES = new Set(['cancelled', 'rejected']);
const PENDING_ORDER_STATUSES = new Set([
  'pending',
  'pending_acceptance',
  'awaiting_retailer_confirmation',
  'accepted',
  'confirmed',
  'processing',
  'packed',
  'ready_for_pickup',
  'ready_for_dispatch',
  'dispatched',
  'out_for_delivery',
]);
const COMPLETED_ORDER_STATUSES = new Set(['delivered', 'partially_delivered']);
const VERIFIED_PAYMENT_STATUSES = new Set(['paid', 'verified', 'completed', 'succeeded']);

// Short real-time summary cache per wholesaler, immediately cleared on domain mutations
const wsReportCache = new Map<string, { expiresAt: number; payload: unknown }>();
const CACHE_CLEAR_EVENTS = [
  'ORDER_CREATED',
  'ORDER_ACCEPTED',
  'ORDER_REJECTED',
  'ORDER_DISPATCHED',
  'ORDER_DELIVERED',
  'ORDER_CANCELLED',
  'PAYMENT_VERIFIED',
  'PAYMENT_FAILED',
  'REFUND_COMPLETED',
  'SETTLEMENT_COMPLETED',
  'COMMISSION_RECOGNIZED',
  'COMMISSION_REVERSED',
  'CREDIT_GRANTED',
  'CREDIT_REPAID',
  'STOCK_UPDATED',
  'PAYOUT_UPDATED',
  'b2b_order.created',
  'b2b_order.accepted',
  'b2b_order.rejected',
  'b2b_order.dispatched',
  'b2b_order.delivered',
  'b2b_order.partially_delivered',
  'b2b_order.payment_updated',
  'invoice.issued',
  'invoice.payment_updated',
  'invoice.cancelled',
  'credit_note.approved',
  'debit_note.created',
  'credit.sale.created',
  'credit.repayment.verified',
  'credit.adjustment.approved',
  'inventory_stock_added',
  'inventory_stock_adjusted',
  'inventory_stock_out',
  'finance.settlement.completed',
  'finance.payout.completed',
  'reports.export.completed',
];
for (const ev of CACHE_CLEAR_EVENTS) {
  internalEventBus.on(ev, () => wsReportCache.clear());
}

export function clearWholesalerReportCache() {
  wsReportCache.clear();
}

export async function getOrCreateWholesalerReportSettings(wholesalerId: Types.ObjectId | string) {
  const wId = new Types.ObjectId(String(wholesalerId));
  const existing = await WholesalerReportSettings.findOne({ wholesalerId: wId }).lean();
  if (existing) return existing;
  try {
    const up = await WholesalerReportSettings.findOneAndUpdate(
      { wholesalerId: wId },
      { $setOnInsert: { wholesalerId: wId } },
      { upsert: true, new: true }
    ).lean();
    if (up) return up;
  } catch {
    const retry = await WholesalerReportSettings.findOne({ wholesalerId: wId }).lean();
    if (retry) return retry;
  }
  return (await WholesalerReportSettings.create({ wholesalerId: wId })).toObject();
}

function resolveDateRangeWindow(q: Record<string, unknown>): {
  range: string;
  start?: Date;
  end?: Date;
  label: string;
} {
  const rawRange = String(q.range || 'all').toLowerCase().trim();
  const istOffsetMs = 330 * 60 * 1000;
  const nowIst = new Date(Date.now() + istOffsetMs);
  const startOfIstDayUtc = (d: Date) =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 0, 0, 0, 0) - istOffsetMs);
  const endOfIstDayUtc = (d: Date) =>
    new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 23, 59, 59, 999) - istOffsetMs);

  if (rawRange === 'previous_fy' || rawRange === 'prev_fy') {
    const m = nowIst.getUTCMonth();
    const curFyStart = m >= 3 ? nowIst.getUTCFullYear() : nowIst.getUTCFullYear() - 1;
    const prevFyStart = curFyStart - 1;
    const first = new Date(Date.UTC(prevFyStart, 3, 1));
    const last = new Date(Date.UTC(prevFyStart + 1, 2, 31));
    return {
      range: 'previous_fy',
      start: startOfIstDayUtc(first),
      end: endOfIstDayUtc(last),
      label: `FY ${prevFyStart}-${String(prevFyStart + 1).slice(-2)}`,
    };
  }
  if (rawRange === 'current_fy' || rawRange === 'fy') {
    const win = buildFinanceDateWindow({ range: 'fy' });
    return { range: 'current_fy', start: win.start, end: win.end, label: win.label };
  }
  if (q.from || q.to) {
    const win = buildFinanceDateWindow({
      range: 'custom',
      from: q.from ? String(q.from) : undefined,
      to: q.to ? String(q.to) : undefined,
    });
    return { range: 'custom', start: win.start, end: win.end, label: win.label };
  }
  const win = buildFinanceDateWindow({ range: rawRange });
  return { range: rawRange, start: win.start, end: win.end, label: win.label };
}

export function parseWholesaleReportFilters(
  query: Record<string, unknown>,
  options?: { maskPii?: boolean; defaultLimit?: number }
): WholesaleReportFilters {
  const win = resolveDateRangeWindow(query);
  const page = Math.max(1, Number(query.page) || 1);
  const limit = Math.min(200, Math.max(1, Number(query.limit) || options?.defaultLimit || 25));
  const clean = (v: unknown) => {
    const s = String(v ?? '').trim();
    return s && s !== 'all' ? s : undefined;
  };
  return {
    range: win.range,
    from: win.start,
    to: win.end,
    dateLabel: win.label,
    retailerId: clean(query.retailerId),
    retailerScope: clean(query.retailerScope),
    retailerSearch: clean(query.retailerSearch),
    pincode: clean(query.pincode)?.replace(/\D/g, ''),
    city: clean(query.city),
    state: clean(query.state),
    warehouseId: clean(query.warehouseId),
    categoryId: clean(query.categoryId),
    subcategoryId: clean(query.subcategoryId),
    brand: clean(query.brand),
    productId: clean(query.productId),
    sku: clean(query.sku),
    productStatus: clean(query.productStatus),
    paymentStatus: clean(query.paymentStatus),
    paymentMethod: clean(query.paymentMethod),
    orderStatus: clean(query.orderStatus),
    invoiceStatus: clean(query.invoiceStatus),
    settlementStatus: clean(query.settlementStatus),
    commissionStatus: clean(query.commissionStatus),
    creditStatus: clean(query.creditStatus),
    promotionType: clean(query.promotionType),
    subReport: clean(query.subReport),
    search: clean(query.search),
    sortBy: clean(query.sortBy),
    sortDir: String(query.sortDir || 'desc').toLowerCase() === 'asc' ? 'asc' : 'desc',
    page,
    limit,
    maskPii: Boolean(options?.maskPii),
    fresh: String(query.fresh || '') === '1',
  };
}

function summarizeFilters(f: WholesaleReportFilters): string {
  const parts: string[] = [`Period=${f.dateLabel}`];
  if (f.retailerId) parts.push(`Retailer=${f.retailerId}`);
  if (f.retailerScope) parts.push(`RetailerScope=${f.retailerScope}`);
  if (f.pincode) parts.push(`PIN=${f.pincode}`);
  if (f.city) parts.push(`City=${f.city}`);
  if (f.state) parts.push(`State=${f.state}`);
  if (f.warehouseId) parts.push(`Warehouse=${f.warehouseId}`);
  if (f.categoryId) parts.push(`Category=${f.categoryId}`);
  if (f.brand) parts.push(`Brand=${f.brand}`);
  if (f.productId) parts.push(`Product=${f.productId}`);
  if (f.orderStatus) parts.push(`OrderStatus=${f.orderStatus}`);
  if (f.paymentStatus) parts.push(`PaymentStatus=${f.paymentStatus}`);
  if (f.invoiceStatus) parts.push(`InvoiceStatus=${f.invoiceStatus}`);
  if (f.settlementStatus) parts.push(`SettlementStatus=${f.settlementStatus}`);
  if (f.commissionStatus) parts.push(`CommissionStatus=${f.commissionStatus}`);
  if (f.creditStatus) parts.push(`CreditStatus=${f.creditStatus}`);
  if (f.promotionType) parts.push(`Promo=${f.promotionType}`);
  if (f.subReport) parts.push(`View=${f.subReport}`);
  if (f.search) parts.push(`Search="${f.search}"`);
  return parts.join(' | ');
}

function maskMobile(m: string | undefined, maskPii?: boolean): string {
  const s = String(m || '');
  if (!maskPii || s.length < 4) return s;
  return `${'*'.repeat(Math.max(4, s.length - 4))}${s.slice(-4)}`;
}

function maskGstin(g: string | undefined, maskPii?: boolean): string {
  const s = String(g || '');
  if (!maskPii || s.length < 6) return s;
  return `${s.slice(0, 2)}${'*'.repeat(s.length - 6)}${s.slice(-4)}`;
}

function istDayKey(d: Date | string | undefined): string {
  if (!d) return '';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  return new Date(dt.getTime() + 330 * 60_000).toISOString().slice(0, 10);
}

function istMonthKey(d: Date | string | undefined): string {
  const k = istDayKey(d);
  return k ? k.slice(0, 7) : '';
}

function sortAndPaginate<T extends Record<string, unknown>>(
  rows: T[],
  f: WholesaleReportFilters,
  defaultSortKey: string
) {
  const key = f.sortBy || defaultSortKey;
  const dir = f.sortDir === 'asc' ? 1 : -1;
  const sorted = [...rows].sort((a, b) => {
    const va = a[key];
    const vb = b[key];
    if (va === vb) return 0;
    if (va === undefined || va === null) return 1;
    if (vb === undefined || vb === null) return -1;
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dir;
    return String(va).localeCompare(String(vb)) * dir;
  });
  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / f.limit));
  const start = (f.page - 1) * f.limit;
  return {
    rows: sorted.slice(start, start + f.limit),
    allRows: sorted,
    pagination: { page: f.page, limit: f.limit, total, totalPages },
  };
}

interface RetailerMeta {
  buyerId: string;
  businessName: string;
  ownerName: string;
  mobile: string;
  city: string;
  state: string;
  pincode: string;
  gstin: string;
  status: string;
}

async function loadWholesalerScopeContext(wholesalerId: Types.ObjectId) {
  const [wholesaler, relationships, products, categories, warehouses, buyers, invoices] = await Promise.all([
    Wholesaler.findById(wholesalerId).lean(),
    RetailerRelationship.find({ wholesalerId }).lean(),
    Product.find({ sellerType: 'wholesaler', sellerId: wholesalerId })
      .select('_id name sku brand categoryId subcategoryId wholesalePricePaise sellingPricePaise mrpPaise hsnCode gstBps status isActive moderationStatus')
      .lean(),
    Category.find().select('_id name parentCategoryId').lean(),
    WholesalerWarehouse.find({ wholesalerId }).select('_id code name city state pincode').lean(),
    BusinessProfile.find().select('userId businessName ownerName mobile city state pincode gstin').lean(),
    WholesaleInvoice.find({ wholesalerId }).sort({ createdAt: -1 }).lean(),
  ]);

  const catMap = new Map(categories.map((c) => [String(c._id), c.name]));
  const prodMap = new Map(products.map((p) => [String(p._id), p]));
  const whMap = new Map(warehouses.map((w) => [String(w._id), w]));
  const bpMap = new Map(buyers.map((b) => [String(b.userId), b]));
  const relMap = new Map(relationships.map((r) => [String(r.buyerId), r]));

  const invoiceByOrder = new Map<string, (typeof invoices)[number]>();
  for (const inv of invoices) {
    if (inv.documentType === 'tax_invoice' && inv.orderId && inv.paymentStatus !== 'cancelled') {
      const k = String(inv.orderId);
      if (!invoiceByOrder.has(k)) invoiceByOrder.set(k, inv);
    }
  }

  const resolveRetailerMeta = async (buyerIdVal: unknown, f?: WholesaleReportFilters): Promise<RetailerMeta> => {
    const bId = String(buyerIdVal || '');
    const rel = relMap.get(bId);
    const bp = bpMap.get(bId);
    let uName = '';
    let uMobile = '';
    if (!rel && !bp && Types.ObjectId.isValid(bId)) {
      const u = await User.findById(bId).select('fullName mobile').lean();
      uName = u?.fullName || '';
      uMobile = u?.mobile || '';
    }
    return {
      buyerId: bId,
      businessName: rel?.businessName || bp?.businessName || uName || `Buyer ${bId.slice(-6)}`,
      ownerName: rel?.ownerName || bp?.ownerName || uName || '',
      mobile: maskMobile(rel?.mobile || bp?.mobile || uMobile, f?.maskPii),
      city: rel?.city || bp?.city || '',
      state: rel?.state || bp?.state || '',
      pincode: rel?.pincode || bp?.pincode || '',
      gstin: maskGstin(rel?.gstin || bp?.gstin || '', f?.maskPii),
      status: rel?.status || 'approved',
    };
  };

  return {
    wholesaler,
    relationships,
    products,
    categories,
    warehouses,
    invoices,
    catMap,
    prodMap,
    whMap,
    bpMap,
    relMap,
    invoiceByOrder,
    resolveRetailerMeta,
  };
}

function orderMatchesCommonFilters(
  ord: Record<string, unknown>,
  meta: RetailerMeta,
  f: WholesaleReportFilters,
  prodMap: Map<string, { categoryId?: Types.ObjectId; subcategoryId?: Types.ObjectId; brand?: string; sku?: string; status?: string }>,
  inv?: { invoiceNumber?: string; paymentStatus?: string }
): boolean {
  if (!inDateWindow(ord.createdAt as Date, { start: f.from, end: f.to })) return false;
  if (f.retailerId && String(ord.buyerId) !== f.retailerId) return false;
  if (f.retailerScope && f.retailerScope !== 'selected') {
    if (meta.status !== f.retailerScope) return false;
  }
  if (f.retailerSearch) {
    const q = f.retailerSearch.toLowerCase();
    if (!`${meta.businessName} ${meta.ownerName} ${meta.mobile}`.toLowerCase().includes(q)) return false;
  }
  const addr = (ord.deliveryAddress || {}) as { pincode?: string; city?: string; state?: string };
  if (f.pincode && String(addr.pincode || meta.pincode || '') !== f.pincode) return false;
  if (f.city && !String(addr.city || meta.city || '').toLowerCase().includes(f.city.toLowerCase())) return false;
  if (f.state && !String(addr.state || meta.state || '').toLowerCase().includes(f.state.toLowerCase())) return false;

  if (f.orderStatus && String(ord.status) !== f.orderStatus) return false;
  if (f.paymentMethod && String(ord.paymentMode) !== f.paymentMethod) return false;
  if (f.paymentStatus) {
    const ps = String(ord.paymentStatus || '');
    const invPs = String(inv?.paymentStatus || '');
    if (f.paymentStatus === 'paid' && ps !== 'paid' && invPs !== 'paid') return false;
    if (f.paymentStatus === 'unpaid' && ps === 'paid') return false;
    if (f.paymentStatus === 'partially_paid' && invPs !== 'partially_paid') return false;
    if (f.paymentStatus === 'overdue' && invPs !== 'overdue') return false;
    if (f.paymentStatus === 'pending_verification' && ps !== 'pending' && ps !== 'authorized') return false;
    if (f.paymentStatus === 'refunded' && ps !== 'refunded' && ps !== 'refund_pending') return false;
  }
  if (f.invoiceStatus && inv && inv.paymentStatus !== f.invoiceStatus) return false;
  if (f.invoiceStatus && !inv) return false;

  const items = (ord.items || []) as Array<{
    productId?: unknown;
    sku?: string;
    brand?: string;
    warehouseId?: unknown;
  }>;
  if (f.warehouseId) {
    const hasWh = items.some((it) => String(it.warehouseId || '') === f.warehouseId);
    if (!hasWh) return false;
  }
  if (f.productId) {
    if (!items.some((it) => String(it.productId) === f.productId)) return false;
  }
  if (f.sku) {
    if (!items.some((it) => String(it.sku || '').toLowerCase().includes(f.sku!.toLowerCase()))) return false;
  }
  if (f.categoryId) {
    const okCat = items.some((it) => String(prodMap.get(String(it.productId))?.categoryId || '') === f.categoryId);
    if (!okCat) return false;
  }
  if (f.subcategoryId) {
    const okSub = items.some((it) => String(prodMap.get(String(it.productId))?.subcategoryId || '') === f.subcategoryId);
    if (!okSub) return false;
  }
  if (f.brand) {
    const okBrand = items.some((it) => {
      const b = it.brand || prodMap.get(String(it.productId))?.brand || '';
      return b.toLowerCase().includes(f.brand!.toLowerCase());
    });
    if (!okBrand) return false;
  }
  if (f.productStatus) {
    const okPStat = items.some((it) => prodMap.get(String(it.productId))?.status === f.productStatus);
    if (!okPStat) return false;
  }
  if (f.promotionType) {
    const promos = (ord.b2bPromotions as { appliedPromotions?: Array<{ kind?: string }>; couponCode?: string } | undefined)?.appliedPromotions || [];
    const hasCpn = Boolean(ord.couponCode || (ord.b2bPromotions as { couponCode?: string } | undefined)?.couponCode);
    if (f.promotionType === 'coupon' && !hasCpn) return false;
    if (f.promotionType !== 'coupon' && f.promotionType !== 'any' && !promos.some((p) => p.kind === f.promotionType)) {
      return false;
    }
    if (f.promotionType === 'any' && promos.length === 0 && !hasCpn) return false;
  }
  if (f.search) {
    const q = f.search.toLowerCase();
    const hay = `${ord.orderNumber || ''} ${inv?.invoiceNumber || ''} ${meta.businessName} ${meta.pincode} ${items.map((i) => i.sku).join(' ')}`.toLowerCase();
    if (!hay.includes(q)) return false;
  }
  return true;
}

export async function getWholesaleReportsFilterOptions(wholesalerId: Types.ObjectId) {
  const ctx = await loadWholesalerScopeContext(wholesalerId);
  const retailers = await Promise.all(
    ctx.relationships.map(async (r) => ({
      id: String(r.buyerId),
      businessName: r.businessName,
      ownerName: r.ownerName,
      city: r.city || '',
      state: r.state || '',
      pincode: r.pincode || '',
      status: r.status,
    }))
  );
  const brandSet = new Set<string>();
  const pincodeSet = new Set<string>();
  const citySet = new Set<string>();
  const stateSet = new Set<string>();
  for (const p of ctx.products) {
    if (p.brand) brandSet.add(p.brand);
  }
  for (const r of ctx.relationships) {
    if (r.pincode) pincodeSet.add(r.pincode);
    if (r.city) citySet.add(r.city);
    if (r.state) stateSet.add(r.state);
  }
  for (const w of ctx.warehouses) {
    if (w.pincode) pincodeSet.add(w.pincode);
    if (w.city) citySet.add(w.city);
    if (w.state) stateSet.add(w.state);
  }
  const catIds = new Set(ctx.products.map((p) => String(p.categoryId)).filter(Boolean));
  const usedCats = ctx.categories.filter((c) => catIds.has(String(c._id)));

  return {
    retailers,
    warehouses: ctx.warehouses.map((w) => ({ id: String(w._id), code: w.code, name: w.name, city: w.city, pincode: w.pincode })),
    categories: usedCats.map((c) => ({ id: String(c._id), name: c.name })),
    subcategories: ctx.categories.filter((c) => c.parentCategoryId).map((c) => ({ id: String(c._id), name: c.name })),
    brands: Array.from(brandSet).sort(),
    products: ctx.products.map((p) => ({ id: String(p._id), name: p.name, sku: p.sku, status: p.status })),
    pincodes: Array.from(pincodeSet).sort(),
    cities: Array.from(citySet).sort(),
    states: Array.from(stateSet).sort(),
  };
}

// ============================================================================
// 1. LIVE REPORTS DASHBOARD (21 KPIs + 12 Interactive Charts)
// ============================================================================
export async function getWholesaleReportsDashboard(
  wholesalerId: Types.ObjectId,
  f: WholesaleReportFilters
) {
  const settings = await getOrCreateWholesalerReportSettings(wholesalerId);
  const cacheKey = `dash:${wholesalerId}:${JSON.stringify(f)}`;
  if (!f.fresh && settings.enableDashboardCache) {
    const hit = wsReportCache.get(cacheKey);
    if (hit && hit.expiresAt > Date.now()) return hit.payload;
  }

  const ctx = await loadWholesalerScopeContext(wholesalerId);
  const [
    orders,
    inventories,
    movements,
    creditAccounts,
    creditTxns,
    payments,
    refunds,
    commTxns,
    commRevs,
    settlements,
    payouts,
    finSnap,
  ] = await Promise.all([
    Order.find({ orderType: 'b2b', sellerType: 'wholesaler', sellerId: wholesalerId }).sort({ createdAt: -1 }).lean(),
    Inventory.find({ sellerType: 'wholesaler', sellerId: wholesalerId }).lean(),
    StockMovement.find({ sellerId: wholesalerId }).sort({ createdAt: -1 }).limit(1000).lean(),
    SupplierCreditAccount.find({ wholesalerId }).lean(),
    SupplierCreditTransaction.find({ wholesalerId }).lean(),
    Payment.find({}).lean(),
    Refund.find({ sellerId: wholesalerId }).lean(),
    CommissionTransaction.find({ sellerId: wholesalerId }).lean(),
    CommissionReversal.find({ sellerId: wholesalerId }).lean(),
    Settlement.find({ sellerId: wholesalerId }).lean(),
    WholesalePayout.find({ wholesalerId }).lean(),
    computeWholesalerFinanceSnapshot(wholesalerId, {
      range: f.range,
      from: f.from ? f.from.toISOString() : undefined,
      to: f.to ? f.to.toISOString() : undefined,
    }),
  ]);

  const metaCache = new Map<string, RetailerMeta>();
  const getMeta = async (buyerId: unknown) => {
    const k = String(buyerId || '');
    if (!metaCache.has(k)) metaCache.set(k, await ctx.resolveRetailerMeta(k, f));
    return metaCache.get(k)!;
  };

  const filteredOrders: typeof orders = [];
  for (const o of orders) {
    const meta = await getMeta(o.buyerId);
    const inv = ctx.invoiceByOrder.get(String(o._id));
    if (orderMatchesCommonFilters(o as unknown as Record<string, unknown>, meta, f, ctx.prodMap, inv)) {
      filteredOrders.push(o);
    }
  }

  const orderIdsSet = new Set(filteredOrders.map((o) => String(o._id)));
  const validOrders = filteredOrders.filter((o) => !CANCELLED_STATUSES.has(o.status));
  const completedOrders = validOrders.filter((o) => COMPLETED_ORDER_STATUSES.has(o.status));
  const pendingOrders = validOrders.filter((o) => PENDING_ORDER_STATUSES.has(o.status));
  const cancelledOrders = filteredOrders.filter((o) => CANCELLED_STATUSES.has(o.status));

  const todayKey = istDayKey(new Date());
  const monthKey = todayKey.slice(0, 7);

  let totalSalesPaise = 0;
  let todaySalesPaise = 0;
  let monthlySalesPaise = 0;
  for (const o of validOrders) {
    const netOrd = Math.max(0, o.totalPaise || 0);
    totalSalesPaise += netOrd;
    if (istDayKey(o.createdAt) === todayKey) todaySalesPaise += netOrd;
    if (istMonthKey(o.createdAt) === monthKey) monthlySalesPaise += netOrd;
  }

  // Inventory metrics without duplicate warehouse/batch valuation
  let totalInventoryValuePaise = 0;
  let lowStockProducts = 0;
  let outOfStockProducts = 0;
  for (const inv of inventories) {
    const p = ctx.prodMap.get(String(inv.productId));
    if (!p) continue;
    if (f.categoryId && String(p.categoryId) !== f.categoryId) continue;
    if (f.brand && !(p.brand || '').toLowerCase().includes(f.brand.toLowerCase())) continue;
    const stockUnits = f.warehouseId
      ? (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === f.warehouseId)?.qty || 0
      : (inv.availableStock || 0) + (inv.reservedStock || 0);
    const unitPrice = p.wholesalePricePaise ?? p.sellingPricePaise ?? 0;
    totalInventoryValuePaise += stockUnits * unitPrice;
    const avail = f.warehouseId ? stockUnits : inv.availableStock || 0;
    if (avail <= 0) outOfStockProducts += 1;
    else if (avail <= (inv.lowStockThreshold || 10)) lowStockProducts += 1;
  }

  // Credit metrics from authoritative credit accounts & ledger
  const filteredAccounts = creditAccounts.filter((a) => {
    if (f.retailerId && String(a.buyerId) !== f.retailerId) return false;
    if (f.creditStatus && a.status !== f.creditStatus) return false;
    return true;
  });
  const totalCreditIssuedPaise = creditTxns
    .filter((t) => t.type === 'credit_sale' && t.transactionStatus !== 'reversed' && inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }) && (!f.retailerId || String(t.buyerId) === f.retailerId))
    .reduce((s, t) => s + t.amountPaise, 0);
  const creditOutstandingPaise = filteredAccounts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);
  const overdueCreditAccounts = filteredAccounts.filter((a) => a.nextDueDate && new Date(a.nextDueDate) < new Date() && (a.outstandingPaise || 0) > 0);
  const overdueCreditPaise = overdueCreditAccounts.reduce((s, a) => s + (a.outstandingPaise || 0), 0);

  // Invoice outstanding strictly separating credit-backed invoice amounts to prevent double counting
  const activeTaxInvoices = ctx.invoices.filter(
    (inv) =>
      inv.documentType === 'tax_invoice' &&
      inv.paymentStatus !== 'cancelled' &&
      inDateWindow((inv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }) &&
      (!f.retailerId || String(inv.buyerId) === f.retailerId)
  );
  const directInvoiceOutstandingPaise = activeTaxInvoices.reduce((s, inv) => {
    const netInvoiceDue = Math.max(0, (inv.outstandingPaise ?? (inv.totalPaise - (inv.amountPaidPaise || 0))) - (inv.creditAppliedPaise || 0));
    return s + netInvoiceDue;
  }, 0);
  const overdueInvoicesPaise = activeTaxInvoices
    .filter((inv) => inv.dueDate && new Date(inv.dueDate) < new Date() && (inv.outstandingPaise || 0) > 0)
    .reduce((s, inv) => s + Math.max(0, (inv.outstandingPaise || 0) - (inv.creditAppliedPaise || 0)), 0);

  const totalOutstandingPaise = creditOutstandingPaise + directInvoiceOutstandingPaise;
  const overdueAmountPaise = overdueCreditPaise + overdueInvoicesPaise;

  // Collections: strictly verified payments + verified credit repayments net of completed refunds
  const orderPayments = payments.filter((p) => {
    const oId = p.orderId ? String(p.orderId) : '';
    const linked = oId ? orderIdsSet.has(oId) : false;
    return linked && inDateWindow((p as { createdAt?: Date }).createdAt, { start: f.from, end: f.to });
  });
  const verifiedOrderCollectionsPaise = orderPayments
    .filter((p) => VERIFIED_PAYMENT_STATUSES.has(String(p.status).toLowerCase()))
    .reduce((s, p) => s + (p.amountPaise || 0), 0);
  const verifiedCreditRepaymentsPaise = creditTxns
    .filter(
      (t) =>
        ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) &&
        (!t.transactionStatus || ['posted', 'verified'].includes(t.transactionStatus)) &&
        inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }) &&
        (!f.retailerId || String(t.buyerId) === f.retailerId)
    )
    .reduce((s, t) => s + t.amountPaise, 0);
  const processedRefundsPaise = refunds
    .filter((r) => ['completed', 'processed'].includes(r.status) && inDateWindow((r as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }))
    .reduce((s, r) => s + (r.amountPaise || 0), 0);
  const totalCollectionsPaise = Math.max(0, verifiedOrderCollectionsPaise + verifiedCreditRepaymentsPaise - processedRefundsPaise);

  // Commission & Settlement aligned with Module 12
  const platformCommissionPaise = finSnap.kpis.platformCommissionPaise;
  const pendingSettlementPaise = finSnap.kpis.pendingSettlementPaise;
  const completedSettlementPaise = settlements
    .filter((s) => ['settled', 'reconciled'].includes(s.status) && inDateWindow((s as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }))
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);

  // GST Summary strictly from saved invoice tax snapshots + approved notes
  const validCreditNotes = ctx.invoices.filter(
    (inv) =>
      inv.documentType === 'credit_note' &&
      inv.paymentStatus !== 'cancelled' &&
      inv.approvalStatus !== 'rejected' &&
      inDateWindow((inv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })
  );
  const validDebitNotes = ctx.invoices.filter(
    (inv) =>
      inv.documentType === 'debit_note' &&
      inv.paymentStatus !== 'cancelled' &&
      inv.approvalStatus !== 'rejected' &&
      inDateWindow((inv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })
  );
  const gstTaxable = activeTaxInvoices.reduce((s, i) => s + (i.subtotalPaise || 0) - (i.discountPaise || 0), 0);
  const cgstPaise = activeTaxInvoices.reduce((s, i) => s + (i.cgstPaise || 0), 0);
  const sgstPaise = activeTaxInvoices.reduce((s, i) => s + (i.sgstPaise || 0), 0);
  const igstPaise = activeTaxInvoices.reduce((s, i) => s + (i.igstPaise || 0), 0);
  const cessPaise = activeTaxInvoices.reduce((s, i) => s + (i.cessPaise || 0), 0);
  const invoiceGstTotal = cgstPaise + sgstPaise + igstPaise + cessPaise;
  const creditNoteGstPaise = validCreditNotes.reduce((s, i) => s + (i.taxPaise || 0), 0);
  const debitNoteGstPaise = validDebitNotes.reduce((s, i) => s + (i.taxPaise || 0), 0);
  const netGstPaise = invoiceGstTotal - creditNoteGstPaise + debitNoteGstPaise;

  // ==================== ALL 12 INTERACTIVE DASHBOARD CHARTS ====================
  const dailyMap = new Map<string, { date: string; salesPaise: number; ordersCount: number; collectionsPaise: number }>();
  const monthlyMap = new Map<string, { month: string; salesPaise: number; ordersCount: number }>();
  const poTrendMap = new Map<string, { date: string; totalOrders: number; completedOrders: number; cancelledOrders: number; valuePaise: number }>();
  const retRevMap = new Map<string, { retailerId: string; name: string; revenuePaise: number; ordersCount: number }>();
  const prodSalesMap = new Map<string, { productId: string; name: string; sku: string; revenuePaise: number; qtySold: number }>();
  const catSalesMap = new Map<string, { categoryId: string; category: string; revenuePaise: number; qtySold: number }>();

  for (const o of filteredOrders) {
    const dk = istDayKey(o.createdAt);
    const mk = istMonthKey(o.createdAt);
    const poRow = poTrendMap.get(dk) || { date: dk, totalOrders: 0, completedOrders: 0, cancelledOrders: 0, valuePaise: 0 };
    poRow.totalOrders += 1;
    if (COMPLETED_ORDER_STATUSES.has(o.status)) poRow.completedOrders += 1;
    if (CANCELLED_STATUSES.has(o.status)) poRow.cancelledOrders += 1;
    if (!CANCELLED_STATUSES.has(o.status)) poRow.valuePaise += o.totalPaise || 0;
    poTrendMap.set(dk, poRow);

    if (CANCELLED_STATUSES.has(o.status)) continue;

    const dRow = dailyMap.get(dk) || { date: dk, salesPaise: 0, ordersCount: 0, collectionsPaise: 0 };
    dRow.salesPaise += o.totalPaise || 0;
    dRow.ordersCount += 1;
    if (o.paymentStatus === 'paid') dRow.collectionsPaise += o.totalPaise || 0;
    dailyMap.set(dk, dRow);

    const mRow = monthlyMap.get(mk) || { month: mk, salesPaise: 0, ordersCount: 0 };
    mRow.salesPaise += o.totalPaise || 0;
    mRow.ordersCount += 1;
    monthlyMap.set(mk, mRow);

    const meta = await getMeta(o.buyerId);
    const rr = retRevMap.get(meta.buyerId) || { retailerId: meta.buyerId, name: meta.businessName, revenuePaise: 0, ordersCount: 0 };
    rr.revenuePaise += o.totalPaise || 0;
    rr.ordersCount += 1;
    retRevMap.set(meta.buyerId, rr);

    for (const it of o.items || []) {
      const pid = String(it.productId || '');
      const ps = prodSalesMap.get(pid) || { productId: pid, name: it.name, sku: it.sku, revenuePaise: 0, qtySold: 0 };
      const qty = it.deliveredQty && COMPLETED_ORDER_STATUSES.has(o.status) ? it.deliveredQty : it.quantity || 0;
      ps.qtySold += qty;
      ps.revenuePaise += it.lineTotalPaise || 0;
      prodSalesMap.set(pid, ps);

      const pDoc = ctx.prodMap.get(pid);
      const cid = String(pDoc?.categoryId || 'uncategorized');
      const cname = ctx.catMap.get(cid) || it.categoryName || 'General Grocery';
      const cs = catSalesMap.get(cid) || { categoryId: cid, category: cname, revenuePaise: 0, qtySold: 0 };
      cs.qtySold += qty;
      cs.revenuePaise += it.lineTotalPaise || 0;
      catSalesMap.set(cid, cs);
    }
  }

  // 7. Inventory Movement Trend
  const invMovMap = new Map<string, { date: string; stockInQty: number; stockOutQty: number; adjustmentsQty: number }>();
  for (const mv of movements) {
    if (!inDateWindow((mv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    if (f.warehouseId && String(mv.warehouseId || '') !== f.warehouseId) continue;
    const dk = istDayKey((mv as { createdAt?: Date }).createdAt);
    const row = invMovMap.get(dk) || { date: dk, stockInQty: 0, stockOutQty: 0, adjustmentsQty: 0 };
    if (mv.type === 'stock_in' || mv.type === 'return') row.stockInQty += Math.abs(mv.deltaQty || 0);
    else if (mv.type === 'stock_out' || mv.type === 'sale') row.stockOutQty += Math.abs(mv.deltaQty || 0);
    else row.adjustmentsQty += Math.abs(mv.deltaQty || 0);
    invMovMap.set(dk, row);
  }

  // 8. Credit Utilization by Retailer
  const creditUtilization = await Promise.all(
    filteredAccounts.slice(0, 12).map(async (a) => {
      const m = await getMeta(a.buyerId);
      const util = a.creditLimitPaise > 0 ? Math.round(((a.outstandingPaise || 0) / a.creditLimitPaise) * 1000) / 10 : 0;
      return {
        retailerId: String(a.buyerId),
        name: m.businessName,
        creditLimitPaise: a.creditLimitPaise,
        outstandingPaise: a.outstandingPaise,
        utilizationPct: util,
      };
    })
  );

  // 9. Outstanding Ageing Buckets
  const nowMs = Date.now();
  const ageingBuckets = {
    not_yet_due: { bucket: 'not_yet_due', label: 'Not Yet Due', amountPaise: 0, count: 0 },
    d1_30: { bucket: '1_30', label: '1-30 Days', amountPaise: 0, count: 0 },
    d31_60: { bucket: '31_60', label: '31-60 Days', amountPaise: 0, count: 0 },
    d61_90: { bucket: '61_90', label: '61-90 Days', amountPaise: 0, count: 0 },
    d90_plus: { bucket: 'above_90', label: '>90 Days', amountPaise: 0, count: 0 },
  };
  for (const inv of activeTaxInvoices) {
    const outAmt = Math.max(0, (inv.outstandingPaise || 0) - (inv.creditAppliedPaise || 0));
    if (outAmt <= 0) continue;
    const dueMs = inv.dueDate ? new Date(inv.dueDate).getTime() : new Date((inv as { createdAt?: Date }).createdAt || Date.now()).getTime() + 15 * 86400_000;
    const overdueDays = Math.floor((nowMs - dueMs) / 86400_000);
    const target =
      overdueDays <= 0
        ? ageingBuckets.not_yet_due
        : overdueDays <= 30
          ? ageingBuckets.d1_30
          : overdueDays <= 60
            ? ageingBuckets.d31_60
            : overdueDays <= 90
              ? ageingBuckets.d61_90
              : ageingBuckets.d90_plus;
    target.amountPaise += outAmt;
    target.count += 1;
  }
  for (const acc of filteredAccounts) {
    if ((acc.outstandingPaise || 0) <= 0) continue;
    const dueMs = acc.nextDueDate ? new Date(acc.nextDueDate).getTime() : nowMs;
    const overdueDays = Math.floor((nowMs - dueMs) / 86400_000);
    const target =
      overdueDays <= 0
        ? ageingBuckets.not_yet_due
        : overdueDays <= 30
          ? ageingBuckets.d1_30
          : overdueDays <= 60
            ? ageingBuckets.d31_60
            : overdueDays <= 90
              ? ageingBuckets.d61_90
              : ageingBuckets.d90_plus;
    target.amountPaise += acc.outstandingPaise || 0;
    target.count += 1;
  }

  // 10. Payment Collection Trend
  const colMap = new Map<string, { date: string; collectedPaise: number; pendingPaise: number; refundedPaise: number }>();
  for (const p of orderPayments) {
    const dk = istDayKey((p as { createdAt?: Date }).createdAt);
    const row = colMap.get(dk) || { date: dk, collectedPaise: 0, pendingPaise: 0, refundedPaise: 0 };
    if (VERIFIED_PAYMENT_STATUSES.has(String(p.status).toLowerCase())) row.collectedPaise += p.amountPaise || 0;
    else if (String(p.status).toLowerCase() === 'pending' || String(p.status).toLowerCase() === 'authorized') row.pendingPaise += p.amountPaise || 0;
    colMap.set(dk, row);
  }
  for (const t of creditTxns) {
    if (!['repayment', 'partial_repayment', 'full_repayment'].includes(t.type)) continue;
    if (!inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    const dk = istDayKey((t as { createdAt?: Date }).createdAt);
    const row = colMap.get(dk) || { date: dk, collectedPaise: 0, pendingPaise: 0, refundedPaise: 0 };
    if (!t.transactionStatus || ['posted', 'verified'].includes(t.transactionStatus)) row.collectedPaise += t.amountPaise;
    else if (t.transactionStatus === 'pending_verification') row.pendingPaise += t.amountPaise;
    colMap.set(dk, row);
  }
  for (const r of refunds) {
    if (!['completed', 'processed'].includes(r.status) || !inDateWindow((r as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    const dk = istDayKey((r as { createdAt?: Date }).createdAt);
    const row = colMap.get(dk) || { date: dk, collectedPaise: 0, pendingPaise: 0, refundedPaise: 0 };
    row.refundedPaise += r.amountPaise || 0;
    colMap.set(dk, row);
  }

  // 11. Commission Analysis
  const commMap = new Map<string, { label: string; commissionPaise: number; commissionTaxPaise: number; grossPaise: number }>();
  for (const ct of commTxns) {
    if (!inDateWindow((ct as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    const mk = istMonthKey((ct as { createdAt?: Date }).createdAt);
    const row = commMap.get(mk) || { label: mk, commissionPaise: 0, commissionTaxPaise: 0, grossPaise: 0 };
    row.commissionPaise += ct.netCommissionPaise ?? ct.calculatedCommissionPaise ?? 0;
    row.commissionTaxPaise += 0;
    row.grossPaise += ct.eligibleBasePaise || 0;
    commMap.set(mk, row);
  }
  for (const rev of commRevs) {
    if (!inDateWindow((rev as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    const mk = istMonthKey((rev as { createdAt?: Date }).createdAt);
    const row = commMap.get(mk) || { label: mk, commissionPaise: 0, commissionTaxPaise: 0, grossPaise: 0 };
    row.commissionPaise = Math.max(0, row.commissionPaise - (rev.reversalAmountPaise || 0));
    commMap.set(mk, row);
  }

  // 12. Settlement Analysis
  const stlMap = new Map<string, { status: string; count: number; grossPaise: number; netPayablePaise: number }>();
  for (const s of settlements) {
    if (!inDateWindow((s as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
    const st = String(s.status || 'pending');
    const row = stlMap.get(st) || { status: st, count: 0, grossPaise: 0, netPayablePaise: 0 };
    row.count += 1;
    row.grossPaise += s.grossPaise || 0;
    row.netPayablePaise += s.netPayablePaise || 0;
    stlMap.set(st, row);
  }
  if (payouts.length > 0 && stlMap.size === 0) {
    for (const po of payouts) {
      if (!inDateWindow((po as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
      const st = String(po.status || 'initiated');
      const row = stlMap.get(st) || { status: st, count: 0, grossPaise: 0, netPayablePaise: 0 };
      row.count += 1;
      row.netPayablePaise += po.amountPaise || 0;
      stlMap.set(st, row);
    }
  }

  const activeRetailersCount = ctx.relationships.filter((r) => ['active', 'approved'].includes(r.status)).length;
  const approvedProductsCount = ctx.products.filter((p) => p.moderationStatus === 'approved' && p.isActive).length;

  const payload = {
    generatedAt: new Date().toISOString(),
    appliedFiltersSummary: summarizeFilters(f),
    kpis: {
      totalSalesPaise,
      todaySalesPaise,
      monthlySalesPaise,
      totalOrders: filteredOrders.length,
      completedOrders: completedOrders.length,
      pendingOrders: pendingOrders.length,
      cancelledOrders: cancelledOrders.length,
      totalRetailers: ctx.relationships.length,
      activeRetailers: activeRetailersCount,
      totalProducts: approvedProductsCount,
      totalInventoryValuePaise,
      lowStockProducts,
      outOfStockProducts,
      totalCreditIssuedPaise,
      totalOutstandingPaise,
      overdueAmountPaise,
      totalCollectionsPaise,
      platformCommissionPaise,
      pendingSettlementPaise,
      completedSettlementPaise,
      applicableGstSummary: {
        taxablePaise: gstTaxable,
        cgstPaise,
        sgstPaise,
        igstPaise,
        cessPaise,
        totalGstPaise: invoiceGstTotal,
        creditNoteGstPaise,
        debitNoteGstPaise,
        netGstPaise,
        commissionGstPaise: finSnap.kpis.commissionTaxPaise,
      },
    },
    charts: {
      dailySalesTrend: Array.from(dailyMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      monthlySalesTrend: Array.from(monthlyMap.values()).sort((a, b) => a.month.localeCompare(b.month)),
      retailerWiseRevenue: Array.from(retRevMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 12),
      productWiseSales: Array.from(prodSalesMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise).slice(0, 12),
      categoryWiseSales: Array.from(catSalesMap.values()).sort((a, b) => b.revenuePaise - a.revenuePaise),
      purchaseOrderTrends: Array.from(poTrendMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      inventoryMovement: Array.from(invMovMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      creditUtilization,
      outstandingAmountTrend: Object.values(ageingBuckets),
      paymentCollectionTrend: Array.from(colMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      commissionAnalysis: Array.from(commMap.values()).sort((a, b) => a.label.localeCompare(b.label)),
      settlementAnalysis: Array.from(stlMap.values()),
    },
  };

  wsReportCache.set(cacheKey, {
    expiresAt: Date.now() + (settings.cacheTtlSeconds || 20) * 1000,
    payload,
  });
  return payload;
}

// ============================================================================
// 2. ALL 11 AUTHORITATIVE REPORT GENERATORS
// ============================================================================
export async function generateWholesaleReport(
  wholesalerId: Types.ObjectId,
  reportType: WholesaleReportType,
  f: WholesaleReportFilters
): Promise<WholesaleReportResult> {
  const ctx = await loadWholesalerScopeContext(wholesalerId);
  const generatedAt = new Date().toISOString();
  const appliedFiltersSummary = summarizeFilters(f);

  // Shared helper to map filtered orders once
  const loadFilteredOrders = async () => {
    const allOrders = await Order.find({ orderType: 'b2b', sellerType: 'wholesaler', sellerId: wholesalerId })
      .sort({ createdAt: -1 })
      .lean();
    const out: Array<{ ord: (typeof allOrders)[number]; meta: RetailerMeta; inv?: (typeof ctx.invoices)[number] }> = [];
    for (const ord of allOrders) {
      const meta = await ctx.resolveRetailerMeta(ord.buyerId, f);
      const inv = ctx.invoiceByOrder.get(String(ord._id));
      if (orderMatchesCommonFilters(ord as unknown as Record<string, unknown>, meta, f, ctx.prodMap, inv)) {
        out.push({ ord, meta, inv });
      }
    }
    return out;
  };

  // ---------------- REPORT 1: SALES ----------------
  if (reportType === 'sales') {
    const [matched, refunds] = await Promise.all([
      loadFilteredOrders(),
      Refund.find({ sellerId: wholesalerId }).lean(),
    ]);
    const finSnap = await computeWholesalerFinanceSnapshot(wholesalerId, {
      range: f.range,
      from: f.from ? f.from.toISOString() : undefined,
      to: f.to ? f.to.toISOString() : undefined,
    });

    const refundByOrder = new Map<string, number>();
    for (const r of refunds) {
      if (['completed', 'processed'].includes(r.status) && r.orderId) {
        refundByOrder.set(String(r.orderId), (refundByOrder.get(String(r.orderId)) || 0) + (r.amountPaise || 0));
      }
    }

    const byPaymentMode = new Map<string, { method: string; orders: number; amountPaise: number }>();
    const dailySeries = new Map<string, number>();
    const monthlySeries = new Map<string, number>();

    let grossOrderValueAll = 0;
    let recognizedRevenuePaise = 0;
    let totalInvoicedPaise = 0;
    let totalCollectedPaise = 0;
    let totalQtySold = 0;

    const rawRows = matched.map(({ ord, meta, inv }) => {
      const isCancelled = CANCELLED_STATUSES.has(ord.status);
      const qtySum = (ord.items || []).reduce((s, it) => s + (it.quantity || 0), 0);
      const refundAdj = refundByOrder.get(String(ord._id)) || 0;
      const finalInvAmt = inv ? inv.totalPaise : ord.totalPaise || 0;
      const paidAmt = inv
        ? inv.amountPaidPaise || 0
        : ord.paymentStatus === 'paid'
          ? ord.totalPaise || 0
          : 0;
      const outAmt = Math.max(0, finalInvAmt - paidAmt - refundAdj);

      grossOrderValueAll += ord.totalPaise || 0;
      if (!isCancelled) {
        recognizedRevenuePaise += Math.max(0, (ord.totalPaise || 0) - refundAdj);
        totalQtySold += qtySum;
        if (inv) totalInvoicedPaise += inv.totalPaise || 0;
        if (ord.paymentStatus === 'paid' || (inv?.amountPaidPaise || 0) > 0) totalCollectedPaise += paidAmt;

        const dk = istDayKey(ord.createdAt);
        const mk = istMonthKey(ord.createdAt);
        dailySeries.set(dk, (dailySeries.get(dk) || 0) + Math.max(0, (ord.totalPaise || 0) - refundAdj));
        monthlySeries.set(mk, (monthlySeries.get(mk) || 0) + Math.max(0, (ord.totalPaise || 0) - refundAdj));
        const pm = byPaymentMode.get(ord.paymentMode) || { method: ord.paymentMode, orders: 0, amountPaise: 0 };
        pm.orders += 1;
        pm.amountPaise += ord.totalPaise || 0;
        byPaymentMode.set(ord.paymentMode, pm);
      }

      return {
        _id: String(ord._id),
        orderId: ord.orderNumber,
        invoiceNumber: inv?.invoiceNumber || ord.invoiceNumber || '—',
        orderDate: ord.createdAt,
        retailerId: meta.buyerId,
        retailerName: meta.businessName,
        city: meta.city || ord.deliveryAddress?.city || '',
        pincode: meta.pincode || ord.deliveryAddress?.pincode || '',
        productCount: (ord.items || []).length,
        quantitySold: isCancelled ? 0 : qtySum,
        grossOrderValuePaise: (ord.subtotalPaise || 0) + (ord.taxPaise || 0) + (ord.deliveryFeePaise || 0),
        discountPaise: ord.discountPaise || 0,
        taxableValuePaise: Math.max(0, (ord.subtotalPaise || 0) - (ord.discountPaise || 0)),
        gstPaise: inv ? inv.taxPaise : ord.taxPaise || 0,
        deliveryChargesPaise: ord.deliveryFeePaise || 0,
        refundAdjustmentPaise: refundAdj,
        finalInvoiceAmountPaise: finalInvAmt,
        paymentReceivedPaise: paidAmt,
        outstandingAmountPaise: isCancelled ? 0 : outAmt,
        orderStatus: ord.status,
        paymentStatus: ord.paymentStatus,
        paymentMode: ord.paymentMode,
      };
    });

    const nonCancelledCount = matched.filter((m) => !CANCELLED_STATUSES.has(m.ord.status)).length;
    const { rows, pagination } = sortAndPaginate(rawRows, f, 'orderDate');
    return {
      reportType,
      title: 'Sales Report',
      titleHi: 'बिक्री रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'orderId', label: 'Order ID', labelHi: 'ऑर्डर आईडी', type: 'text' },
        { key: 'invoiceNumber', label: 'Invoice #', labelHi: 'चालान संख्या', type: 'text' },
        { key: 'orderDate', label: 'Order Date', labelHi: 'ऑर्डर तिथि', type: 'date' },
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'productCount', label: 'Products', labelHi: 'उत्पाद संख्या', type: 'number' },
        { key: 'quantitySold', label: 'Qty Sold', labelHi: 'मात्रा', type: 'number' },
        { key: 'grossOrderValuePaise', label: 'Gross Value', labelHi: 'सकल मूल्य', type: 'currency_paise' },
        { key: 'discountPaise', label: 'Discount', labelHi: 'छूट', type: 'currency_paise' },
        { key: 'taxableValuePaise', label: 'Taxable', labelHi: 'कर योग्य', type: 'currency_paise' },
        { key: 'gstPaise', label: 'GST', labelHi: 'जीएसटी', type: 'currency_paise' },
        { key: 'deliveryChargesPaise', label: 'Delivery', labelHi: 'डिलीवरी शुल्क', type: 'currency_paise' },
        { key: 'refundAdjustmentPaise', label: 'Refunds', labelHi: 'रिफ़ंड समायोजन', type: 'currency_paise' },
        { key: 'finalInvoiceAmountPaise', label: 'Invoice Amount', labelHi: 'अंतिम बिल', type: 'currency_paise' },
        { key: 'paymentReceivedPaise', label: 'Received', labelHi: 'प्राप्त भुगतान', type: 'currency_paise' },
        { key: 'outstandingAmountPaise', label: 'Outstanding', labelHi: 'बकाया', type: 'currency_paise' },
        { key: 'orderStatus', label: 'Order Status', labelHi: 'ऑर्डर स्थिति', type: 'status' },
        { key: 'paymentStatus', label: 'Payment Status', labelHi: 'भुगतान स्थिति', type: 'status' },
      ],
      summary: {
        totalOrders: matched.length,
        validOrders: nonCancelledCount,
        cancelledOrdersExcluded: matched.length - nonCancelledCount,
        grossOrderValueAllPaise: grossOrderValueAll,
        recognizedRevenuePaise,
        invoicedAmountPaise: totalInvoicedPaise,
        actualCollectedPaymentPaise: totalCollectedPaise,
        accountingBasis: finSnap.netPayableBreakdown.accountingBasis,
        averageOrderValuePaise: nonCancelledCount > 0 ? Math.round(recognizedRevenuePaise / nonCancelledCount) : 0,
        totalQuantitySold: totalQtySold,
      },
      analytics: {
        salesByPaymentMethod: Array.from(byPaymentMode.values()),
        dailySales: Array.from(dailySeries.entries()).map(([date, salesPaise]) => ({ date, salesPaise })),
        monthlySales: Array.from(monthlySeries.entries()).map(([month, salesPaise]) => ({ month, salesPaise })),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 2: RETAILER-WISE SALES ----------------
  if (reportType === 'retailer_sales') {
    const [matched, creditAccounts, payments] = await Promise.all([
      loadFilteredOrders(),
      SupplierCreditAccount.find({ wholesalerId }).lean(),
      Payment.find({}).lean(),
    ]);
    const credMap = new Map(creditAccounts.map((a) => [String(a.buyerId), a]));
    const orderPaymentVerified = new Map<string, number>();
    for (const p of payments) {
      if (p.orderId && VERIFIED_PAYMENT_STATUSES.has(String(p.status).toLowerCase())) {
        const k = String(p.orderId);
        orderPaymentVerified.set(k, (orderPaymentVerified.get(k) || 0) + (p.amountPaise || 0));
      }
    }

    const retAgg = new Map<string, Record<string, unknown>>();
    for (const rel of ctx.relationships) {
      const m = await ctx.resolveRetailerMeta(rel.buyerId, f);
      if (f.retailerId && m.buyerId !== f.retailerId) continue;
      if (f.retailerScope && f.retailerScope !== 'selected' && rel.status !== f.retailerScope) continue;
      if (f.city && !(m.city || '').toLowerCase().includes(f.city.toLowerCase())) continue;
      if (f.pincode && m.pincode !== f.pincode) continue;
      const ca = credMap.get(m.buyerId);
      const isOverdue = Boolean(ca?.nextDueDate && new Date(ca.nextDueDate) < new Date() && (ca.outstandingPaise || 0) > 0);
      retAgg.set(m.buyerId, {
        _id: m.buyerId,
        retailerId: m.buyerId,
        businessName: m.businessName,
        ownerName: m.ownerName,
        mobile: m.mobile,
        city: m.city || '—',
        pincode: m.pincode || '—',
        totalOrders: 0,
        totalPurchaseValuePaise: 0,
        totalQuantityPurchased: 0,
        totalPaymentsPaise: 0,
        outstandingAmountPaise: ca?.outstandingPaise || 0,
        overdueAmountPaise: isOverdue ? ca?.outstandingPaise || 0 : 0,
        creditLimitPaise: ca?.creditLimitPaise || 0,
        creditUtilizationPct: ca && ca.creditLimitPaise > 0 ? Math.round(((ca.outstandingPaise || 0) / ca.creditLimitPaise) * 1000) / 10 : 0,
        averageOrderValuePaise: 0,
        lastPurchaseDate: null as Date | null,
        retailerStatus: rel.status,
      });
    }

    for (const { ord, meta, inv } of matched) {
      if (CANCELLED_STATUSES.has(ord.status)) continue;
      if (!retAgg.has(meta.buyerId)) {
        const ca = credMap.get(meta.buyerId);
        retAgg.set(meta.buyerId, {
          _id: meta.buyerId,
          retailerId: meta.buyerId,
          businessName: meta.businessName,
          ownerName: meta.ownerName,
          mobile: meta.mobile,
          city: meta.city || ord.deliveryAddress?.city || '—',
          pincode: meta.pincode || ord.deliveryAddress?.pincode || '—',
          totalOrders: 0,
          totalPurchaseValuePaise: 0,
          totalQuantityPurchased: 0,
          totalPaymentsPaise: 0,
          outstandingAmountPaise: ca?.outstandingPaise || 0,
          overdueAmountPaise: ca?.nextDueDate && new Date(ca.nextDueDate) < new Date() ? ca.outstandingPaise || 0 : 0,
          creditLimitPaise: ca?.creditLimitPaise || 0,
          creditUtilizationPct: ca && ca.creditLimitPaise > 0 ? Math.round(((ca.outstandingPaise || 0) / ca.creditLimitPaise) * 1000) / 10 : 0,
          averageOrderValuePaise: 0,
          lastPurchaseDate: null as Date | null,
          retailerStatus: meta.status,
        });
      }
      const row = retAgg.get(meta.buyerId)!;
      row.totalOrders = Number(row.totalOrders) + 1;
      row.totalPurchaseValuePaise = Number(row.totalPurchaseValuePaise) + (ord.totalPaise || 0);
      row.totalQuantityPurchased = Number(row.totalQuantityPurchased) + (ord.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
      const paidForOrder = orderPaymentVerified.get(String(ord._id)) ?? (inv?.amountPaidPaise || (ord.paymentStatus === 'paid' ? ord.totalPaise || 0 : 0));
      row.totalPaymentsPaise = Number(row.totalPaymentsPaise) + paidForOrder;
      const curLast = row.lastPurchaseDate as Date | null;
      if (ord.createdAt && (!curLast || new Date(ord.createdAt) > new Date(curLast))) {
        row.lastPurchaseDate = ord.createdAt;
      }
    }

    const rawRows: Array<Record<string, unknown>> = Array.from(retAgg.values())
      .map((r): Record<string, unknown> => ({
        ...r,
        averageOrderValuePaise: Number(r.totalOrders) > 0 ? Math.round(Number(r.totalPurchaseValuePaise) / Number(r.totalOrders)) : 0,
      }))
      .filter((r) => {
        if (!f.search) return true;
        return `${r.businessName} ${r.ownerName} ${r.mobile} ${r.city} ${r.pincode}`.toLowerCase().includes(f.search.toLowerCase());
      });

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'totalPurchaseValuePaise');
    return {
      reportType,
      title: 'Retailer-Wise Sales Report',
      titleHi: 'खुदरा-वार बिक्री रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'retailerId', label: 'Retailer ID', labelHi: 'खुदरा आईडी', type: 'text' },
        { key: 'businessName', label: 'Business Name', labelHi: 'व्यवसाय नाम', type: 'text' },
        { key: 'ownerName', label: 'Owner', labelHi: 'मालिक', type: 'text' },
        { key: 'mobile', label: 'Mobile', labelHi: 'मोबाइल', type: 'text' },
        { key: 'city', label: 'City', labelHi: 'शहर', type: 'text' },
        { key: 'pincode', label: 'PIN Code', labelHi: 'पिन कोड', type: 'text' },
        { key: 'totalOrders', label: 'Orders', labelHi: 'ऑर्डर', type: 'number' },
        { key: 'totalPurchaseValuePaise', label: 'Purchase Value', labelHi: 'कुल खरीद', type: 'currency_paise' },
        { key: 'totalQuantityPurchased', label: 'Qty Purchased', labelHi: 'कुल मात्रा', type: 'number' },
        { key: 'totalPaymentsPaise', label: 'Payments', labelHi: 'भुगतान', type: 'currency_paise' },
        { key: 'outstandingAmountPaise', label: 'Outstanding', labelHi: 'बकाया', type: 'currency_paise' },
        { key: 'overdueAmountPaise', label: 'Overdue', labelHi: 'अतिदेय', type: 'currency_paise' },
        { key: 'averageOrderValuePaise', label: 'Avg Order Value', labelHi: 'औसत ऑर्डर', type: 'currency_paise' },
        { key: 'lastPurchaseDate', label: 'Last Purchase', labelHi: 'अंतिम खरीद', type: 'date' },
        { key: 'retailerStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      ],
      summary: {
        totalRetailers: allRows.length,
        activeBuyingRetailers: allRows.filter((r) => Number(r.totalOrders) > 0).length,
        totalSalesPaise: allRows.reduce((s, r) => s + Number(r.totalPurchaseValuePaise), 0),
        totalPaymentsPaise: allRows.reduce((s, r) => s + Number(r.totalPaymentsPaise), 0),
        totalOutstandingPaise: allRows.reduce((s, r) => s + Number(r.outstandingAmountPaise), 0),
      },
      analytics: {
        topBySales: [...allRows].sort((a, b) => Number(b.totalPurchaseValuePaise) - Number(a.totalPurchaseValuePaise)).slice(0, 5),
        topByFrequency: [...allRows].sort((a, b) => Number(b.totalOrders) - Number(a.totalOrders)).slice(0, 5),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 3: PRODUCT-WISE SALES ----------------
  if (reportType === 'product_sales') {
    const [matched, inventories, finSettings, creditNotes] = await Promise.all([
      loadFilteredOrders(),
      Inventory.find({ sellerType: 'wholesaler', sellerId: wholesalerId }).lean(),
      getOrCreateWholesalerFinanceSettings(wholesalerId),
      WholesaleInvoice.find({ wholesalerId, documentType: 'credit_note', paymentStatus: { $ne: 'cancelled' } }).lean(),
    ]);
    const invMap = new Map(inventories.map((i) => [String(i.productId), i]));
    const requireDelivered = finSettings.accountingBasis === 'delivered_orders';

    const returnedByProd = new Map<string, { qty: number; valPaise: number }>();
    for (const cn of creditNotes) {
      if (!inDateWindow((cn as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
      for (const it of cn.items || []) {
        if (!it.productId) continue;
        const pid = String(it.productId);
        const prev = returnedByProd.get(pid) || { qty: 0, valPaise: 0 };
        prev.qty += it.quantity || 0;
        prev.valPaise += it.lineTotalPaise || 0;
        returnedByProd.set(pid, prev);
      }
    }

    const pAgg = new Map<string, Record<string, unknown>>();
    const catTotals = new Map<string, { category: string; netSalesPaise: number; qtySold: number }>();
    const brandTotals = new Map<string, { brand: string; netSalesPaise: number; qtySold: number }>();

    for (const { ord } of matched) {
      if (CANCELLED_STATUSES.has(ord.status)) continue;
      const isFulfilled = COMPLETED_ORDER_STATUSES.has(ord.status);
      if (requireDelivered && !isFulfilled) continue;

      const seenInOrder = new Set<string>();
      for (const it of ord.items || []) {
        const pid = String(it.productId || '');
        if (f.productId && pid !== f.productId) continue;
        const pDoc = ctx.prodMap.get(pid);
        const catName = ctx.catMap.get(String(pDoc?.categoryId || '')) || it.categoryName || 'General';
        const brandName = it.brand || pDoc?.brand || 'Generic';
        if (f.categoryId && String(pDoc?.categoryId || '') !== f.categoryId) continue;
        if (f.brand && !brandName.toLowerCase().includes(f.brand.toLowerCase())) continue;

        const soldQty = isFulfilled && it.deliveredQty !== undefined ? Math.max(0, it.deliveredQty - (it.returnedQty || 0)) : Math.max(0, (it.quantity || 0) - (it.returnedQty || 0));
        const unitPrice = it.unitPricePaise || 0;
        const grossLine = soldQty * unitPrice + (it.discountPaise || 0);
        const discLine = it.discountPaise || 0;
        const netLine = Math.max(0, (it.lineTotalPaise || soldQty * unitPrice) - (it.returnedQty || 0) * unitPrice);

        const invRec = invMap.get(pid);
        const retMeta = returnedByProd.get(pid) || { qty: 0, valPaise: 0 };

        if (!pAgg.has(pid)) {
          const avail = invRec?.availableStock || 0;
          pAgg.set(pid, {
            _id: pid,
            productId: pid,
            productName: it.name || pDoc?.name || 'Product',
            sku: it.sku || pDoc?.sku || '',
            category: catName,
            brand: brandName,
            totalOrders: 0,
            quantitySold: 0,
            grossSalesPaise: 0,
            discountsPaise: 0,
            netSalesPaise: 0,
            returnQuantity: (it.returnedQty || 0) + retMeta.qty,
            returnedValuePaise: retMeta.valPaise + (it.returnedQty || 0) * unitPrice,
            availableStock: avail,
            lowStockStatus: avail <= 0 ? 'out_of_stock' : avail <= (invRec?.lowStockThreshold || 10) ? 'low_stock' : 'healthy',
          });
        }
        const entry = pAgg.get(pid)!;
        if (!seenInOrder.has(pid)) {
          entry.totalOrders = Number(entry.totalOrders) + 1;
          seenInOrder.add(pid);
        }
        entry.quantitySold = Number(entry.quantitySold) + soldQty;
        entry.grossSalesPaise = Number(entry.grossSalesPaise) + grossLine;
        entry.discountsPaise = Number(entry.discountsPaise) + discLine;
        entry.netSalesPaise = Number(entry.netSalesPaise) + netLine;

        const cRow = catTotals.get(catName) || { category: catName, netSalesPaise: 0, qtySold: 0 };
        cRow.netSalesPaise += netLine;
        cRow.qtySold += soldQty;
        catTotals.set(catName, cRow);

        const bRow = brandTotals.get(brandName) || { brand: brandName, netSalesPaise: 0, qtySold: 0 };
        bRow.netSalesPaise += netLine;
        bRow.qtySold += soldQty;
        brandTotals.set(brandName, bRow);
      }
    }

    const rawRows = Array.from(pAgg.values());
    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'netSalesPaise');
    return {
      reportType,
      title: 'Product-Wise Sales Report',
      titleHi: 'उत्पाद-वार बिक्री रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'productName', label: 'Product Name', labelHi: 'उत्पाद नाम', type: 'text' },
        { key: 'sku', label: 'SKU', labelHi: 'SKU', type: 'text' },
        { key: 'category', label: 'Category', labelHi: 'श्रेणी', type: 'text' },
        { key: 'brand', label: 'Brand', labelHi: 'ब्रांड', type: 'text' },
        { key: 'totalOrders', label: 'Orders', labelHi: 'ऑर्डर', type: 'number' },
        { key: 'quantitySold', label: 'Qty Sold', labelHi: 'बिकी मात्रा', type: 'number' },
        { key: 'grossSalesPaise', label: 'Gross Sales', labelHi: 'सकल बिक्री', type: 'currency_paise' },
        { key: 'discountsPaise', label: 'Discounts', labelHi: 'छूट', type: 'currency_paise' },
        { key: 'netSalesPaise', label: 'Net Sales', labelHi: 'शुद्ध बिक्री', type: 'currency_paise' },
        { key: 'returnQuantity', label: 'Return Qty', labelHi: 'वापसी मात्रा', type: 'number' },
        { key: 'returnedValuePaise', label: 'Returned Value', labelHi: 'वापसी मूल्य', type: 'currency_paise' },
        { key: 'availableStock', label: 'Available Stock', labelHi: 'उपलब्ध स्टॉक', type: 'number' },
        { key: 'lowStockStatus', label: 'Stock Health', labelHi: 'स्टॉक स्थिति', type: 'status' },
      ],
      summary: {
        productsSoldCount: allRows.length,
        totalUnitsSold: allRows.reduce((s, r) => s + Number(r.quantitySold), 0),
        netSalesPaise: allRows.reduce((s, r) => s + Number(r.netSalesPaise), 0),
        returnedValuePaise: allRows.reduce((s, r) => s + Number(r.returnedValuePaise), 0),
        accountingBasis: finSettings.accountingBasis,
      },
      analytics: {
        bestSelling: [...allRows].sort((a, b) => Number(b.quantitySold) - Number(a.quantitySold)).slice(0, 5),
        lowestSelling: [...allRows].sort((a, b) => Number(a.quantitySold) - Number(b.quantitySold)).slice(0, 5),
        highestRevenue: [...allRows].sort((a, b) => Number(b.netSalesPaise) - Number(a.netSalesPaise)).slice(0, 5),
        categoryWiseSales: Array.from(catTotals.values()),
        brandWiseSales: Array.from(brandTotals.values()),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 4: PURCHASE ORDERS ----------------
  if (reportType === 'purchase_orders') {
    const [matched, dispatches] = await Promise.all([
      loadFilteredOrders(),
      WholesaleDispatch.find({ wholesalerId }).lean(),
    ]);
    const dispatchByOrder = new Map<string, typeof dispatches>();
    for (const d of dispatches) {
      const k = String(d.orderId);
      const arr = dispatchByOrder.get(k) || [];
      arr.push(d);
      dispatchByOrder.set(k, arr);
    }

    const rawRows = matched
      .filter(({ ord }) => {
        if (!f.subReport || f.subReport === 'all') return true;
        if (f.subReport === 'new') return ['pending', 'pending_acceptance'].includes(ord.status);
        if (f.subReport === 'returns') return ord.status === 'refund_requested' || (ord.items || []).some((i) => (i.returnedQty || 0) > 0);
        return ord.status === f.subReport;
      })
      .map(({ ord, meta, inv }) => {
        const dsps = dispatchByOrder.get(String(ord._id)) || [];
        const orderedQty = (ord.items || []).reduce((s, i) => s + (i.quantity || 0), 0);
        const acceptedQty = (ord.items || []).reduce((s, i) => s + (i.acceptedQty ?? i.quantity ?? 0), 0);
        const dispatchedFromItems = (ord.items || []).reduce((s, i) => s + (i.dispatchedQty || 0), 0);
        const deliveredFromItems = (ord.items || []).reduce((s, i) => s + (i.deliveredQty || 0), 0);
        const dispatchedFromDsps = dsps.reduce((s, d) => s + (d.items || []).reduce((si, di) => si + (di.dispatchedQty || 0), 0), 0);
        const deliveredFromDsps = dsps.reduce((s, d) => s + (d.items || []).reduce((si, di) => si + (di.deliveredQty || 0), 0), 0);

        const dispatchedQty = Math.max(dispatchedFromItems, dispatchedFromDsps);
        const deliveredQty = Math.max(deliveredFromItems, deliveredFromDsps, ord.status === 'delivered' ? orderedQty : 0);
        const remainingQty = Math.max(0, orderedQty - deliveredQty);
        const latestDspStatus = dsps.length > 0 ? dsps[dsps.length - 1].status : ord.status;

        return {
          _id: String(ord._id),
          orderId: ord.orderNumber,
          retailerName: meta.businessName,
          retailerId: meta.buyerId,
          orderDate: ord.createdAt,
          requestedProducts: (ord.items || []).map((i) => `${i.name} (${i.quantity})`).join(', '),
          orderedQuantity: orderedQty,
          acceptedQuantity: CANCELLED_STATUSES.has(ord.status) ? 0 : acceptedQty,
          dispatchedQuantity: dispatchedQty,
          deliveredQuantity: deliveredQty,
          remainingQuantity: CANCELLED_STATUSES.has(ord.status) ? 0 : remainingQty,
          orderValuePaise: ord.totalPaise || 0,
          invoiceAmountPaise: inv?.totalPaise || 0,
          paymentStatus: ord.paymentStatus,
          orderStatus: ord.status,
          deliveryStatus: latestDspStatus,
          dispatchCount: dsps.length,
        };
      });

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'orderDate');
    return {
      reportType,
      title: 'Purchase Order Report',
      titleHi: 'परचेज़ ऑर्डर रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'orderId', label: 'Order ID', labelHi: 'ऑर्डर आईडी', type: 'text' },
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'orderDate', label: 'Order Date', labelHi: 'ऑर्डर तिथि', type: 'date' },
        { key: 'requestedProducts', label: 'Requested Products', labelHi: 'अनुरोधित उत्पाद', type: 'text' },
        { key: 'orderedQuantity', label: 'Ordered', labelHi: 'ऑर्डर मात्रा', type: 'number' },
        { key: 'acceptedQuantity', label: 'Accepted', labelHi: 'स्वीकृत', type: 'number' },
        { key: 'dispatchedQuantity', label: 'Dispatched', labelHi: 'डिस्पैच्ड', type: 'number' },
        { key: 'deliveredQuantity', label: 'Delivered', labelHi: 'डिलीवर', type: 'number' },
        { key: 'remainingQuantity', label: 'Remaining', labelHi: 'शेष', type: 'number' },
        { key: 'orderValuePaise', label: 'Order Value', labelHi: 'ऑर्डर मूल्य', type: 'currency_paise' },
        { key: 'invoiceAmountPaise', label: 'Invoice Amt', labelHi: 'बिल राशि', type: 'currency_paise' },
        { key: 'paymentStatus', label: 'Payment', labelHi: 'भुगतान', type: 'status' },
        { key: 'orderStatus', label: 'Order Status', labelHi: 'ऑर्डर स्थिति', type: 'status' },
        { key: 'deliveryStatus', label: 'Delivery Status', labelHi: 'डिलीवरी स्थिति', type: 'status' },
      ],
      summary: {
        totalPurchaseOrders: allRows.length,
        totalOrderedQty: allRows.reduce((s, r) => s + Number(r.orderedQuantity), 0),
        totalDeliveredQty: allRows.reduce((s, r) => s + Number(r.deliveredQuantity), 0),
        totalOrderValuePaise: allRows.reduce((s, r) => s + Number(r.orderValuePaise), 0),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 5: INVENTORY ----------------
  if (reportType === 'inventory') {
    const [inventories, batches, movements, stockIns, stockOuts, adjustments, transfers] = await Promise.all([
      Inventory.find({ sellerType: 'wholesaler', sellerId: wholesalerId }).lean(),
      InventoryBatch.find({ wholesalerId }).lean(),
      StockMovement.find({ sellerId: wholesalerId }).sort({ createdAt: -1 }).limit(500).lean(),
      StockInRecord.find({ wholesalerId }).sort({ createdAt: -1 }).limit(200).lean(),
      StockOutRecord.find({ wholesalerId }).sort({ createdAt: -1 }).limit(200).lean(),
      StockAdjustmentRecord.find({ wholesalerId }).sort({ createdAt: -1 }).limit(200).lean(),
      StockTransfer.find({ wholesalerId }).sort({ createdAt: -1 }).limit(200).lean(),
    ]);

    const sub = f.subReport || 'current_stock';
    if (sub === 'movement_history' || sub === 'stock_in' || sub === 'stock_out' || sub === 'stock_adjustments' || sub === 'stock_transfers') {
      const mRows =
        sub === 'stock_in'
          ? stockIns.map((s) => ({
              _id: String(s._id),
              ref: s.stockInId,
              productName: ctx.prodMap.get(String(s.productId))?.name || String(s.productId),
              sku: ctx.prodMap.get(String(s.productId))?.sku || '',
              warehouseName: ctx.whMap.get(String(s.warehouseId))?.name || 'Main',
              type: s.sourceType,
              quantity: s.quantity,
              status: s.status,
              movedAt: s.entryDate,
            }))
          : sub === 'stock_out'
            ? stockOuts.map((s) => ({
                _id: String(s._id),
                ref: s.stockOutId,
                productName: ctx.prodMap.get(String(s.productId))?.name || String(s.productId),
                sku: ctx.prodMap.get(String(s.productId))?.sku || '',
                warehouseName: ctx.whMap.get(String(s.warehouseId))?.name || 'Main',
                type: s.sourceType || s.reason,
                quantity: s.quantity,
                status: s.status || 'confirmed',
                movedAt: s.entryDate,
              }))
            : sub === 'stock_adjustments'
              ? adjustments.map((a) => ({
                  _id: String(a._id),
                  ref: a.adjustmentId,
                  productName: ctx.prodMap.get(String(a.productId))?.name || String(a.productId),
                  sku: ctx.prodMap.get(String(a.productId))?.sku || '',
                  warehouseName: ctx.whMap.get(String(a.warehouseId))?.name || 'Main',
                  type: a.adjustmentType,
                  quantity: a.adjustmentQty,
                  status: a.status,
                  movedAt: (a as { createdAt?: Date }).createdAt,
                }))
              : sub === 'stock_transfers'
                ? transfers.map((t) => ({
                    _id: String(t._id),
                    ref: t.transferId,
                    productName: ctx.prodMap.get(String(t.productId))?.name || String(t.productId),
                    sku: ctx.prodMap.get(String(t.productId))?.sku || '',
                    warehouseName: `${ctx.whMap.get(String(t.sourceWarehouseId))?.name || 'Src'} -> ${ctx.whMap.get(String(t.destinationWarehouseId))?.name || 'Dst'}`,
                    type: 'warehouse_transfer',
                    quantity: t.requestedQty,
                    status: t.status,
                    movedAt: (t as { createdAt?: Date }).createdAt,
                  }))
                : movements.map((m) => ({
                    _id: String(m._id),
                    ref: m.ledgerEntryId,
                    productName: ctx.prodMap.get(String(m.productId))?.name || String(m.productId),
                    sku: ctx.prodMap.get(String(m.productId))?.sku || '',
                    warehouseName: m.warehouseName || ctx.whMap.get(String(m.warehouseId || ''))?.name || 'Primary',
                    type: m.type,
                    quantity: m.deltaQty,
                    status: 'posted',
                    movedAt: (m as { createdAt?: Date }).createdAt,
                  }));

      const filteredMovs = mRows.filter((r) => inDateWindow(r.movedAt as Date, { start: f.from, end: f.to }));
      const { rows, allRows, pagination } = sortAndPaginate(filteredMovs, f, 'movedAt');
      return {
        reportType,
        title: 'Inventory Movement Report',
        titleHi: 'इन्वेंट्री मूवमेंट रिपोर्ट',
        generatedAt,
        appliedFiltersSummary,
        columns: [
          { key: 'ref', label: 'Reference', labelHi: 'संदर्भ', type: 'text' },
          { key: 'productName', label: 'Product', labelHi: 'उत्पाद', type: 'text' },
          { key: 'sku', label: 'SKU', labelHi: 'SKU', type: 'text' },
          { key: 'warehouseName', label: 'Warehouse', labelHi: 'गोदाम', type: 'text' },
          { key: 'type', label: 'Movement Type', labelHi: 'प्रकार', type: 'status' },
          { key: 'quantity', label: 'Qty Delta', labelHi: 'मात्रा बदलाव', type: 'number' },
          { key: 'status', label: 'Status', labelHi: 'स्थिति', type: 'status' },
          { key: 'movedAt', label: 'Timestamp', labelHi: 'समय', type: 'date' },
        ],
        summary: { totalMovements: allRows.length },
        rows,
        pagination,
      };
    }

    const lastMovMap = new Map<string, Date>();
    const dispatchedMap = new Map<string, number>();
    for (const mv of movements) {
      const k = String(mv.productId);
      const dt = (mv as { createdAt?: Date }).createdAt;
      if (dt && (!lastMovMap.has(k) || dt > lastMovMap.get(k)!)) lastMovMap.set(k, dt);
      if (mv.type === 'sale' || mv.type === 'stock_out') {
        dispatchedMap.set(k, (dispatchedMap.get(k) || 0) + Math.abs(mv.deltaQty || 0));
      }
    }

    const nowMs = Date.now();
    const soonMs = nowMs + 30 * 86400_000;
    const rawRows: Array<Record<string, unknown>> = [];

    for (const inv of inventories) {
      const pid = String(inv.productId);
      const p = ctx.prodMap.get(pid);
      if (!p) continue;
      if (f.categoryId && String(p.categoryId) !== f.categoryId) continue;
      if (f.brand && !(p.brand || '').toLowerCase().includes(f.brand.toLowerCase())) continue;
      if (f.productId && pid !== f.productId) continue;
      if (f.sku && !(p.sku || '').toLowerCase().includes(f.sku.toLowerCase())) continue;

      const unitPrice = p.wholesalePricePaise ?? p.sellingPricePaise ?? 0;
      const pBatches = batches.filter((b) => String(b.productId) === pid && (!f.warehouseId || String(b.warehouseId) === f.warehouseId));
      const hasExpiring = pBatches.some((b) => b.expiryDate && new Date(b.expiryDate).getTime() <= soonMs && new Date(b.expiryDate).getTime() > nowMs && b.availableQty > 0);
      const hasExpired = (inv.expiredStock || 0) > 0 || pBatches.some((b) => b.status === 'expired' || (b.expiryDate && new Date(b.expiryDate).getTime() <= nowMs));

      if (sub === 'warehouse_wise' && (inv.warehouseStocks || []).length > 0) {
        for (const ws of inv.warehouseStocks || []) {
          if (f.warehouseId && String(ws.warehouseId) !== f.warehouseId) continue;
          rawRows.push({
            _id: `${pid}:${ws.warehouseId}`,
            productId: pid,
            productName: p.name,
            sku: p.sku,
            warehouseName: ws.warehouseName || ctx.whMap.get(String(ws.warehouseId))?.name || 'Warehouse',
            availableStock: ws.qty || 0,
            reservedStock: 0,
            dispatchedStock: dispatchedMap.get(pid) || 0,
            damagedStock: inv.damagedStock || 0,
            expiredStock: inv.expiredStock || 0,
            minStockLevel: inv.lowStockThreshold || 10,
            stockValuePaise: (ws.qty || 0) * unitPrice,
            lastMovementAt: lastMovMap.get(pid) || (inv as { updatedAt?: Date }).updatedAt,
          });
        }
        continue;
      }

      const whSlice = f.warehouseId ? (inv.warehouseStocks || []).find((ws) => String(ws.warehouseId) === f.warehouseId) : undefined;
      const avail = whSlice ? whSlice.qty : inv.availableStock || 0;
      const reserved = whSlice ? 0 : inv.reservedStock || 0;
      const stockUnits = avail + reserved;

      if (sub === 'low_stock' && !(avail > 0 && avail <= (inv.lowStockThreshold || 10))) continue;
      if (sub === 'out_of_stock' && avail > 0) continue;
      if (sub === 'expiring' && !hasExpiring) continue;
      if (sub === 'expired' && !hasExpired) continue;

      rawRows.push({
        _id: pid,
        productId: pid,
        productName: p.name,
        sku: p.sku,
        warehouseName: whSlice?.warehouseName || (inv.warehouseStocks?.length ? `${inv.warehouseStocks.length} Warehouses` : 'Primary Warehouse'),
        availableStock: avail,
        reservedStock: reserved,
        dispatchedStock: dispatchedMap.get(pid) || 0,
        damagedStock: inv.damagedStock || 0,
        expiredStock: inv.expiredStock || 0,
        minStockLevel: inv.lowStockThreshold || 10,
        stockValuePaise: stockUnits * unitPrice,
        lastMovementAt: lastMovMap.get(pid) || (inv as { updatedAt?: Date }).updatedAt,
      });
    }

    const filteredSearch = rawRows.filter((r) => !f.search || `${r.productName} ${r.sku} ${r.warehouseName}`.toLowerCase().includes(f.search.toLowerCase()));
    const { rows, allRows, pagination } = sortAndPaginate(filteredSearch, f, 'stockValuePaise');
    return {
      reportType,
      title: 'Inventory Valuation & Stock Report',
      titleHi: 'इन्वेंट्री और स्टॉक मूल्यांकन रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'productName', label: 'Product', labelHi: 'उत्पाद', type: 'text' },
        { key: 'sku', label: 'SKU', labelHi: 'SKU', type: 'text' },
        { key: 'warehouseName', label: 'Warehouse', labelHi: 'गोदाम', type: 'text' },
        { key: 'availableStock', label: 'Available', labelHi: 'उपलब्ध', type: 'number' },
        { key: 'reservedStock', label: 'Reserved', labelHi: 'आरक्षित', type: 'number' },
        { key: 'dispatchedStock', label: 'Dispatched', labelHi: 'डिस्पैच्ड', type: 'number' },
        { key: 'damagedStock', label: 'Damaged', labelHi: 'क्षतिग्रस्त', type: 'number' },
        { key: 'expiredStock', label: 'Expired', labelHi: 'समाप्त', type: 'number' },
        { key: 'minStockLevel', label: 'Min Level', labelHi: 'न्यूनतम स्तर', type: 'number' },
        { key: 'stockValuePaise', label: 'Stock Value', labelHi: 'स्टॉक मूल्य', type: 'currency_paise' },
        { key: 'lastMovementAt', label: 'Last Movement', labelHi: 'अंतिम मूवमेंट', type: 'date' },
      ],
      summary: {
        totalSkus: allRows.length,
        totalAvailableUnits: allRows.reduce((s, r) => s + Number(r.availableStock), 0),
        totalReservedUnits: allRows.reduce((s, r) => s + Number(r.reservedStock), 0),
        totalInventoryValuePaise: allRows.reduce((s, r) => s + Number(r.stockValuePaise), 0),
        lowStockCount: allRows.filter((r) => Number(r.availableStock) > 0 && Number(r.availableStock) <= Number(r.minStockLevel)).length,
        outOfStockCount: allRows.filter((r) => Number(r.availableStock) <= 0).length,
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 6: CREDIT ----------------
  if (reportType === 'credit') {
    const [accounts, txns] = await Promise.all([
      SupplierCreditAccount.find({ wholesalerId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId }).sort({ createdAt: -1 }).lean(),
    ]);

    const sub = f.subReport || 'retailer_wise';
    if (['credit_issued', 'repayments', 'partial_repayments', 'full_repayments', 'adjustments'].includes(sub)) {
      const txnFiltered = txns.filter((t) => {
        if (!inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) return false;
        if (f.retailerId && String(t.buyerId) !== f.retailerId) return false;
        if (sub === 'credit_issued') return t.type === 'credit_sale';
        if (sub === 'repayments') return ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type);
        if (sub === 'partial_repayments') return t.type === 'partial_repayment';
        if (sub === 'full_repayments') return t.type === 'full_repayment';
        return ['credit_adjustment', 'debit_adjustment', 'credit_note'].includes(t.type);
      });
      const rawRows = await Promise.all(
        txnFiltered.map(async (t) => {
          const m = await ctx.resolveRetailerMeta(t.buyerId, f);
          return {
            _id: String(t._id),
            transactionRef: t.transactionRef,
            retailerName: m.businessName,
            type: t.type,
            amountPaise: t.amountPaise,
            balanceAfterPaise: t.balanceAfterPaise,
            status: t.transactionStatus || 'posted',
            paymentMethod: t.paymentMethod || '—',
            createdAt: (t as { createdAt?: Date }).createdAt,
          };
        })
      );
      const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'createdAt');
      return {
        reportType,
        title: 'Credit Ledger & Transactions Report',
        titleHi: 'क्रेडिट खाता बही रिपोर्ट',
        generatedAt,
        appliedFiltersSummary,
        columns: [
          { key: 'transactionRef', label: 'Txn Ref', labelHi: 'लेनदेन संदर्भ', type: 'text' },
          { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
          { key: 'type', label: 'Txn Type', labelHi: 'प्रकार', type: 'status' },
          { key: 'amountPaise', label: 'Amount', labelHi: 'राशि', type: 'currency_paise' },
          { key: 'balanceAfterPaise', label: 'Balance After', labelHi: 'शेष राशि', type: 'currency_paise' },
          { key: 'status', label: 'Verification', labelHi: 'सत्यापन', type: 'status' },
          { key: 'paymentMethod', label: 'Method', labelHi: 'माध्यम', type: 'text' },
          { key: 'createdAt', label: 'Date', labelHi: 'दिनांक', type: 'date' },
        ],
        summary: {
          transactionCount: allRows.length,
          totalVolumePaise: allRows.filter((r) => r.status !== 'pending_verification' && r.status !== 'rejected' && r.status !== 'reversed').reduce((s, r) => s + Number(r.amountPaise), 0),
        },
        rows,
        pagination,
      };
    }

    const nowMs = Date.now();
    const rawRows: Array<Record<string, unknown>> = [];
    for (const acc of accounts) {
      if (f.retailerId && String(acc.buyerId) !== f.retailerId) continue;
      if (f.creditStatus && acc.status !== f.creditStatus) continue;
      const m = await ctx.resolveRetailerMeta(acc.buyerId, f);
      if (f.city && !(m.city || '').toLowerCase().includes(f.city.toLowerCase())) continue;
      if (f.pincode && m.pincode !== f.pincode) continue;

      const accTxns = txns.filter((t) => String(t.accountId) === String(acc._id) && t.transactionStatus !== 'rejected' && t.transactionStatus !== 'reversed' && inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }));
      const issued = accTxns.filter((t) => t.type === 'credit_sale').reduce((s, t) => s + t.amountPaise, 0);
      const repaidTxns = accTxns.filter((t) => ['repayment', 'partial_repayment', 'full_repayment'].includes(t.type) && (!t.transactionStatus || ['posted', 'verified'].includes(t.transactionStatus)));
      const repaid = repaidTxns.reduce((s, t) => s + t.amountPaise, 0);
      const lastRepayDt = repaidTxns[0] ? (repaidTxns[0] as { createdAt?: Date }).createdAt : null;
      const isOverdue = Boolean(acc.nextDueDate && new Date(acc.nextDueDate).getTime() < nowMs && (acc.outstandingPaise || 0) > 0);

      rawRows.push({
        _id: String(acc._id),
        retailerId: m.buyerId,
        retailerName: m.businessName,
        creditAccountId: `CR-${String(acc._id).slice(-6).toUpperCase()}`,
        approvedCreditLimitPaise: acc.creditLimitPaise,
        totalCreditIssuedPaise: issued,
        totalRepaymentPaise: repaid,
        currentOutstandingPaise: acc.outstandingPaise || 0,
        availableCreditPaise: Math.max(0, acc.creditLimitPaise - (acc.outstandingPaise || 0)),
        overdueAmountPaise: isOverdue ? acc.outstandingPaise || 0 : 0,
        creditUtilizationPct: acc.creditLimitPaise > 0 ? Math.round(((acc.outstandingPaise || 0) / acc.creditLimitPaise) * 1000) / 10 : 0,
        lastRepaymentDate: lastRepayDt,
        nextDueDate: acc.nextDueDate || null,
        creditStatus: acc.status,
      });
    }

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'currentOutstandingPaise');
    return {
      reportType,
      title: 'Retailer Credit / Udhaar Report',
      titleHi: 'खुदरा उधार / क्रेडिट रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'creditAccountId', label: 'Credit Account', labelHi: 'क्रेडिट खाता', type: 'text' },
        { key: 'approvedCreditLimitPaise', label: 'Approved Limit', labelHi: 'स्वीकृत सीमा', type: 'currency_paise' },
        { key: 'totalCreditIssuedPaise', label: 'Credit Issued', labelHi: 'जारी क्रेडिट', type: 'currency_paise' },
        { key: 'totalRepaymentPaise', label: 'Verified Repayments', labelHi: 'सत्यापित चुकौती', type: 'currency_paise' },
        { key: 'currentOutstandingPaise', label: 'Current Outstanding', labelHi: 'वर्तमान बकाया', type: 'currency_paise' },
        { key: 'availableCreditPaise', label: 'Available Credit', labelHi: 'उपलब्ध क्रेडिट', type: 'currency_paise' },
        { key: 'overdueAmountPaise', label: 'Overdue', labelHi: 'अतिदेय', type: 'currency_paise' },
        { key: 'creditUtilizationPct', label: 'Utilization %', labelHi: 'उपयोग %', type: 'number' },
        { key: 'lastRepaymentDate', label: 'Last Repayment', labelHi: 'अंतिम भुगतान', type: 'date' },
        { key: 'nextDueDate', label: 'Next Due Date', labelHi: 'अगली देय तिथि', type: 'date' },
        { key: 'creditStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      ],
      summary: {
        totalAccounts: allRows.length,
        totalApprovedLimitPaise: allRows.reduce((s, r) => s + Number(r.approvedCreditLimitPaise), 0),
        totalCreditIssuedPaise: allRows.reduce((s, r) => s + Number(r.totalCreditIssuedPaise), 0),
        totalVerifiedRepaymentPaise: allRows.reduce((s, r) => s + Number(r.totalRepaymentPaise), 0),
        totalOutstandingPaise: allRows.reduce((s, r) => s + Number(r.currentOutstandingPaise), 0),
        totalOverduePaise: allRows.reduce((s, r) => s + Number(r.overdueAmountPaise), 0),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 7: OUTSTANDING & AGEING ----------------
  if (reportType === 'outstanding') {
    const creditAccounts = await SupplierCreditAccount.find({ wholesalerId }).lean();
    const nowMs = Date.now();
    const buckets = { not_yet_due: 0, days_1_30: 0, days_31_60: 0, days_61_90: 0, above_90: 0 };
    const rawRows: Array<Record<string, unknown>> = [];

    for (const inv of ctx.invoices) {
      if (inv.documentType !== 'tax_invoice' || inv.paymentStatus === 'cancelled') continue;
      if (!inDateWindow((inv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
      if (f.retailerId && String(inv.buyerId) !== f.retailerId) continue;

      // Strictly separate invoice direct balance from credit-account balance to prevent double-counting
      const grossInvOut = Math.max(0, inv.outstandingPaise ?? (inv.totalPaise - (inv.amountPaidPaise || 0)));
      const netDirectOut = Math.max(0, grossInvOut - (inv.creditAppliedPaise || 0));
      if (netDirectOut <= 0) continue;

      const m = await ctx.resolveRetailerMeta(inv.buyerId, f);
      if (f.city && !(m.city || '').toLowerCase().includes(f.city.toLowerCase())) continue;
      if (f.pincode && m.pincode !== f.pincode) continue;

      const invDate = (inv as { createdAt?: Date }).createdAt || new Date();
      const dueDate = inv.dueDate || new Date(new Date(invDate).getTime() + 15 * 86400_000);
      const daysOverdue = Math.max(0, Math.floor((nowMs - new Date(dueDate).getTime()) / 86400_000));
      const daysSinceInv = Math.max(0, Math.floor((nowMs - new Date(invDate).getTime()) / 86400_000));

      if (daysOverdue === 0) buckets.not_yet_due += netDirectOut;
      else if (daysOverdue <= 30) buckets.days_1_30 += netDirectOut;
      else if (daysOverdue <= 60) buckets.days_31_60 += netDirectOut;
      else if (daysOverdue <= 90) buckets.days_61_90 += netDirectOut;
      else buckets.above_90 += netDirectOut;

      rawRows.push({
        _id: String(inv._id),
        receivableType: 'invoice_direct',
        retailerId: m.buyerId,
        retailerName: m.businessName,
        invoiceNumber: inv.invoiceNumber,
        orderId: inv.orderNumber || (inv.orderId ? String(inv.orderId) : '—'),
        invoiceDate: invDate,
        dueDate,
        invoiceAmountPaise: inv.totalPaise,
        amountPaidPaise: inv.amountPaidPaise || 0,
        creditBackedPaise: inv.creditAppliedPaise || 0,
        outstandingAmountPaise: netDirectOut,
        daysOutstanding: daysSinceInv,
        daysOverdue,
        ageingBucket: daysOverdue === 0 ? 'Not Yet Due' : daysOverdue <= 30 ? '1-30 Days' : daysOverdue <= 60 ? '31-60 Days' : daysOverdue <= 90 ? '61-90 Days' : 'Above 90 Days',
        overdueStatus: daysOverdue > 0 ? 'overdue' : 'not_due',
      });
    }

    // Add supplier credit ledger rows as a separate non-overlapping receivable type
    for (const acc of creditAccounts) {
      if ((acc.outstandingPaise || 0) <= 0) continue;
      if (f.retailerId && String(acc.buyerId) !== f.retailerId) continue;
      const m = await ctx.resolveRetailerMeta(acc.buyerId, f);
      const dueDate = acc.nextDueDate || (acc as { updatedAt?: Date }).updatedAt || new Date();
      const daysOverdue = Math.max(0, Math.floor((nowMs - new Date(dueDate).getTime()) / 86400_000));
      const amt = acc.outstandingPaise || 0;
      if (daysOverdue === 0) buckets.not_yet_due += amt;
      else if (daysOverdue <= 30) buckets.days_1_30 += amt;
      else if (daysOverdue <= 60) buckets.days_31_60 += amt;
      else if (daysOverdue <= 90) buckets.days_61_90 += amt;
      else buckets.above_90 += amt;

      rawRows.push({
        _id: `cr:${acc._id}`,
        receivableType: 'credit_ledger',
        retailerId: m.buyerId,
        retailerName: m.businessName,
        invoiceNumber: `CREDIT-ACCT-${String(acc._id).slice(-6).toUpperCase()}`,
        orderId: 'Credit Ledger',
        invoiceDate: (acc as { updatedAt?: Date }).updatedAt || new Date(),
        dueDate,
        invoiceAmountPaise: acc.creditLimitPaise,
        amountPaidPaise: 0,
        creditBackedPaise: amt,
        outstandingAmountPaise: amt,
        daysOutstanding: daysOverdue,
        daysOverdue,
        ageingBucket: daysOverdue === 0 ? 'Not Yet Due' : daysOverdue <= 30 ? '1-30 Days' : daysOverdue <= 60 ? '31-60 Days' : daysOverdue <= 90 ? '61-90 Days' : 'Above 90 Days',
        overdueStatus: daysOverdue > 0 ? 'overdue' : 'not_due',
      });
    }

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'outstandingAmountPaise');
    const invoiceDirectTotal = allRows.filter((r) => r.receivableType === 'invoice_direct').reduce((s, r) => s + Number(r.outstandingAmountPaise), 0);
    const creditLedgerTotal = allRows.filter((r) => r.receivableType === 'credit_ledger').reduce((s, r) => s + Number(r.outstandingAmountPaise), 0);

    return {
      reportType,
      title: 'Outstanding & Ageing Report',
      titleHi: 'बकाया और आयु विश्लेषण रिपोर्ट',
      disclaimer: 'Direct invoice receivables and retailer credit ledger balances are strictly separated to eliminate double counting.',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'receivableType', label: 'Receivable Type', labelHi: 'बकाया प्रकार', type: 'status' },
        { key: 'invoiceNumber', label: 'Invoice / Acct #', labelHi: 'चालान / खाता', type: 'text' },
        { key: 'orderId', label: 'Order Ref', labelHi: 'ऑर्डर संदर्भ', type: 'text' },
        { key: 'invoiceDate', label: 'Date', labelHi: 'तिथि', type: 'date' },
        { key: 'dueDate', label: 'Due Date', labelHi: 'देय तिथि', type: 'date' },
        { key: 'invoiceAmountPaise', label: 'Bill / Limit Amt', labelHi: 'बिल राशि', type: 'currency_paise' },
        { key: 'amountPaidPaise', label: 'Paid Amt', labelHi: 'चुकता राशि', type: 'currency_paise' },
        { key: 'outstandingAmountPaise', label: 'Net Outstanding', labelHi: 'शुद्ध बकाया', type: 'currency_paise' },
        { key: 'daysOutstanding', label: 'Days', labelHi: 'दिन', type: 'number' },
        { key: 'ageingBucket', label: 'Ageing Bucket', labelHi: 'अवधि वर्ग', type: 'text' },
        { key: 'overdueStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
      ],
      summary: {
        totalReceivablesPaise: invoiceDirectTotal + creditLedgerTotal,
        invoiceDirectOutstandingPaise: invoiceDirectTotal,
        creditAccountOutstandingPaise: creditLedgerTotal,
        doubleCountingPrevented: true,
        ageingBuckets: buckets,
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 8: COLLECTIONS ----------------
  if (reportType === 'collections') {
    const [matched, payments, creditTxns, refunds] = await Promise.all([
      loadFilteredOrders(),
      Payment.find({}).sort({ createdAt: -1 }).lean(),
      SupplierCreditTransaction.find({ wholesalerId, type: { $in: ['repayment', 'partial_repayment', 'full_repayment'] } }).sort({ createdAt: -1 }).lean(),
      Refund.find({ sellerId: wholesalerId }).lean(),
    ]);
    const ordMap = new Map(matched.map((m) => [String(m.ord._id), m]));
    const refundByOrder = new Map<string, number>();
    for (const r of refunds) {
      if (['completed', 'processed'].includes(r.status) && r.orderId) {
        refundByOrder.set(String(r.orderId), (refundByOrder.get(String(r.orderId)) || 0) + (r.amountPaise || 0));
      }
    }

    const rawRows: Array<Record<string, unknown>> = [];
    const byMethod = new Map<string, number>();

    for (const p of payments) {
      const mOrd = p.orderId ? ordMap.get(String(p.orderId)) : undefined;
      if (!mOrd) continue;
      if (f.paymentMethod && p.mode !== f.paymentMethod) continue;
      const isVerified = VERIFIED_PAYMENT_STATUSES.has(String(p.status).toLowerCase());
      const verAmt = isVerified ? p.amountPaise || 0 : 0;
      const refAmt = refundByOrder.get(String(mOrd.ord._id)) || 0;
      if (isVerified) byMethod.set(p.mode, (byMethod.get(p.mode) || 0) + verAmt);

      rawRows.push({
        _id: String(p._id),
        transactionId: p.paymentRef,
        retailerName: mOrd.meta.businessName,
        orderId: mOrd.ord.orderNumber,
        invoiceNumber: mOrd.inv?.invoiceNumber || '—',
        paymentDate: (p as { createdAt?: Date }).createdAt,
        paymentMethod: p.mode,
        paymentReference: p.gatewayPaymentId || p.gatewayOrderId || p.paymentRef,
        paymentAmountPaise: p.amountPaise || 0,
        verifiedAmountPaise: verAmt,
        paymentStatus: p.status,
        refundAmountPaise: refAmt,
      });
    }

    for (const t of creditTxns) {
      if (!inDateWindow((t as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
      if (f.retailerId && String(t.buyerId) !== f.retailerId) continue;
      if (f.paymentMethod && t.paymentMethod !== f.paymentMethod) continue;
      const m = await ctx.resolveRetailerMeta(t.buyerId, f);
      const isVerified = !t.transactionStatus || ['posted', 'verified'].includes(t.transactionStatus);
      const verAmt = isVerified ? t.amountPaise : 0;
      const methodKey = t.paymentMethod || 'credit_repayment';
      if (isVerified) byMethod.set(methodKey, (byMethod.get(methodKey) || 0) + verAmt);

      rawRows.push({
        _id: String(t._id),
        transactionId: t.transactionRef,
        retailerName: m.businessName,
        orderId: t.orderId ? String(t.orderId) : 'Credit Repayment',
        invoiceNumber: t.invoiceNumber || '—',
        paymentDate: (t as { createdAt?: Date }).createdAt,
        paymentMethod: methodKey,
        paymentReference: t.paymentReference || t.transactionRef,
        paymentAmountPaise: t.amountPaise,
        verifiedAmountPaise: verAmt,
        paymentStatus: isVerified ? 'verified' : t.transactionStatus || 'pending_verification',
        refundAmountPaise: 0,
      });
    }

    const filteredRows = rawRows.filter((r) => {
      if (f.paymentStatus === 'paid' && Number(r.verifiedAmountPaise) <= 0) return false;
      if (f.paymentStatus === 'pending_verification' && !['pending', 'pending_verification', 'authorized'].includes(String(r.paymentStatus))) return false;
      if (f.search && !`${r.transactionId} ${r.retailerName} ${r.orderId} ${r.paymentReference}`.toLowerCase().includes(f.search.toLowerCase())) return false;
      return true;
    });

    const { rows, allRows, pagination } = sortAndPaginate(filteredRows, f, 'paymentDate');
    return {
      reportType,
      title: 'Payment Collection Report',
      titleHi: 'भुगतान वसूली रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'transactionId', label: 'Transaction ID', labelHi: 'लेनदेन आईडी', type: 'text' },
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'orderId', label: 'Order ID', labelHi: 'ऑर्डर आईडी', type: 'text' },
        { key: 'invoiceNumber', label: 'Invoice #', labelHi: 'चालान', type: 'text' },
        { key: 'paymentDate', label: 'Date', labelHi: 'तिथि', type: 'date' },
        { key: 'paymentMethod', label: 'Method', labelHi: 'माध्यम', type: 'status' },
        { key: 'paymentReference', label: 'Reference', labelHi: 'संदर्भ संख्या', type: 'text' },
        { key: 'paymentAmountPaise', label: 'Submitted Amt', labelHi: 'प्रस्तुत राशि', type: 'currency_paise' },
        { key: 'verifiedAmountPaise', label: 'Verified Amt', labelHi: 'सत्यापित राशि', type: 'currency_paise' },
        { key: 'paymentStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
        { key: 'refundAmountPaise', label: 'Refund Amt', labelHi: 'रिफ़ंड', type: 'currency_paise' },
      ],
      summary: {
        totalTransactions: allRows.length,
        confirmedCollectionPaise: allRows.reduce((s, r) => s + Number(r.verifiedAmountPaise), 0),
        pendingVerificationPaise: allRows.filter((r) => ['pending', 'pending_verification', 'authorized'].includes(String(r.paymentStatus))).reduce((s, r) => s + Number(r.paymentAmountPaise), 0),
        failedCount: allRows.filter((r) => ['failed', 'rejected'].includes(String(r.paymentStatus))).length,
        totalRefundedPaise: allRows.reduce((s, r) => s + Number(r.refundAmountPaise), 0),
      },
      analytics: {
        methodDistribution: Array.from(byMethod.entries()).map(([method, verifiedAmountPaise]) => ({ method, verifiedAmountPaise })),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 9: COMMISSION ----------------
  if (reportType === 'commission') {
    const [commTxns, commRevs, settlements, orders] = await Promise.all([
      CommissionTransaction.find({ sellerId: wholesalerId }).sort({ createdAt: -1 }).lean(),
      CommissionReversal.find({ sellerId: wholesalerId }).lean(),
      Settlement.find({ sellerId: wholesalerId }).select('_id settlementRef orderIds').lean(),
      Order.find({ orderType: 'b2b', sellerType: 'wholesaler', sellerId: wholesalerId }).select('_id orderNumber buyerId createdAt').lean(),
    ]);
    const ordMap = new Map(orders.map((o) => [String(o._id), o]));
    const stlByOrder = new Map<string, string>();
    for (const s of settlements) {
      for (const oid of s.orderIds || []) stlByOrder.set(String(oid), s.settlementRef);
    }

    const rawRows: Array<Record<string, unknown>> = [];
    for (const ct of commTxns) {
      if (!inDateWindow((ct as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) continue;
      if (f.commissionStatus && ct.status !== f.commissionStatus) continue;
      const ord = ct.sourceOrderId ? ordMap.get(String(ct.sourceOrderId)) : undefined;
      if (f.retailerId && String(ord?.buyerId || '') !== f.retailerId) continue;
      const m = await ctx.resolveRetailerMeta(ord?.buyerId || ct.retailerId, f);
      rawRows.push({
        _id: String(ct._id),
        orderId: ord?.orderNumber || ct.sourceOrderNumber || '—',
        retailerName: m.businessName,
        grossOrderValuePaise: ct.eligibleBasePaise || 0,
        commissionRule: ct.ruleCode || ct.contractCode || ct.commissionType || 'Standard Tier',
        commissionRateBps: ct.rateBps || 0,
        commissionRatePct: `${((ct.rateBps || 0) / 100).toFixed(2)}%`,
        commissionAmountPaise: ct.netCommissionPaise ?? ct.calculatedCommissionPaise ?? 0,
        applicableCommissionTaxPaise: 0,
        commissionStatus: ct.status,
        calculationDate: ct.eligibilityDate || ct.recognitionDate || (ct as { createdAt?: Date }).createdAt,
        settlementReference: (ct.sourceOrderId && stlByOrder.get(String(ct.sourceOrderId))) || 'Unsettled',
      });
    }

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'calculationDate');
    const grossComm = allRows.reduce((s, r) => s + Number(r.commissionAmountPaise), 0);
    const revTotal = commRevs
      .filter((rv) => inDateWindow((rv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to }))
      .reduce((s, rv) => s + (rv.reversalAmountPaise || 0), 0);

    return {
      reportType,
      title: 'Commission Report',
      titleHi: 'कमीशन रिपोर्ट',
      disclaimer: 'All historical rows preserve the exact commission rate and rule snapshot captured at transaction calculation time.',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'orderId', label: 'Order ID', labelHi: 'ऑर्डर आईडी', type: 'text' },
        { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
        { key: 'grossOrderValuePaise', label: 'Gross Value', labelHi: 'सकल मूल्य', type: 'currency_paise' },
        { key: 'commissionRule', label: 'Rule Applied', labelHi: 'लागू नियम', type: 'text' },
        { key: 'commissionRatePct', label: 'Rate', labelHi: 'दर', type: 'text' },
        { key: 'commissionAmountPaise', label: 'Commission', labelHi: 'कमीशन', type: 'currency_paise' },
        { key: 'applicableCommissionTaxPaise', label: 'Commission GST', labelHi: 'कमीशन जीएसटी', type: 'currency_paise' },
        { key: 'commissionStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
        { key: 'calculationDate', label: 'Calc Date', labelHi: 'गणना तिथि', type: 'date' },
        { key: 'settlementReference', label: 'Settlement Ref', labelHi: 'सेटलमेंट संदर्भ', type: 'text' },
      ],
      summary: {
        entriesCount: allRows.length,
        grossCommissionPaise: grossComm,
        reversedCommissionPaise: revTotal,
        netCommissionPaise: Math.max(0, grossComm - revTotal),
        commissionTaxPaise: allRows.reduce((s, r) => s + Number(r.applicableCommissionTaxPaise), 0),
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 10: SETTLEMENTS ----------------
  if (reportType === 'settlements') {
    const [settlements, payouts, ledgerCount] = await Promise.all([
      Settlement.find({ sellerId: wholesalerId }).sort({ createdAt: -1 }).lean(),
      WholesalePayout.find({ wholesalerId }).sort({ createdAt: -1 }).lean(),
      FinancialLedgerEntry.countDocuments({ sellerId: wholesalerId }),
    ]);

    const payoutByStl = new Map<string, (typeof payouts)[number]>();
    for (const po of payouts) {
      if (po.settlementId) payoutByStl.set(String(po.settlementId), po);
    }

    const rawRows = settlements
      .filter((s) => {
        if (!inDateWindow((s as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) return false;
        if (f.settlementStatus && s.status !== f.settlementStatus) return false;
        return true;
      })
      .map((s) => {
        const po = payoutByStl.get(String(s._id));
        const otherDed = (s.taxDeductionPaise || 0) + (s.otherDeductionsPaise || 0);
        const computedNet = Math.max(0, (s.grossPaise || 0) - (s.platformFeePaise || 0) - (s.commissionTaxPaise || 0) - otherDed - (s.refundDeductionPaise || 0));
        return {
          _id: String(s._id),
          settlementId: s.settlementRef,
          settlementPeriod: s.periodEnd ? `${istDayKey(s.periodStart)} to ${istDayKey(s.periodEnd)}` : istDayKey((s as { createdAt?: Date }).createdAt),
          grossAmountPaise: s.grossPaise || 0,
          platformCommissionPaise: s.platformFeePaise || 0,
          applicableTaxesPaise: s.commissionTaxPaise || 0,
          otherDeductionsPaise: otherDed,
          refundAdjustmentsPaise: s.refundDeductionPaise || 0,
          netPayablePaise: s.netPayablePaise ?? computedNet,
          settlementStatus: po?.status || s.status,
          payoutDate: po?.completedAt || s.settledAt || null,
          bankReference: po?.payoutId || '—',
          utrNumber: po?.utrNumber || s.utrNumber || '—',
          isConfirmed: po?.status === 'completed' || ['settled', 'reconciled'].includes(s.status),
        };
      });

    const { rows, allRows, pagination } = sortAndPaginate(rawRows, f, 'payoutDate');
    return {
      reportType,
      title: 'Settlement & Payout Report',
      titleHi: 'सेटलमेंट और पेआउट रिपोर्ट',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'settlementId', label: 'Settlement ID', labelHi: 'सेटलमेंट आईडी', type: 'text' },
        { key: 'settlementPeriod', label: 'Period', labelHi: 'अवधि', type: 'text' },
        { key: 'grossAmountPaise', label: 'Gross Amount', labelHi: 'सकल राशि', type: 'currency_paise' },
        { key: 'platformCommissionPaise', label: 'Commission', labelHi: 'कमीशन', type: 'currency_paise' },
        { key: 'applicableTaxesPaise', label: 'Taxes', labelHi: 'कर', type: 'currency_paise' },
        { key: 'otherDeductionsPaise', label: 'TDS / Deductions', labelHi: 'कटौती', type: 'currency_paise' },
        { key: 'refundAdjustmentsPaise', label: 'Refund Adj', labelHi: 'रिफ़ंड समायोजन', type: 'currency_paise' },
        { key: 'netPayablePaise', label: 'Net Payable', labelHi: 'शुद्ध देय', type: 'currency_paise' },
        { key: 'settlementStatus', label: 'Status', labelHi: 'स्थिति', type: 'status' },
        { key: 'payoutDate', label: 'Payout Date', labelHi: 'पेआउट तिथि', type: 'date' },
        { key: 'bankReference', label: 'Bank / Payout Ref', labelHi: 'बैंक संदर्भ', type: 'text' },
        { key: 'utrNumber', label: 'UTR Number', labelHi: 'UTR नंबर', type: 'text' },
      ],
      summary: {
        totalBatches: allRows.length,
        confirmedCompletedPayoutsPaise: allRows.filter((r) => r.isConfirmed).reduce((s, r) => s + Number(r.netPayablePaise), 0),
        pendingSettlementsPaise: allRows.filter((r) => !r.isConfirmed).reduce((s, r) => s + Number(r.netPayablePaise), 0),
        ledgerEntriesCount: ledgerCount,
      },
      rows,
      pagination,
    };
  }

  // ---------------- REPORT 11: GST REPORTS ----------------
  const sub = f.subReport || 'sales_register';
  const finSnap = await computeWholesalerFinanceSnapshot(wholesalerId, {
    range: f.range,
    from: f.from ? f.from.toISOString() : undefined,
    to: f.to ? f.to.toISOString() : undefined,
  });

  const relevantDocs = ctx.invoices.filter((inv) => {
    if (inv.paymentStatus === 'cancelled') return false;
    if (inv.approvalStatus === 'rejected') return false;
    if (!inDateWindow((inv as { createdAt?: Date }).createdAt, { start: f.from, end: f.to })) return false;
    if (f.retailerId && String(inv.buyerId) !== f.retailerId) return false;
    if (sub === 'credit_notes') return inv.documentType === 'credit_note';
    if (sub === 'debit_notes') return inv.documentType === 'debit_note';
    return inv.documentType === 'tax_invoice';
  });

  if (sub === 'hsn_summary' || sub === 'tax_rate_wise' || sub === 'place_of_supply') {
    const aggMap = new Map<string, Record<string, unknown>>();
    for (const inv of relevantDocs) {
      if (sub === 'place_of_supply') {
        const pos = inv.placeOfSupply || inv.buyerTaxInfo?.state || 'Unknown';
        const cur = aggMap.get(pos) || {
          _id: pos,
          groupKey: pos,
          invoicesCount: 0,
          taxableValuePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
          cessPaise: 0,
          totalInvoiceValuePaise: 0,
        };
        cur.invoicesCount = Number(cur.invoicesCount) + 1;
        cur.taxableValuePaise = Number(cur.taxableValuePaise) + (inv.subtotalPaise || 0) - (inv.discountPaise || 0);
        cur.cgstPaise = Number(cur.cgstPaise) + (inv.cgstPaise || 0);
        cur.sgstPaise = Number(cur.sgstPaise) + (inv.sgstPaise || 0);
        cur.igstPaise = Number(cur.igstPaise) + (inv.igstPaise || 0);
        cur.cessPaise = Number(cur.cessPaise) + (inv.cessPaise || 0);
        cur.totalInvoiceValuePaise = Number(cur.totalInvoiceValuePaise) + (inv.totalPaise || 0);
        aggMap.set(pos, cur);
        continue;
      }
      for (const it of inv.items || []) {
        const k = sub === 'hsn_summary' ? it.hsnCode || 'UNSPECIFIED' : `${((it.gstBps || 0) / 100).toFixed(2)}%`;
        const cur = aggMap.get(k) || {
          _id: k,
          groupKey: k,
          invoicesCount: 0,
          taxableValuePaise: 0,
          cgstPaise: 0,
          sgstPaise: 0,
          igstPaise: 0,
          cessPaise: 0,
          totalInvoiceValuePaise: 0,
        };
        cur.invoicesCount = Number(cur.invoicesCount) + 1;
        cur.taxableValuePaise = Number(cur.taxableValuePaise) + (it.taxablePaise || 0);
        cur.cgstPaise = Number(cur.cgstPaise) + (it.cgstPaise || 0);
        cur.sgstPaise = Number(cur.sgstPaise) + (it.sgstPaise || 0);
        cur.igstPaise = Number(cur.igstPaise) + (it.igstPaise || 0);
        cur.cessPaise = Number(cur.cessPaise) + (it.cessPaise || 0);
        cur.totalInvoiceValuePaise = Number(cur.totalInvoiceValuePaise) + (it.lineTotalPaise || 0);
        aggMap.set(k, cur);
      }
    }
    const { rows, allRows, pagination } = sortAndPaginate(Array.from(aggMap.values()), f, 'totalInvoiceValuePaise');
    return {
      reportType,
      title: sub === 'hsn_summary' ? 'HSN / SAC GST Summary' : sub === 'place_of_supply' ? 'Place-of-Supply GST Summary' : 'Tax Rate-Wise GST Summary',
      titleHi: 'जीएसटी सारांश रिपोर्ट',
      disclaimer: 'Generated from saved historical invoice tax snapshots for internal review and reconciliation; not an official GST portal filing.',
      generatedAt,
      appliedFiltersSummary,
      columns: [
        { key: 'groupKey', label: sub === 'hsn_summary' ? 'HSN / SAC' : sub === 'place_of_supply' ? 'Place of Supply' : 'GST Rate', labelHi: 'समूह', type: 'text' },
        { key: 'invoicesCount', label: 'Line / Doc Count', labelHi: 'संख्या', type: 'number' },
        { key: 'taxableValuePaise', label: 'Taxable Value', labelHi: 'कर योग्य मूल्य', type: 'currency_paise' },
        { key: 'cgstPaise', label: 'CGST', labelHi: 'CGST', type: 'currency_paise' },
        { key: 'sgstPaise', label: 'SGST', labelHi: 'SGST', type: 'currency_paise' },
        { key: 'igstPaise', label: 'IGST', labelHi: 'IGST', type: 'currency_paise' },
        { key: 'cessPaise', label: 'Cess', labelHi: 'सेस', type: 'currency_paise' },
        { key: 'totalInvoiceValuePaise', label: 'Total Value', labelHi: 'कुल मूल्य', type: 'currency_paise' },
      ],
      summary: {
        groupsCount: allRows.length,
        taxableValuePaise: allRows.reduce((s, r) => s + Number(r.taxableValuePaise), 0),
        cgstPaise: allRows.reduce((s, r) => s + Number(r.cgstPaise), 0),
        sgstPaise: allRows.reduce((s, r) => s + Number(r.sgstPaise), 0),
        igstPaise: allRows.reduce((s, r) => s + Number(r.igstPaise), 0),
        commissionGstExcludedFromSalesTaxPaise: finSnap.kpis.commissionTaxPaise,
      },
      rows,
      pagination,
    };
  }

  const rawGstRows = relevantDocs.map((inv) => {
    const hsnCodes = Array.from(new Set((inv.items || []).map((i) => i.hsnCode).filter(Boolean))).join(', ') || '—';
    const avgRatePct =
      inv.items && inv.items.length > 0
        ? `${((inv.items.reduce((s, i) => s + (i.gstBps || 0), 0) / inv.items.length) / 100).toFixed(2)}%`
        : '0.00%';
    return {
      _id: String(inv._id),
      documentType: inv.documentType,
      invoiceNumber: inv.invoiceNumber,
      invoiceDate: (inv as { createdAt?: Date }).createdAt,
      retailerName: inv.buyerTaxInfo?.name || 'Retailer',
      retailerGstin: maskGstin(inv.buyerTaxInfo?.gstin || 'Unregistered', f.maskPii),
      placeOfSupply: inv.placeOfSupply || inv.buyerTaxInfo?.state || '—',
      hsnSac: hsnCodes,
      taxableValuePaise: Math.max(0, (inv.subtotalPaise || 0) - (inv.discountPaise || 0)),
      gstRate: avgRatePct,
      cgstPaise: inv.cgstPaise || 0,
      sgstPaise: inv.sgstPaise || 0,
      igstPaise: inv.igstPaise || 0,
      cessPaise: inv.cessPaise || 0,
      totalInvoiceValuePaise: inv.totalPaise || 0,
      taxClassification: inv.taxClassification || 'taxable',
    };
  });

  const { rows, allRows, pagination } = sortAndPaginate(rawGstRows, f, 'invoiceDate');
  return {
    reportType,
    title: 'GST Tax Register & Reconciliation Report',
    titleHi: 'जीएसटी कर रजिस्टर रिपोर्ट',
    disclaimer: 'Prepared from immutable invoice tax snapshots for internal review and reconciliation; not a statutory GST return filing.',
    generatedAt,
    appliedFiltersSummary,
    columns: [
      { key: 'invoiceNumber', label: 'Document #', labelHi: 'दस्तावेज़ संख्या', type: 'text' },
      { key: 'invoiceDate', label: 'Date', labelHi: 'तिथि', type: 'date' },
      { key: 'retailerName', label: 'Retailer', labelHi: 'खुदरा विक्रेता', type: 'text' },
      { key: 'retailerGstin', label: 'Retailer GSTIN', labelHi: 'खुदरा GSTIN', type: 'text' },
      { key: 'placeOfSupply', label: 'Place of Supply', labelHi: 'आपूर्ति स्थान', type: 'text' },
      { key: 'hsnSac', label: 'HSN / SAC', labelHi: 'HSN / SAC', type: 'text' },
      { key: 'taxableValuePaise', label: 'Taxable Value', labelHi: 'कर योग्य मूल्य', type: 'currency_paise' },
      { key: 'gstRate', label: 'GST Rate', labelHi: 'कर दर', type: 'text' },
      { key: 'cgstPaise', label: 'CGST', labelHi: 'CGST', type: 'currency_paise' },
      { key: 'sgstPaise', label: 'SGST', labelHi: 'SGST', type: 'currency_paise' },
      { key: 'igstPaise', label: 'IGST', labelHi: 'IGST', type: 'currency_paise' },
      { key: 'cessPaise', label: 'Cess', labelHi: 'सेस', type: 'currency_paise' },
      { key: 'totalInvoiceValuePaise', label: 'Total Value', labelHi: 'कुल मूल्य', type: 'currency_paise' },
    ],
    summary: {
      documentsCount: allRows.length,
      taxableValuePaise: allRows.reduce((s, r) => s + Number(r.taxableValuePaise), 0),
      cgstPaise: allRows.reduce((s, r) => s + Number(r.cgstPaise), 0),
      sgstPaise: allRows.reduce((s, r) => s + Number(r.sgstPaise), 0),
      igstPaise: allRows.reduce((s, r) => s + Number(r.igstPaise), 0),
      cessPaise: allRows.reduce((s, r) => s + Number(r.cessPaise), 0),
      commissionGstSeparatePaise: finSnap.kpis.commissionTaxPaise,
    },
    rows,
    pagination,
  };
}

// ============================================================================
// 3. CUSTOM REPORT EXECUTOR (Whitelisted Columns, Tenant-Scoped)
// ============================================================================
export async function runCustomWholesalerReport(params: {
  wholesalerId: Types.ObjectId;
  reportType: WholesaleReportType;
  selectedFields: string[];
  filters: Record<string, unknown>;
  groupBy?: string;
  sortBy?: string;
  sortDir?: 'asc' | 'desc';
  maskPii?: boolean;
}) {
  const f = parseWholesaleReportFilters(
    { ...params.filters, sortBy: params.sortBy, sortDir: params.sortDir, limit: 200 },
    { maskPii: params.maskPii }
  );
  const full = await generateWholesaleReport(params.wholesalerId, params.reportType, f);
  const allowedKeys = new Set(full.columns.map((c) => c.key));
  const pickedCols = params.selectedFields.length > 0
    ? full.columns.filter((c) => params.selectedFields.includes(c.key) && allowedKeys.has(c.key))
    : full.columns;

  if (pickedCols.length === 0) {
    throw new AppError(400, 'Select at least one valid report column', 'INVALID_CUSTOM_COLUMNS');
  }

  let groupedRows: Array<Record<string, unknown>> | undefined;
  if (params.groupBy && params.groupBy !== 'none' && allowedKeys.has(params.groupBy)) {
    const gMap = new Map<string, Record<string, unknown>>();
    for (const r of full.rows) {
      const gk = String(r[params.groupBy] ?? 'Other');
      const cur = gMap.get(gk) || { [params.groupBy]: gk, count: 0 };
      cur.count = Number(cur.count) + 1;
      for (const col of pickedCols) {
        if (col.type === 'currency_paise' || col.type === 'number') {
          cur[col.key] = Number(cur[col.key] || 0) + Number(r[col.key] || 0);
        }
      }
      gMap.set(gk, cur);
    }
    groupedRows = Array.from(gMap.values());
  }

  return {
    ...full,
    columns: pickedCols,
    groupedRows,
  };
}

// ============================================================================
// 4. ASYNC & DIRECT FILE EXPORT ENGINE (PDF, CSV, XLSX) + RETENTION
// ============================================================================
function formatCellForExport(val: unknown, type?: WholesaleReportColumn['type']): string | number {
  if (val === undefined || val === null) return '';
  if (type === 'currency_paise') return Number(((Number(val) || 0) / 100).toFixed(2));
  if (type === 'number') return Number(val) || 0;
  if (type === 'date') {
    const dt = new Date(String(val));
    return Number.isNaN(dt.getTime()) ? '' : dt.toISOString().slice(0, 10);
  }
  return String(val);
}

export async function createAndExecuteWholesalerExport(params: {
  wholesalerId: Types.ObjectId;
  reportType: WholesaleReportType;
  format: 'pdf' | 'csv' | 'xlsx';
  language?: 'en' | 'hi';
  filters: Record<string, unknown>;
  actorId: Types.ObjectId;
  actorName: string;
  maskPii?: boolean;
}) {
  const settings = await getOrCreateWholesalerReportSettings(params.wholesalerId);
  const ws = await Wholesaler.findById(params.wholesalerId).select('companyName gstin ownerId').lean();
  const exportRef = generateRef('WEXP');
  const retentionDays = settings.exportRetentionDays || 7;
  const expiresAt = new Date(Date.now() + retentionDays * 86400_000);
  const downloadToken = generateRef('DLT');

  const job = await ReportExportJob.create({
    exportRef,
    wholesalerId: params.wholesalerId,
    reportKey: params.reportType,
    reportName: `Wholesaler ${params.reportType.replace(/_/g, ' ')}`,
    category: params.reportType,
    format: params.format,
    language: params.language || 'en',
    filters: params.filters,
    requestedBy: params.actorId,
    requestedByName: params.actorName,
    status: 'processing',
    expiresAt,
    downloadToken,
  });

  try {
    const f = parseWholesaleReportFilters(
      { ...params.filters, page: 1, limit: Math.min(2000, settings.maxExportRows || 10000) },
      { maskPii: params.maskPii }
    );
    const data = await generateWholesaleReport(params.wholesalerId, params.reportType, { ...f, limit: settings.maxExportRows || 10000 });
    const isHi = params.language === 'hi';
    const headers = data.columns.map((c) => (isHi ? c.labelHi : c.label));
    const exportRows = data.rows.map((r) => data.columns.map((c) => formatCellForExport(r[c.key], c.type)));
    const summaryEntries: Array<[string, string | number]> = Object.entries(data.summary)
      .filter(([, v]) => typeof v !== 'object')
      .slice(0, 10)
      .map(([k, v]) => [k, k.endsWith('Paise') ? `INR ${(Number(v || 0) / 100).toFixed(2)}` : String(v)]);

    let buf: Buffer;
    if (params.format === 'pdf') {
      buf = buildPdfBuffer({
        title: `${isHi ? data.titleHi : data.title}`,
        platformName: `${ws?.companyName || 'RasahanHub Wholesaler'}${ws?.gstin ? ` (GSTIN: ${ws.gstin})` : ''}`,
        category: params.reportType.toUpperCase(),
        dateRangeLabel: f.dateLabel,
        appliedFiltersLabel: data.appliedFiltersSummary,
        generatedAt: data.generatedAt,
        summaryItems: summaryEntries,
        headers,
        rows: exportRows,
      });
    } else if (params.format === 'xlsx') {
      buf = buildXlsxBuffer({
        title: `${ws?.companyName || 'Wholesaler'} - ${data.title}`,
        summaryRows: [
          ['Company', ws?.companyName || ''],
          ['Report', data.title],
          ['Generated At', data.generatedAt],
          ['Applied Filters', data.appliedFiltersSummary],
          ...summaryEntries,
        ],
        headers,
        rows: exportRows,
      });
    } else {
      buf = buildCsvBuffer(headers, exportRows);
    }

    await fs.mkdir(WHOLESALER_REPORTS_DIR, { recursive: true });
    const fileName = `rashanhub-${params.reportType}-${exportRef}.${params.format}`;
    const filePath = path.join(WHOLESALER_REPORTS_DIR, fileName);
    await fs.writeFile(filePath, buf);

    job.status = 'completed';
    job.completedAt = new Date();
    job.rowCount = exportRows.length;
    job.fileSizeBytes = buf.byteLength;
    job.fileName = fileName;
    job.filePath = filePath;
    await job.save();

    await ReportAuditLog.create({
      wholesalerId: params.wholesalerId,
      action: 'EXPORT_COMPLETED',
      reportKey: params.reportType,
      format: params.format,
      filters: params.filters,
      actorId: params.actorId,
      actorName: params.actorName,
      rowCount: exportRows.length,
      summary: `Exported ${exportRows.length} rows (${params.format}) -> ${fileName}`,
    });

    await publishDomainEvent({
      eventType: 'reports.export.completed',
      aggregateType: 'ReportExportJob',
      aggregateId: String(job._id),
      payload: { wholesalerId: String(params.wholesalerId), exportRef, reportType: params.reportType, format: params.format },
    });

    return { job: job.toObject(), buffer: buf, fileName };
  } catch (err) {
    job.status = 'failed';
    job.failureReason = err instanceof Error ? err.message : 'Export generation failed';
    await job.save();

    await publishDomainEvent({
      eventType: 'reports.export.failed',
      aggregateType: 'ReportExportJob',
      aggregateId: String(job._id),
      payload: { wholesalerId: String(params.wholesalerId), exportRef, reason: job.failureReason },
    });
    throw err;
  }
}

export function computeNextRunDate(cadence: string, deliveryTime = '08:00'): Date {
  const [hhStr, mmStr] = deliveryTime.split(':');
  const hh = Math.min(23, Math.max(0, Number(hhStr) || 8));
  const mm = Math.min(59, Math.max(0, Number(mmStr) || 0));
  const next = new Date();
  if (cadence === 'daily') next.setDate(next.getDate() + 1);
  else if (cadence === 'weekly') next.setDate(next.getDate() + 7);
  else if (cadence === 'monthly') next.setMonth(next.getMonth() + 1);
  else if (cadence === 'financial_year') {
    const fyEndYear = next.getMonth() >= 3 ? next.getFullYear() + 1 : next.getFullYear();
    next.setFullYear(fyEndYear, 3, 1);
  } else next.setDate(next.getDate() + 1);
  next.setHours(hh, mm, 0, 0);
  return next;
}

export async function executeWholesalerScheduledReport(scheduleId: string, actorId?: Types.ObjectId, actorName = 'Scheduler') {
  const sched = await ScheduledReport.findById(scheduleId);
  if (!sched || !sched.wholesalerId) throw new AppError(404, 'Scheduled report not found', 'NOT_FOUND');

  try {
    const ws = await Wholesaler.findById(sched.wholesalerId).select('ownerId companyName').lean();
    const { job } = await createAndExecuteWholesalerExport({
      wholesalerId: sched.wholesalerId,
      reportType: sched.reportKey as WholesaleReportType,
      format: sched.format as 'pdf' | 'csv' | 'xlsx',
      filters: (sched.filters as Record<string, unknown>) || {},
      actorId: actorId || (sched.createdBy as Types.ObjectId),
      actorName,
    });

    const recipientIds = Array.from(
      new Set([...(sched.recipientUserIds || []).map(String), ws?.ownerId ? String(ws.ownerId) : ''].filter(Boolean))
    );
    for (const uid of recipientIds) {
      await notificationService.dispatch({
        userId: uid,
        event: 'SCHEDULED_REPORT_EXECUTED',
        title: `Scheduled Report Ready: ${sched.name}`,
        message: `${sched.reportKey} (${sched.format.toUpperCase()}) generated with ${job.rowCount} rows.`,
        metadata: { exportId: String(job._id), actionUrl: '/reports/exports' },
      });
    }

    sched.lastRunAt = new Date();
    sched.nextRunAt = computeNextRunDate(sched.cadence, sched.deliveryTime);
    sched.lastDeliveryStatus = 'delivered';
    sched.lastError = '';
    sched.executionHistory.push({
      runAt: new Date(),
      status: 'delivered',
      rowCount: job.rowCount,
      deliveredCount: recipientIds.length,
      exportJobId: job._id as Types.ObjectId,
    });
    await sched.save();

    await publishDomainEvent({
      eventType: 'SCHEDULED_REPORT_EXECUTED',
      aggregateType: 'ScheduledReport',
      aggregateId: String(sched._id),
      payload: { wholesalerId: String(sched.wholesalerId), exportId: String(job._id), rowCount: job.rowCount },
    });

    return { schedule: sched.toObject(), exportJob: job };
  } catch (err) {
    sched.lastRunAt = new Date();
    sched.lastDeliveryStatus = 'failed';
    sched.lastError = err instanceof Error ? err.message : 'Scheduled execution failed';
    sched.executionHistory.push({
      runAt: new Date(),
      status: 'failed',
      rowCount: 0,
      deliveredCount: 0,
      error: sched.lastError,
    });
    await sched.save();
    throw err;
  }
}

export async function processDueWholesalerScheduledReports() {
  const now = new Date();
  const due = await ScheduledReport.find({
    wholesalerId: { $exists: true, $ne: null },
    isEnabled: true,
    nextRunAt: { $lte: now },
  })
    .select('_id createdBy')
    .limit(20)
    .lean();

  let executed = 0;
  for (const s of due) {
    try {
      await executeWholesalerScheduledReport(String(s._id), s.createdBy as Types.ObjectId, 'System Scheduler');
      executed += 1;
    } catch {
      // Failure persisted in executionHistory
    }
  }
  return executed;
}

// ============================================================================
// 5. RECORD DRILL-DOWN TRACING
// ============================================================================
export async function getWholesaleReportDrilldown(params: {
  wholesalerId: Types.ObjectId;
  targetType: 'order' | 'retailer' | 'product' | 'invoice' | 'settlement' | 'credit';
  targetId: string;
}) {
  const { wholesalerId, targetType, targetId } = params;
  if (targetType === 'order') {
    const query = Types.ObjectId.isValid(targetId)
      ? { _id: targetId, sellerType: 'wholesaler', sellerId: wholesalerId }
      : { orderNumber: targetId, sellerType: 'wholesaler', sellerId: wholesalerId };
    const order = await Order.findOne(query).lean();
    if (!order) throw new AppError(404, 'Order not found for this wholesaler', 'NOT_FOUND');
    const [invoices, dispatches, payments, commTxns] = await Promise.all([
      WholesaleInvoice.find({ wholesalerId, orderId: order._id }).lean(),
      WholesaleDispatch.find({ wholesalerId, orderId: order._id }).lean(),
      Payment.find({ orderId: order._id }).lean(),
      CommissionTransaction.find({ sellerId: wholesalerId, sourceOrderId: order._id }).lean(),
    ]);
    return { targetType, order, invoices, dispatches, payments, commissionTransactions: commTxns };
  }
  if (targetType === 'retailer') {
    if (!Types.ObjectId.isValid(targetId)) throw new AppError(400, 'Invalid retailerId', 'INVALID_ID');
    const [rel, orders, creditAcc, creditTxns, invoices] = await Promise.all([
      RetailerRelationship.findOne({ wholesalerId, buyerId: targetId }).lean(),
      Order.find({ orderType: 'b2b', sellerType: 'wholesaler', sellerId: wholesalerId, buyerId: targetId }).sort({ createdAt: -1 }).limit(25).lean(),
      SupplierCreditAccount.findOne({ wholesalerId, buyerId: targetId }).lean(),
      SupplierCreditTransaction.find({ wholesalerId, buyerId: targetId }).sort({ createdAt: -1 }).limit(25).lean(),
      WholesaleInvoice.find({ wholesalerId, buyerId: targetId }).sort({ createdAt: -1 }).limit(25).lean(),
    ]);
    return { targetType, relationship: rel, orders, creditAccount: creditAcc, creditTransactions: creditTxns, invoices };
  }
  if (targetType === 'product') {
    if (!Types.ObjectId.isValid(targetId)) throw new AppError(400, 'Invalid productId', 'INVALID_ID');
    const [product, inventory, batches, recentOrders, movements] = await Promise.all([
      Product.findOne({ _id: targetId, sellerType: 'wholesaler', sellerId: wholesalerId }).lean(),
      Inventory.findOne({ productId: targetId, sellerType: 'wholesaler', sellerId: wholesalerId }).lean(),
      InventoryBatch.find({ productId: targetId, wholesalerId }).lean(),
      Order.find({ orderType: 'b2b', sellerType: 'wholesaler', sellerId: wholesalerId, 'items.productId': targetId }).sort({ createdAt: -1 }).limit(20).select('orderNumber status paymentStatus totalPaise createdAt').lean(),
      StockMovement.find({ productId: targetId, sellerId: wholesalerId }).sort({ createdAt: -1 }).limit(25).lean(),
    ]);
    return { targetType, product, inventory, batches, recentOrders, movements };
  }
  if (targetType === 'settlement') {
    const query = Types.ObjectId.isValid(targetId)
      ? { _id: targetId, sellerId: wholesalerId }
      : { settlementRef: targetId, sellerId: wholesalerId };
    const settlement = await Settlement.findOne(query).lean();
    if (!settlement) throw new AppError(404, 'Settlement not found', 'NOT_FOUND');
    const [payouts, orders] = await Promise.all([
      WholesalePayout.find({ wholesalerId, settlementId: settlement._id }).lean(),
      Order.find({ _id: { $in: settlement.orderIds || [] }, sellerId: wholesalerId }).select('orderNumber status paymentStatus totalPaise createdAt').lean(),
    ]);
    return { targetType, settlement, payouts, orders };
  }
  if (targetType === 'credit') {
    const accQuery = Types.ObjectId.isValid(targetId)
      ? { $or: [{ _id: targetId }, { buyerId: targetId }], wholesalerId }
      : { wholesalerId };
    const account = await SupplierCreditAccount.findOne(accQuery).lean();
    if (!account) throw new AppError(404, 'Credit account not found', 'NOT_FOUND');
    const txns = await SupplierCreditTransaction.find({ wholesalerId, accountId: account._id }).sort({ createdAt: -1 }).limit(40).lean();
    return { targetType, account, transactions: txns };
  }
  const invQuery = Types.ObjectId.isValid(targetId)
    ? { _id: targetId, wholesalerId }
    : { invoiceNumber: targetId, wholesalerId };
  const invoice = await WholesaleInvoice.findOne(invQuery).lean();
  if (!invoice) throw new AppError(404, 'Invoice not found', 'NOT_FOUND');
  const notes = await WholesaleInvoice.find({ wholesalerId, originalInvoiceId: invoice._id }).lean();
  return { targetType, invoice, linkedNotes: notes };
}
