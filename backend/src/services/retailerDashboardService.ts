import { Types } from 'mongoose';
import { Shop } from '../models/Business.js';
import { Category, Inventory, Product } from '../models/Catalog.js';
import { CommissionHold, CommissionTransaction } from '../models/CommissionManagement.js';
import { DomainEventOutbox } from '../models/Enterprise.js';
import {
  Payment,
  Refund,
  Settlement,
  ShopkeeperCreditAccount,
  ShopkeeperCreditTransaction,
  ShopkeeperRepaymentObligation,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { CodCollectionRecord, PayableRecord } from '../models/FinanceAccounting.js';
import { B2BDispute, Order, OrderReturn, PosBill } from '../models/Orders.js';
import { RetailerB2BPurchaseReceipt, RetailerStaffAuditLog, RetailerStaffMember } from '../models/RetailerErp.js';
import { AppError } from '../utils/errors.js';
import { DomainEventType, internalEventBus, publishDomainEvent } from './events.js';
import { SHOPKEEPER_ORDER_TRANSITIONS } from './orderTrackingService.js';

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const IST_TZ = '+05:30';

export type RetailerDatePreset =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'last_30_days'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'last_year'
  | 'custom';

export interface RetailerShopAccessContext {
  shop: {
    _id: Types.ObjectId;
    ownerId: Types.ObjectId;
    name: string;
    retailerCode?: string;
    city?: string;
    pincode?: string;
  };
  isOwner: boolean;
  roleCode: string;
  permissions: string[];
}

interface ParsedDashboardFilters {
  preset: RetailerDatePreset;
  from: Date;
  to: Date;
  prevFrom: Date;
  prevTo: Date;
  timezone: string;
  orderType: 'all' | 'online' | 'pos';
  paymentMethod: string;
  orderStatus: string;
  categoryId: string;
}

// Short-lived in-memory cache ONLY for historical chart breakdowns; invalidated immediately by domain events.
// Authoritative balances / live counts are always read directly or bypassed with fresh=1.
const chartCache = new Map<string, { expiresAt: number; payload: unknown }>();
const CHART_CACHE_TTL_MS = 10_000;

let busHooked = false;
function ensureCacheInvalidationHook() {
  if (busHooked) return;
  busHooked = true;
  const originalEmit = internalEventBus.emit.bind(internalEventBus);
  internalEventBus.emit = function (eventName: string | symbol, ...args: unknown[]) {
    if (chartCache.size > 0) {
      const payload = (args[0] as { payload?: Record<string, unknown> } | undefined)?.payload;
      const targetShopId = payload?.shopId ? String(payload.shopId) : null;
      if (targetShopId) {
        for (const k of chartCache.keys()) {
          if (k.startsWith(`${targetShopId}:`)) chartCache.delete(k);
        }
      } else {
        chartCache.clear();
      }
    }
    return originalEmit(eventName, ...args);
  };
}
ensureCacheInvalidationHook();

export function invalidateRetailerDashboardCache(shopId?: string) {
  if (!shopId) {
    chartCache.clear();
    return;
  }
  for (const k of chartCache.keys()) {
    if (k.startsWith(`${shopId}:`)) chartCache.delete(k);
  }
}

export async function getShopTenantUserIds(shopId: Types.ObjectId | string, ownerId?: Types.ObjectId | string): Promise<string[]> {
  const sId = new Types.ObjectId(String(shopId));
  const ids = new Set<string>();
  if (ownerId) {
    ids.add(String(ownerId));
  } else {
    const shop = await Shop.findById(sId).select('ownerId').lean();
    if (shop?.ownerId) ids.add(String(shop.ownerId));
  }
  const staff = await RetailerStaffMember.find({ shopId: sId, status: 'active' }).select('userId').lean();
  for (const s of staff) ids.add(String(s.userId));
  return [...ids];
}

export async function emitRetailerDashboardEvent(params: {
  shopId: Types.ObjectId | string;
  ownerId?: Types.ObjectId | string;
  eventType: DomainEventType;
  aggregateType: string;
  aggregateId: string;
  payload?: Record<string, unknown>;
  extraUserIds?: string[];
}) {
  const tenantIds = await getShopTenantUserIds(params.shopId, params.ownerId);
  const allTargets = Array.from(new Set([...tenantIds, ...(params.extraUserIds || [])]));
  invalidateRetailerDashboardCache(String(params.shopId));
  await publishDomainEvent({
    eventType: params.eventType,
    aggregateType: params.aggregateType,
    aggregateId: params.aggregateId,
    payload: { shopId: String(params.shopId), ...(params.payload || {}) },
    targetRoles: ['super_admin'],
    targetUserIds: allTargets,
  });
}

function getIstParts(d: Date) {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(),
    day: ist.getUTCDate(),
    dayStr: ist.toISOString().slice(0, 10),
    monthStr: ist.toISOString().slice(0, 7),
  };
}

function istStartOfDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 0, 0, 0, 0) - IST_OFFSET_MS);
}

function istEndOfDay(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day, 23, 59, 59, 999) - IST_OFFSET_MS);
}

function parseYmdIstBoundary(raw: string, endOfDay: boolean): Date {
  const trimmed = raw.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (match) {
    const y = Number(match[1]);
    const m = Number(match[2]) - 1;
    const d = Number(match[3]);
    const check = new Date(Date.UTC(y, m, d));
    if (check.getUTCFullYear() !== y || check.getUTCMonth() !== m || check.getUTCDate() !== d) {
      throw new AppError(400, 'Invalid calendar date', 'INVALID_DATE_RANGE');
    }
    return endOfDay ? istEndOfDay(y, m, d) : istStartOfDay(y, m, d);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, 'Invalid date filter format', 'INVALID_DATE_RANGE');
  }
  const parts = getIstParts(parsed);
  return endOfDay ? istEndOfDay(parts.year, parts.month, parts.day) : istStartOfDay(parts.year, parts.month, parts.day);
}

export function computeRetailerDateWindow(query: Record<string, unknown>): ParsedDashboardFilters {
  const rawPreset = String(query.preset || query.range || 'last_30_days').toLowerCase();
  const aliasMap: Record<string, RetailerDatePreset> = {
    today: 'today',
    yesterday: 'yesterday',
    '7d': 'last_7_days',
    last_7_days: 'last_7_days',
    '30d': 'last_30_days',
    last_30_days: 'last_30_days',
    this_month: 'this_month',
    last_month: 'last_month',
    this_year: 'this_year',
    last_year: 'last_year',
    custom: 'custom',
  };
  if (!aliasMap[rawPreset]) {
    throw new AppError(400, `Unsupported date preset "${rawPreset}"`, 'INVALID_DATE_RANGE');
  }
  const preset = aliasMap[rawPreset];
  const now = new Date();
  const todayIst = getIstParts(now);

  let from: Date;
  let to: Date = istEndOfDay(todayIst.year, todayIst.month, todayIst.day);

  if (preset === 'today') {
    from = istStartOfDay(todayIst.year, todayIst.month, todayIst.day);
  } else if (preset === 'yesterday') {
    const y = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 1));
    from = istStartOfDay(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate());
    to = istEndOfDay(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate());
  } else if (preset === 'last_7_days') {
    const s = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 6));
    from = istStartOfDay(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  } else if (preset === 'last_30_days') {
    const s = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 29));
    from = istStartOfDay(s.getUTCFullYear(), s.getUTCMonth(), s.getUTCDate());
  } else if (preset === 'this_month') {
    from = istStartOfDay(todayIst.year, todayIst.month, 1);
  } else if (preset === 'last_month') {
    const firstPrev = new Date(Date.UTC(todayIst.year, todayIst.month - 1, 1));
    const lastPrev = new Date(Date.UTC(todayIst.year, todayIst.month, 0));
    from = istStartOfDay(firstPrev.getUTCFullYear(), firstPrev.getUTCMonth(), firstPrev.getUTCDate());
    to = istEndOfDay(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), lastPrev.getUTCDate());
  } else if (preset === 'this_year') {
    from = istStartOfDay(todayIst.year, 0, 1);
  } else if (preset === 'last_year') {
    from = istStartOfDay(todayIst.year - 1, 0, 1);
    to = istEndOfDay(todayIst.year - 1, 11, 31);
  } else {
    if (!query.from || !query.to) {
      throw new AppError(400, 'Both "from" and "to" dates are required for custom range', 'INVALID_DATE_RANGE');
    }
    from = parseYmdIstBoundary(String(query.from), false);
    to = parseYmdIstBoundary(String(query.to), true);
    if (from.getTime() > to.getTime()) {
      throw new AppError(400, '"from" date cannot be after "to" date', 'INVALID_DATE_RANGE');
    }
    if (to.getTime() - from.getTime() > 732 * 86400_000) {
      throw new AppError(400, 'Custom date range cannot exceed 2 years', 'INVALID_DATE_RANGE');
    }
  }

  const durationMs = Math.max(86400_000, to.getTime() - from.getTime() + 1);
  const prevTo = new Date(from.getTime() - 1);
  const prevFrom = new Date(prevTo.getTime() - durationMs + 1);

  const rawOrderType = String(query.orderType || 'all').toLowerCase();
  const orderType: 'all' | 'online' | 'pos' =
    rawOrderType === 'online' ? 'online' : rawOrderType === 'pos' ? 'pos' : 'all';

  const paymentMethod = String(query.paymentMethod || 'all').trim();
  const orderStatus = String(query.orderStatus || 'all').trim();
  const categoryId = String(query.categoryId || 'all').trim();
  if (categoryId !== 'all' && !Types.ObjectId.isValid(categoryId)) {
    throw new AppError(400, 'Invalid categoryId filter', 'INVALID_FILTER');
  }

  return {
    preset,
    from,
    to,
    prevFrom,
    prevTo,
    timezone: 'Asia/Kolkata',
    orderType,
    paymentMethod,
    orderStatus,
    categoryId,
  };
}

const COMPLETED_B2C_STATUSES = ['delivered'];
const PARTIAL_OR_COMPLETED_STATUSES = ['delivered', 'partially_delivered'];
const CANCELLED_STATUSES = ['cancelled', 'rejected', 'refunded'];
const PENDING_B2C_STATUSES = [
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
];

function pctDelta(current: number, previous: number): number | null {
  if (previous === 0 && current === 0) return 0;
  if (previous === 0) return null;
  return Number((((current - previous) / Math.abs(previous)) * 100).toFixed(1));
}

function sumNum<T>(arr: readonly T[], fn: (x: T) => number): number {
  let total = 0;
  for (const x of arr) total += fn(x);
  return total;
}

function getVisibility(ctx: RetailerShopAccessContext) {
  const perm = new Set(ctx.permissions || []);
  const full = ctx.isOwner;
  return {
    canViewDashboard: full || perm.has('dashboard.view'),
    canViewOrders: full || perm.has('orders.b2c.manage') || perm.has('dashboard.view'),
    canManageOrders: full || perm.has('orders.b2c.manage'),
    canManagePos: full || perm.has('orders.pos.manage'),
    canViewCustomers: full || perm.has('customers.view') || perm.has('orders.b2c.manage'),
    canViewFinance: full || perm.has('finance.view'),
    canViewCommission: full || perm.has('commission.view') || perm.has('finance.view'),
    canViewCustomerCredit: full || perm.has('khata.manage') || perm.has('finance.view'),
    canViewWholesalerCredit: full || perm.has('wholesale.credit.manage') || perm.has('finance.view'),
    canViewWholesale: full || perm.has('wholesale.browse') || perm.has('wholesale.orders.manage'),
    canViewInventory: full || perm.has('inventory.manage') || perm.has('products.manage'),
  };
}

/**
 * Helper: resolves eligible productIds when categoryId filter is specified.
 */
async function resolveCategoryProductIds(shopId: Types.ObjectId, categoryId: string): Promise<Types.ObjectId[] | null> {
  if (!categoryId || categoryId === 'all') return null;
  const prods = await Product.find({
    sellerType: 'shop',
    sellerId: shopId,
    $or: [{ categoryId: new Types.ObjectId(categoryId) }, { subcategoryId: new Types.ObjectId(categoryId) }],
  })
    .select('_id')
    .lean();
  return prods.map((p) => p._id);
}

/**
 * Eligible recognized online B2C sales matcher:
 * - Excludes cancelled, rejected, refunded
 * - Recognizes delivered/partially_delivered or non-cash paid orders; DOES NOT count unpaid COD as collected cash
 */
function buildOnlineOrderMatch(
  shopId: Types.ObjectId,
  filters: ParsedDashboardFilters,
  dateStart: Date,
  dateEnd: Date,
  categoryProdIds: Types.ObjectId[] | null
) {
  const match: Record<string, unknown> = {
    sellerType: 'shop',
    sellerId: shopId,
    orderType: 'b2c',
    createdAt: { $gte: dateStart, $lte: dateEnd },
  };
  if (filters.paymentMethod !== 'all') match.paymentMode = filters.paymentMethod;
  if (filters.orderStatus !== 'all') match.status = filters.orderStatus;
  if (categoryProdIds) {
    match['items.productId'] = { $in: categoryProdIds };
  }
  return match;
}

function isOrderRecognizedSale(o: { status: string; paymentMode?: string; paymentStatus?: string }): boolean {
  if (CANCELLED_STATUSES.includes(o.status)) return false;
  if (PARTIAL_OR_COMPLETED_STATUSES.includes(o.status)) return true;
  if (o.paymentMode === 'cash') return o.paymentStatus === 'paid';
  return o.paymentStatus === 'paid' || o.paymentStatus === 'authorized';
}

function buildPosMatch(
  shopId: Types.ObjectId,
  filters: ParsedDashboardFilters,
  dateStart: Date,
  dateEnd: Date,
  categoryProdIds: Types.ObjectId[] | null
) {
  const match: Record<string, unknown> = {
    shopId,
    createdAt: { $gte: dateStart, $lte: dateEnd },
  };
  if (filters.paymentMethod !== 'all') match.paymentMode = filters.paymentMethod;
  if (categoryProdIds) {
    match['items.productId'] = { $in: categoryProdIds };
  }
  return match;
}

/**
 * Core Consolidated Overview (All 15 KPIs + Comparison Deltas + Filters Metadata)
 */
export async function getRetailerOverviewSummary(
  ctx: RetailerShopAccessContext,
  query: Record<string, unknown>
) {
  const filters = computeRetailerDateWindow(query);
  const visibility = getVisibility(ctx);
  const shopId = ctx.shop._id;
  const ownerId = ctx.shop.ownerId;

  const now = new Date();
  const istNow = getIstParts(now);
  const todayStart = istStartOfDay(istNow.year, istNow.month, istNow.day);
  const todayEnd = istEndOfDay(istNow.year, istNow.month, istNow.day);
  const yesterdayDt = new Date(Date.UTC(istNow.year, istNow.month, istNow.day - 1));
  const yStart = istStartOfDay(yesterdayDt.getUTCFullYear(), yesterdayDt.getUTCMonth(), yesterdayDt.getUTCDate());
  const yEnd = istEndOfDay(yesterdayDt.getUTCFullYear(), yesterdayDt.getUTCMonth(), yesterdayDt.getUTCDate());

  const monthStart =
    filters.preset === 'last_month'
      ? filters.from
      : istStartOfDay(istNow.year, istNow.month, 1);
  const monthEnd =
    filters.preset === 'last_month'
      ? filters.to
      : todayEnd;
  const prevMonthStartDt = new Date(Date.UTC(istNow.year, (filters.preset === 'last_month' ? istNow.month - 2 : istNow.month - 1), 1));
  const prevMonthEndDt = new Date(Date.UTC(istNow.year, (filters.preset === 'last_month' ? istNow.month - 1 : istNow.month), 0));
  const pMonthStart = istStartOfDay(prevMonthStartDt.getUTCFullYear(), prevMonthStartDt.getUTCMonth(), prevMonthStartDt.getUTCDate());
  const pMonthEnd = istEndOfDay(prevMonthEndDt.getUTCFullYear(), prevMonthEndDt.getUTCMonth(), prevMonthEndDt.getUTCDate());

  const categoryProdIds = await resolveCategoryProductIds(shopId, filters.categoryId);
  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = filters.orderType === 'all' || filters.orderType === 'pos';
  const posSkippedDueToOrderStatus = filters.orderStatus !== 'all' && filters.orderStatus !== 'delivered';

  const [
    periodOnlineOrders,
    prevOnlineOrders,
    periodPosBills,
    prevPosBills,
    todayOnlineOrders,
    todayPosBills,
    yesterdayOnlineOrders,
    yesterdayPosBills,
    monthOnlineOrders,
    monthPosBills,
    prevMonthOnlineOrders,
    prevMonthPosBills,
    allOnlineOrderMeta,
    allShopOrderIdsDocs,
    shopProducts,
    shopInventories,
    shopCategories,
    commissionTxns,
    commissionHoldsAgg,
    settlements,
    payablesAgg,
    codPendingAgg,
    khataAccounts,
    khataOverdueObs,
    supplierCreditAccounts,
  ] = await Promise.all([
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, filters, filters.from, filters.to, categoryProdIds))
          .select('orderNumber buyerId status paymentMode paymentStatus totalPaise subtotalPaise discountPaise taxPaise platformFeePaise sellerPayablePaise items createdAt')
          .lean()
      : Promise.resolve([]),
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, filters, filters.prevFrom, filters.prevTo, categoryProdIds))
          .select('buyerId status paymentMode paymentStatus totalPaise platformFeePaise items')
          .lean()
      : Promise.resolve([]),
    includePos && !posSkippedDueToOrderStatus
      ? PosBill.find(buildPosMatch(shopId, filters, filters.from, filters.to, categoryProdIds))
          .select('customerId customerMobile customerName totalPaise subtotalPaise discountPaise taxPaise paymentMode items createdAt')
          .lean()
      : Promise.resolve([]),
    includePos && !posSkippedDueToOrderStatus
      ? PosBill.find(buildPosMatch(shopId, filters, filters.prevFrom, filters.prevTo, categoryProdIds))
          .select('customerId totalPaise paymentMode')
          .lean()
      : Promise.resolve([]),
    // Today (IST business day)
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, { ...filters, orderStatus: 'all' }, todayStart, todayEnd, categoryProdIds))
          .select('status paymentMode paymentStatus totalPaise')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(shopId, filters, todayStart, todayEnd, categoryProdIds))
          .select('totalPaise paymentMode')
          .lean()
      : Promise.resolve([]),
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, { ...filters, orderStatus: 'all' }, yStart, yEnd, categoryProdIds))
          .select('status paymentMode paymentStatus totalPaise')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(shopId, filters, yStart, yEnd, categoryProdIds))
          .select('totalPaise paymentMode')
          .lean()
      : Promise.resolve([]),
    // Monthly Revenue (calendar month)
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, { ...filters, orderStatus: 'all' }, monthStart, monthEnd, categoryProdIds))
          .select('_id status paymentMode paymentStatus totalPaise platformFeePaise')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(shopId, filters, monthStart, monthEnd, categoryProdIds))
          .select('totalPaise')
          .lean()
      : Promise.resolve([]),
    includeOnline
      ? Order.find(buildOnlineOrderMatch(shopId, { ...filters, orderStatus: 'all' }, pMonthStart, pMonthEnd, categoryProdIds))
          .select('status paymentMode paymentStatus totalPaise')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(shopId, filters, pMonthStart, pMonthEnd, categoryProdIds))
          .select('totalPaise')
          .lean()
      : Promise.resolve([]),
    // Lifetime unique customers for this shop
    Order.find({ sellerType: 'shop', sellerId: shopId, orderType: 'b2c', status: { $nin: CANCELLED_STATUSES } })
      .select('buyerId createdAt')
      .lean(),
    Order.find({ sellerType: 'shop', sellerId: shopId, orderType: 'b2c' }).select('_id').lean(),
    Product.find({ sellerType: 'shop', sellerId: shopId }).select('_id categoryId name sku isActive status wholesalePricePaise').lean(),
    Inventory.find({ sellerType: 'shop', sellerId: shopId }).select('productId totalStock reservedStock availableStock lowStockThreshold batches').lean(),
    Category.find({ isActive: true }).select('_id name nameI18n').sort({ name: 1 }).lean(),
    // Authoritative central Commission Ledger
    CommissionTransaction.find({
      $or: [{ sellerType: 'shop', sellerId: shopId }, { retailerId: shopId }],
    })
      .select('sourceOrderId status netCommissionPaise calculatedCommissionPaise reversedAmountPaise createdAt')
      .lean(),
    CommissionHold.aggregate([
      { $match: { sellerId: shopId, status: 'active' } },
      { $lookup: { from: 'commissiontransactions', localField: 'commissionTransactionId', foreignField: '_id', as: 'tx' } },
      { $unwind: { path: '$tx', preserveNullAndEmptyArrays: true } },
      { $group: { _id: null, heldPaise: { $sum: { $ifNull: ['$tx.netCommissionPaise', 0] } } } },
    ]),
    Settlement.find({ sellerType: 'shop', sellerId: shopId }).select('status netPayablePaise orderIds createdAt settledAt').lean(),
    PayableRecord.aggregate([
      { $match: { payeeType: 'shop', payeeId: shopId, status: { $in: ['pending', 'partial', 'approved'] } } },
      {
        $group: {
          _id: null,
          unsettledPayablePaise: { $sum: { $max: [0, { $subtract: ['$netPayablePaise', { $ifNull: ['$paidAmountPaise', 0] }] }] } },
        },
      },
    ]),
    CodCollectionRecord.aggregate([
      { $match: { sellerId: shopId, channel: 'b2c', collectionStatus: 'pending' } },
      { $group: { _id: null, pendingCodPaise: { $sum: '$orderAmountPaise' }, count: { $sum: 1 } } },
    ]),
    visibility.canViewCustomerCredit
      ? ShopkeeperCreditAccount.find({ shopId }).select('outstandingPaise creditLimitPaise status nextDueDate').lean()
      : Promise.resolve([]),
    visibility.canViewCustomerCredit
      ? ShopkeeperRepaymentObligation.find({
          shopId,
          status: { $in: ['open', 'partial', 'overdue'] },
          remainingPaise: { $gt: 0 },
          dueDate: { $lt: now },
        })
          .select('remainingPaise')
          .lean()
      : Promise.resolve([]),
    visibility.canViewWholesalerCredit
      ? SupplierCreditAccount.find({ buyerId: ownerId, status: { $ne: 'rejected' } })
          .select('outstandingPaise creditLimitPaise status nextDueDate')
          .lean()
      : Promise.resolve([]),
  ]);

  const allShopOrderIds = allShopOrderIdsDocs.map((o) => o._id);
  const refundsDocs = allShopOrderIds.length
    ? await Refund.find({
        orderId: { $in: allShopOrderIds },
        status: { $in: ['processed', 'successful', 'approved'] },
      })
        .select('orderId amountPaise createdAt')
        .lean()
    : [];

  const sumRefundsInWindow = (s: Date, e: Date) =>
    refundsDocs
      .filter((r) => {
        const dt = new Date((r as { createdAt?: Date }).createdAt || 0);
        return dt >= s && dt <= e;
      })
      .reduce((sum, r) => sum + Number(r.amountPaise || 0), 0);

  // If category filter applied, compute line-item exact total when orders have mixed categories?
  // Full order totals vs matched category line totals: if category filter != 'all', sum matched category items cleanly so revenue accurately reflects that category.
  const catSet = categoryProdIds ? new Set(categoryProdIds.map(String)) : null;
  const orderAmountForFilter = (o: { totalPaise: number; items?: Array<{ productId: Types.ObjectId; lineTotalPaise: number }> }) => {
    if (!catSet || !o.items) return Number(o.totalPaise || 0);
    return o.items.reduce((s, it) => (catSet.has(String(it.productId)) ? s + Number(it.lineTotalPaise || 0) : s), 0);
  };

  // --- KPI 1: Total Sales (Recognized net of cancelled/refunds; unpaid COD tracked separately) ---
  const recognizedOnline = periodOnlineOrders.filter(isOrderRecognizedSale);
  const unpaidCodOnline = periodOnlineOrders.filter(
    (o) => !CANCELLED_STATUSES.includes(o.status) && o.paymentMode === 'cash' && o.paymentStatus !== 'paid'
  );
  const grossOnlinePaise = sumNum(recognizedOnline, (o) => orderAmountForFilter(o));
  const grossPosPaise = sumNum(periodPosBills, (b) => Number(b.totalPaise || 0));
  const periodRefundsPaise = sumRefundsInWindow(filters.from, filters.to);
  const totalSalesPaise = Math.max(0, grossOnlinePaise + grossPosPaise - periodRefundsPaise);

  const prevRecognizedOnline = prevOnlineOrders.filter(isOrderRecognizedSale);
  const prevSalesRaw =
    sumNum(prevRecognizedOnline, (o) => orderAmountForFilter(o)) +
    sumNum(prevPosBills, (b) => Number(b.totalPaise || 0));
  const prevRefundsPaise = sumRefundsInWindow(filters.prevFrom, filters.prevTo);
  const prevTotalSalesPaise = Math.max(0, prevSalesRaw - prevRefundsPaise);

  // --- KPI 2: Today's Sales (IST Business Day) ---
  const todayRefundsPaise = sumRefundsInWindow(todayStart, todayEnd);
  const todaySalesPaise = Math.max(
    0,
    sumNum(todayOnlineOrders.filter(isOrderRecognizedSale), (o) => Number(o.totalPaise || 0)) +
      sumNum(todayPosBills, (b) => Number(b.totalPaise || 0)) -
      todayRefundsPaise
  );
  const yesterdayRefundsPaise = sumRefundsInWindow(yStart, yEnd);
  const yesterdaySalesPaise = Math.max(
    0,
    sumNum(yesterdayOnlineOrders.filter(isOrderRecognizedSale), (o) => Number(o.totalPaise || 0)) +
      sumNum(yesterdayPosBills, (b) => Number(b.totalPaise || 0)) -
      yesterdayRefundsPaise
  );

  // --- KPI 3: Monthly Revenue (Distinguishes Gross Sales vs Net Revenue after commission & refunds) ---
  const monthGrossPaise =
    sumNum(monthOnlineOrders.filter(isOrderRecognizedSale), (o) => Number(o.totalPaise || 0)) +
    sumNum(monthPosBills, (b) => Number(b.totalPaise || 0));
  const monthRefundsPaise = sumRefundsInWindow(monthStart, monthEnd);
  const monthOrderIdSet = new Set(monthOnlineOrders.map((o) => String(o._id)));
  const monthCommPaise =
    commissionTxns.length > 0
      ? commissionTxns
          .filter(
            (c) =>
              (c.sourceOrderId && monthOrderIdSet.has(String(c.sourceOrderId))) ||
              (!c.sourceOrderId &&
                new Date((c as { createdAt?: Date }).createdAt || 0) >= monthStart &&
                new Date((c as { createdAt?: Date }).createdAt || 0) <= monthEnd)
          )
          .filter((c) => ['pending', 'eligible', 'earned', 'partially_reversed', 'settled', 'on_hold'].includes(c.status))
          .reduce((s, c) => s + Math.max(0, Number(c.netCommissionPaise || 0)), 0)
      : monthOnlineOrders.filter(isOrderRecognizedSale).reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);
  const monthlyNetRevenuePaise = Math.max(0, monthGrossPaise - monthRefundsPaise - monthCommPaise);
  const prevMonthNetPaise = Math.max(
    0,
    sumNum(prevMonthOnlineOrders.filter(isOrderRecognizedSale), (o) => Number(o.totalPaise || 0)) +
      sumNum(prevMonthPosBills, (b) => Number(b.totalPaise || 0)) -
      sumRefundsInWindow(pMonthStart, pMonthEnd)
  );

  // --- KPI 4, 5, 6: Total, Pending, Completed Orders ---
  const totalOnlineCount = periodOnlineOrders.length;
  const totalPosCount = periodPosBills.length;
  const totalOrdersCount = totalOnlineCount + totalPosCount;
  const prevOrdersCount = prevOnlineOrders.length + prevPosBills.length;

  const pendingOrdersCount = periodOnlineOrders.filter((o) => PENDING_B2C_STATUSES.includes(o.status)).length;
  const prevPendingOrdersCount = prevOnlineOrders.filter((o) => PENDING_B2C_STATUSES.includes(o.status)).length;

  const completedOnlineCount = periodOnlineOrders.filter((o) => COMPLETED_B2C_STATUSES.includes(o.status)).length;
  const partialDeliveredCount = periodOnlineOrders.filter((o) => o.status === 'partially_delivered').length;
  const completedOrdersCount = completedOnlineCount + totalPosCount;
  const prevCompletedCount =
    prevOnlineOrders.filter((o) => COMPLETED_B2C_STATUSES.includes(o.status)).length + prevPosBills.length;

  // --- KPI 7: Total Customers (Lifetime vs Selected Period, excluding duplicate IDs & separating Walk-in POS) ---
  const lifetimeBuyerIds = new Set(allOnlineOrderMeta.map((o) => String(o.buyerId)));
  const periodBuyerIds = new Set(
    periodOnlineOrders.filter((o) => !CANCELLED_STATUSES.includes(o.status)).map((o) => String(o.buyerId))
  );
  periodPosBills.forEach((b) => {
    if (b.customerId) periodBuyerIds.add(String(b.customerId));
  });
  const walkInPosCount = periodPosBills.filter((b) => !b.customerId).length;
  const prevPeriodBuyerIds = new Set(
    prevOnlineOrders.filter((o) => !CANCELLED_STATUSES.includes(o.status)).map((o) => String(o.buyerId))
  );
  prevPosBills.forEach((b) => {
    if (b.customerId) prevPeriodBuyerIds.add(String(b.customerId));
  });

  // --- KPI 8: Average Order Value (B2C Eligible Only, Never B2B POs, Safe Zero Handling) ---
  const eligibleAovOrderCount = recognizedOnline.length + totalPosCount;
  const aovPaise = eligibleAovOrderCount > 0 ? Math.round(totalSalesPaise / eligibleAovOrderCount) : 0;
  const prevEligibleCount = prevRecognizedOnline.length + prevPosBills.length;
  const prevAovPaise = prevEligibleCount > 0 ? Math.round(prevTotalSalesPaise / prevEligibleCount) : 0;

  // --- KPI 9, 10, 11, 12: Finance (RBAC Gated on Backend!) ---
  let financePayload: Record<string, unknown> = { authorized: false };
  if (visibility.canViewCommission || visibility.canViewFinance) {
    const periodOrderIdSet = new Set(recognizedOnline.map((o) => String(o._id)));
    const periodCommRows = commissionTxns.filter(
      (c) =>
        (c.sourceOrderId && periodOrderIdSet.has(String(c.sourceOrderId))) ||
        (new Date((c as { createdAt?: Date }).createdAt || 0) >= filters.from &&
          new Date((c as { createdAt?: Date }).createdAt || 0) <= filters.to)
    );
    const activeCommStatuses = new Set(['pending', 'eligible', 'earned', 'partially_reversed', 'settled', 'on_hold']);
    const commAccruedPaise = periodCommRows
      .filter((c) => ['eligible', 'earned', 'partially_reversed'].includes(c.status))
      .reduce((s, c) => s + Math.max(0, Number(c.netCommissionPaise || 0)), 0);
    const commPendingPaise = periodCommRows
      .filter((c) => c.status === 'pending' || c.status === 'on_hold')
      .reduce((s, c) => s + Math.max(0, Number(c.netCommissionPaise || 0)), 0);
    const commSettledPaise = periodCommRows
      .filter((c) => c.status === 'settled')
      .reduce((s, c) => s + Math.max(0, Number(c.netCommissionPaise || 0)), 0);

    const ledgerPeriodCommission = periodCommRows
      .filter((c) => activeCommStatuses.has(c.status))
      .reduce((s, c) => s + Math.max(0, Number(c.netCommissionPaise || 0)), 0);
    const fallbackPeriodCommission = recognizedOnline.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);
    const periodCommissionPaise = periodCommRows.length > 0 ? ledgerPeriodCommission : fallbackPeriodCommission;
    const prevCommissionPaise = prevRecognizedOnline.reduce((s, o) => s + Number(o.platformFeePaise || 0), 0);

    // KPI 10: Authoritative Net Earnings (Eligible Sales - Accrued/Settled Commission - Refunds - Other Settlement Deductions)
    const periodSettlementDeductionsPaise = settlements
      .filter((stl) => {
        const dt = new Date(stl.createdAt || 0);
        return dt >= filters.from && dt <= filters.to && stl.status !== 'reversed' && stl.status !== 'failed';
      })
      .reduce((s, stl) => s + Number(stl.taxDeductionPaise || 0) + Number(stl.otherDeductionsPaise || 0) + Number(stl.chargesPaise || 0), 0);
    const netEarningsPaise = totalSalesPaise - periodCommissionPaise - periodSettlementDeductionsPaise;
    const prevNetEarningsPaise = prevTotalSalesPaise - prevCommissionPaise;

    // KPI 11: Pending Payout (strictly pending/processing settlement batches; excludes settled/reconciled/failed/reversed)
    const pendingSettlements = settlements.filter((s) => ['pending', 'processing'].includes(s.status));
    const onHoldSettlements = settlements.filter((s) => s.status === 'on_hold');
    const failedSettlements = settlements.filter((s) => ['failed', 'reversed'].includes(s.status));
    const settledSettlements = settlements.filter((s) => ['settled', 'reconciled'].includes(s.status));

    const pendingPayoutPaise = pendingSettlements.reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const onHoldSettlementPaise = onHoldSettlements.reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const settledPayoutPaise = settledSettlements.reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);
    const failedPayoutPaise = failedSettlements.reduce((sum, s) => sum + Number(s.netPayablePaise || 0), 0);

    // KPI 12: Available Balance from authoritative PayableRecord + Settlement + CommissionHold (NEVER naive sum of sales)
    const unsettledPayableFromLedger = Number(payablesAgg[0]?.unsettledPayablePaise || 0);
    const activeCommissionHoldPaise = Number(commissionHoldsAgg[0]?.heldPaise || 0);
    const heldTotalPaise = onHoldSettlementPaise + activeCommissionHoldPaise;
    // Batched order IDs in active settlements so we don't double count Payables that are already inside a Pending/Settled Settlement batch
    const batchedOrderIds = new Set<string>();
    for (const s of settlements) {
      if (s.status !== 'failed' && s.status !== 'reversed') {
        for (const oid of s.orderIds || []) batchedOrderIds.add(String(oid));
      }
    }
    const deliveredUnbatchedNetPaise =
      unsettledPayableFromLedger > 0
        ? Math.max(0, unsettledPayableFromLedger - pendingPayoutPaise - onHoldSettlementPaise)
        : allOnlineOrderMeta
            .filter((o) => !batchedOrderIds.has(String(o._id)))
            .length === 0
          ? 0
          : Math.max(
              0,
              periodOnlineOrders
                .filter((o) => o.status === 'delivered' && o.paymentMode !== 'cash' && !batchedOrderIds.has(String(o._id)))
                .reduce((s, o) => s + Number(o.sellerPayablePaise || Math.max(0, o.totalPaise - (o.platformFeePaise || 0))), 0)
            );
    const availableBalancePaise = Math.max(0, deliveredUnbatchedNetPaise - activeCommissionHoldPaise);

    financePayload = {
      authorized: true,
      commission: {
        totalPaise: periodCommissionPaise,
        prevPaise: prevCommissionPaise,
        deltaPct: pctDelta(periodCommissionPaise, prevCommissionPaise),
        accruedPaise: commAccruedPaise,
        pendingPaise: commPendingPaise,
        settledPaise: commSettledPaise,
        source: periodCommRows.length > 0 ? 'commission_ledger' : 'order_fee_snapshot',
      },
      netEarnings: visibility.canViewFinance
        ? {
            totalPaise: netEarningsPaise,
            prevPaise: prevNetEarningsPaise,
            deltaPct: pctDelta(netEarningsPaise, prevNetEarningsPaise),
            deductionsPaise: periodCommissionPaise + periodRefundsPaise + periodSettlementDeductionsPaise,
          }
        : null,
      pendingPayout: visibility.canViewFinance
        ? {
            totalPaise: pendingPayoutPaise,
            pendingBatchesCount: pendingSettlements.length,
            failedCount: failedSettlements.length,
            failedPaise: failedPayoutPaise,
            settledPaise: settledPayoutPaise,
          }
        : null,
      availableBalance: visibility.canViewFinance
        ? {
            availablePaise: availableBalancePaise,
            withdrawablePaise: availableBalancePaise,
            pendingSettlementPaise: pendingPayoutPaise,
            onHoldPaise: heldTotalPaise,
            settledTotalPaise: settledPayoutPaise,
            codPendingRemittancePaise: Number(codPendingAgg[0]?.pendingCodPaise || 0),
          }
        : null,
    };
  }

  // --- KPI 13: Customer Credit Outstanding (Separate Ledger!) ---
  const customerCreditPayload = visibility.canViewCustomerCredit
    ? {
        authorized: true,
        outstandingPaise: sumNum(khataAccounts, (a) => Number(a.outstandingPaise || 0)),
        overduePaise: sumNum(khataOverdueObs, (o) => Number(o.remainingPaise || 0)),
        activeAccountsCount: khataAccounts.filter((a) => a.status === 'active').length,
        totalLimitPaise: sumNum(khataAccounts, (a) => Number(a.creditLimitPaise || 0)),
      }
    : { authorized: false };

  // --- KPI 14: Wholesaler Credit Outstanding (Strict B2B Separation!) ---
  const supplierCreditOverduePaise = supplierCreditAccounts
    .filter((a) => Number(a.outstandingPaise || 0) > 0 && a.nextDueDate && new Date(a.nextDueDate).getTime() < now.getTime())
    .reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  const supplierCreditUpcomingPaise = supplierCreditAccounts
    .filter(
      (a) =>
        Number(a.outstandingPaise || 0) > 0 &&
        a.nextDueDate &&
        new Date(a.nextDueDate).getTime() >= now.getTime() &&
        new Date(a.nextDueDate).getTime() <= now.getTime() + 7 * 86400_000
    )
    .reduce((s, a) => s + Number(a.outstandingPaise || 0), 0);
  const wholesalerCreditPayload = visibility.canViewWholesalerCredit
    ? {
        authorized: true,
        outstandingPaise: sumNum(supplierCreditAccounts, (a) => Number(a.outstandingPaise || 0)),
        overduePaise: supplierCreditOverduePaise,
        upcomingDuePaise: supplierCreditUpcomingPaise,
        activeAccountsCount: supplierCreditAccounts.filter((a) => a.status === 'active').length,
      }
    : { authorized: false };

  // --- KPI 15: Low Stock Active Products (No duplicates, respects totalStock - reservedStock & threshold) ---
  const activeProductIds = new Set(
    shopProducts
      .filter((p) => p.isActive !== false && !['inactive', 'archived', 'rejected', 'discontinued'].includes(String(p.status || '')))
      .map((p) => String(p._id))
  );
  const seenInvProd = new Set<string>();
  let lowStockProductsCount = 0;
  let outOfStockProductsCount = 0;
  for (const inv of shopInventories) {
    const pid = String(inv.productId);
    if (!activeProductIds.has(pid) || seenInvProd.has(pid)) continue;
    seenInvProd.add(pid);
    const available = Math.max(0, Number(inv.totalStock || 0) - Number(inv.reservedStock || 0));
    const threshold = Number(inv.lowStockThreshold || 10);
    if (available <= 0) {
      outOfStockProductsCount++;
      lowStockProductsCount++;
    } else if (available <= threshold) {
      lowStockProductsCount++;
    }
  }

  return {
    reportingPeriod: {
      preset: filters.preset,
      from: filters.from,
      to: filters.to,
      prevFrom: filters.prevFrom,
      prevTo: filters.prevTo,
      timezone: filters.timezone,
      orderType: filters.orderType,
      paymentMethod: filters.paymentMethod,
      orderStatus: filters.orderStatus,
      categoryId: filters.categoryId,
    },
    lastRefreshedAt: now.toISOString(),
    visibility,
    categories: shopCategories,
    kpis: {
      totalSales: {
        valuePaise: totalSalesPaise,
        prevValuePaise: prevTotalSalesPaise,
        deltaPct: pctDelta(totalSalesPaise, prevTotalSalesPaise),
        grossOnlinePaise,
        grossPosPaise,
        refundsDeductedPaise: periodRefundsPaise,
        unpaidCodExcludedPaise: unpaidCodOnline.reduce((s, o) => s + orderAmountForFilter(o), 0),
        unpaidCodCount: unpaidCodOnline.length,
      },
      todaysSales: {
        valuePaise: todaySalesPaise,
        prevValuePaise: yesterdaySalesPaise,
        deltaPct: pctDelta(todaySalesPaise, yesterdaySalesPaise),
        businessDateIst: istNow.dayStr,
      },
      monthlyRevenue: {
        grossPaise: monthGrossPaise,
        netPaise: monthlyNetRevenuePaise,
        prevNetPaise: prevMonthNetPaise,
        deltaPct: pctDelta(monthlyNetRevenuePaise, prevMonthNetPaise),
        monthLabel: istNow.monthStr,
      },
      totalOrders: {
        count: totalOrdersCount,
        onlineCount: totalOnlineCount,
        posCount: totalPosCount,
        prevCount: prevOrdersCount,
        deltaPct: pctDelta(totalOrdersCount, prevOrdersCount),
      },
      pendingOrders: {
        count: pendingOrdersCount,
        prevCount: prevPendingOrdersCount,
        deltaPct: pctDelta(pendingOrdersCount, prevPendingOrdersCount),
      },
      completedOrders: {
        count: completedOrdersCount,
        onlineDeliveredCount: completedOnlineCount,
        partialDeliveredCount,
        posCount: totalPosCount,
        prevCount: prevCompletedCount,
        deltaPct: pctDelta(completedOrdersCount, prevCompletedCount),
      },
      totalCustomers: {
        lifetimeCount: lifetimeBuyerIds.size,
        periodCount: periodBuyerIds.size,
        walkInPosCount,
        prevPeriodCount: prevPeriodBuyerIds.size,
        deltaPct: pctDelta(periodBuyerIds.size, prevPeriodBuyerIds.size),
      },
      averageOrderValue: {
        valuePaise: aovPaise,
        prevValuePaise: prevAovPaise,
        deltaPct: pctDelta(aovPaise, prevAovPaise),
        eligibleOrdersCount: eligibleAovOrderCount,
      },
      finance: financePayload,
      customerCredit: customerCreditPayload,
      wholesalerCredit: wholesalerCreditPayload,
      lowStockProducts: {
        count: lowStockProductsCount,
        outOfStockCount: outOfStockProductsCount,
        activeCatalogCount: activeProductIds.size,
      },
    },
  };
}

/**
 * Chart 1: Sales Trends (Daily / Weekly / Monthly with Previous Equivalent Period Comparison)
 */
export async function getRetailerSalesTrends(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const rawGranularity = String(query.granularity || 'daily').toLowerCase();
  const granularity: 'daily' | 'weekly' | 'monthly' =
    rawGranularity === 'weekly' ? 'weekly' : rawGranularity === 'monthly' ? 'monthly' : 'daily';

  const cacheKey = `${String(ctx.shop._id)}:trends:${JSON.stringify({ ...filters, granularity })}`;
  if (query.fresh !== '1' && chartCache.has(cacheKey)) {
    const entry = chartCache.get(cacheKey)!;
    if (entry.expiresAt > Date.now()) return entry.payload;
  }

  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = (filters.orderType === 'all' || filters.orderType === 'pos') && !(filters.orderStatus !== 'all' && filters.orderStatus !== 'delivered');

  const dateFmt = granularity === 'monthly' ? '%Y-%m' : granularity === 'weekly' ? '%Y-W%V' : '%Y-%m-%d';

  const aggregateWindow = async (wStart: Date, wEnd: Date) => {
    const [onlineRows, posRows] = await Promise.all([
      includeOnline
        ? Order.find(buildOnlineOrderMatch(ctx.shop._id, filters, wStart, wEnd, categoryProdIds))
            .select('status paymentMode paymentStatus totalPaise items createdAt')
            .lean()
        : Promise.resolve([]),
      includePos
        ? PosBill.find(buildPosMatch(ctx.shop._id, filters, wStart, wEnd, categoryProdIds))
            .select('totalPaise items createdAt')
            .lean()
        : Promise.resolve([]),
    ]);

    const catSet = categoryProdIds ? new Set(categoryProdIds.map(String)) : null;
    const bucketMap = new Map<string, { label: string; salesPaise: number; onlinePaise: number; posPaise: number; ordersCount: number }>();

    const getBucketKey = (dt: Date) => {
      const ist = new Date(dt.getTime() + IST_OFFSET_MS);
      if (granularity === 'monthly') return ist.toISOString().slice(0, 7);
      if (granularity === 'weekly') {
        const tmp = new Date(Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()));
        const dayNum = tmp.getUTCDay() || 7;
        tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
        const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
        const weekNo = Math.ceil(((tmp.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
        return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
      }
      return ist.toISOString().slice(0, 10);
    };

    for (const o of onlineRows) {
      if (!isOrderRecognizedSale(o)) continue;
      const amt = catSet && o.items
        ? o.items.reduce((s, it) => (catSet.has(String(it.productId)) ? s + Number(it.lineTotalPaise || 0) : s), 0)
        : Number(o.totalPaise || 0);
      const key = getBucketKey(new Date((o as { createdAt?: Date }).createdAt || wStart));
      const row = bucketMap.get(key) || { label: key, salesPaise: 0, onlinePaise: 0, posPaise: 0, ordersCount: 0 };
      row.salesPaise += amt;
      row.onlinePaise += amt;
      row.ordersCount += 1;
      bucketMap.set(key, row);
    }

    for (const b of posRows) {
      const key = getBucketKey(new Date((b as { createdAt?: Date }).createdAt || wStart));
      const row = bucketMap.get(key) || { label: key, salesPaise: 0, onlinePaise: 0, posPaise: 0, ordersCount: 0 };
      const amt = Number(b.totalPaise || 0);
      row.salesPaise += amt;
      row.posPaise += amt;
      row.ordersCount += 1;
      bucketMap.set(key, row);
    }

    return [...bucketMap.values()].sort((a, b) => a.label.localeCompare(b.label));
  };

  const [currentSeries, prevSeries] = await Promise.all([
    aggregateWindow(filters.from, filters.to),
    aggregateWindow(filters.prevFrom, filters.prevTo),
  ]);

  const series = currentSeries.map((c, idx) => ({
    label: c.label,
    salesInr: Number((c.salesPaise / 100).toFixed(2)),
    salesPaise: c.salesPaise,
    onlineInr: Number((c.onlinePaise / 100).toFixed(2)),
    posInr: Number((c.posPaise / 100).toFixed(2)),
    ordersCount: c.ordersCount,
    previousSalesInr: Number(((prevSeries[idx]?.salesPaise || 0) / 100).toFixed(2)),
    previousSalesPaise: prevSeries[idx]?.salesPaise || 0,
  }));

  const payload = { granularity, format: dateFmt, series, previousTotalPoints: prevSeries.length };
  chartCache.set(cacheKey, { expiresAt: Date.now() + CHART_CACHE_TTL_MS, payload });
  return payload;
}

/**
 * Chart 2: Monthly Revenue (Actual calendar months — Gross vs Net Revenue after commission & refunds)
 */
export async function getRetailerMonthlyRevenue(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const visibility = getVisibility(ctx);
  const cacheKey = `${String(ctx.shop._id)}:monthly-rev:${filters.orderType}:${filters.paymentMethod}:${filters.categoryId}:${visibility.canViewFinance}`;
  if (query.fresh !== '1' && chartCache.has(cacheKey)) {
    const entry = chartCache.get(cacheKey)!;
    if (entry.expiresAt > Date.now()) return entry.payload;
  }

  const twelveMonthsAgo = new Date();
  twelveMonthsAgo.setUTCMonth(twelveMonthsAgo.getUTCMonth() - 11);
  twelveMonthsAgo.setUTCDate(1);
  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);

  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = filters.orderType === 'all' || filters.orderType === 'pos';

  const [orders, posBills, commTxns, refunds] = await Promise.all([
    includeOnline
      ? Order.find(buildOnlineOrderMatch(ctx.shop._id, { ...filters, orderStatus: 'all' }, twelveMonthsAgo, new Date(), categoryProdIds))
          .select('_id status paymentMode paymentStatus totalPaise platformFeePaise createdAt')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(ctx.shop._id, filters, twelveMonthsAgo, new Date(), categoryProdIds))
          .select('totalPaise createdAt')
          .lean()
      : Promise.resolve([]),
    CommissionTransaction.find({
      $or: [{ sellerType: 'shop', sellerId: ctx.shop._id }, { retailerId: ctx.shop._id }],
      status: { $in: ['pending', 'eligible', 'earned', 'partially_reversed', 'settled', 'on_hold'] },
      createdAt: { $gte: twelveMonthsAgo },
    })
      .select('netCommissionPaise createdAt')
      .lean(),
    Order.find({ sellerType: 'shop', sellerId: ctx.shop._id, orderType: 'b2c' })
      .select('_id')
      .lean()
      .then((docs) =>
        docs.length
          ? Refund.find({
              orderId: { $in: docs.map((d) => d._id) },
              status: { $in: ['processed', 'successful', 'approved'] },
              createdAt: { $gte: twelveMonthsAgo },
            })
              .select('amountPaise createdAt')
              .lean()
          : []
      ),
  ]);

  const monthMap = new Map<
    string,
    { month: string; grossPaise: number; commissionPaise: number; refundsPaise: number; netPaise: number; ordersCount: number }
  >();
  const ensureMonth = (m: string) => {
    const cur = monthMap.get(m) || {
      month: m,
      grossPaise: 0,
      commissionPaise: 0,
      refundsPaise: 0,
      netPaise: 0,
      ordersCount: 0,
    };
    monthMap.set(m, cur);
    return cur;
  };

  for (const o of orders) {
    if (!isOrderRecognizedSale(o)) continue;
    const m = getIstParts(new Date((o as { createdAt?: Date }).createdAt || 0)).monthStr;
    const row = ensureMonth(m);
    row.grossPaise += Number(o.totalPaise || 0);
    if (commTxns.length === 0) row.commissionPaise += Number(o.platformFeePaise || 0);
    row.ordersCount += 1;
  }
  for (const b of posBills) {
    const m = getIstParts(new Date((b as { createdAt?: Date }).createdAt || 0)).monthStr;
    const row = ensureMonth(m);
    row.grossPaise += Number(b.totalPaise || 0);
    row.ordersCount += 1;
  }
  for (const c of commTxns) {
    const m = getIstParts(new Date((c as { createdAt?: Date }).createdAt || 0)).monthStr;
    const row = ensureMonth(m);
    row.commissionPaise += Math.max(0, Number(c.netCommissionPaise || 0));
  }
  for (const r of refunds) {
    const m = getIstParts(new Date((r as { createdAt?: Date }).createdAt || 0)).monthStr;
    const row = ensureMonth(m);
    row.refundsPaise += Number(r.amountPaise || 0);
  }

  const sorted = [...monthMap.values()].sort((a, b) => a.month.localeCompare(b.month));
  const series = sorted.map((row, idx) => {
    const netPaise = Math.max(0, row.grossPaise - row.refundsPaise - row.commissionPaise);
    const prevGross = idx > 0 ? sorted[idx - 1].grossPaise : null;
    const delta = prevGross !== null ? pctDelta(row.grossPaise, prevGross) : null;
    return {
      month: row.month,
      grossRevenuePaise: row.grossPaise,
      grossRevenueInr: Number((row.grossPaise / 100).toFixed(2)),
      netRevenuePaise: visibility.canViewFinance ? netPaise : null,
      netRevenueInr: visibility.canViewFinance ? Number((netPaise / 100).toFixed(2)) : null,
      commissionPaise: visibility.canViewCommission ? row.commissionPaise : null,
      refundsPaise: row.refundsPaise,
      ordersCount: row.ordersCount,
      prevPeriodDeltaPct: delta,
      trendDirection: delta === null ? 'flat' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'flat',
    };
  });

  const payload = { series };
  chartCache.set(cacheKey, { expiresAt: Date.now() + CHART_CACHE_TTL_MS, payload });
  return payload;
}

/**
 * Chart 3: Order Status Distribution (Online Order State Machine + Return Records)
 */
export async function getRetailerOrderStatusDistribution(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const match = buildOnlineOrderMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds);

  const [grouped, returnsCount] = await Promise.all([
    Order.aggregate([
      { $match: match },
      { $group: { _id: '$status', count: { $sum: 1 }, amountPaise: { $sum: '$totalPaise' } } },
    ]),
    OrderReturn.countDocuments({
      sellerId: ctx.shop._id,
      createdAt: { $gte: filters.from, $lte: filters.to },
    }),
  ]);

  const totalCount = grouped.reduce((s, r) => s + Number(r.count || 0), 0) + returnsCount;
  const items = grouped.map((r) => ({
    status: String(r._id || 'unknown'),
    count: Number(r.count || 0),
    amountPaise: Number(r.amountPaise || 0),
    percentage: totalCount > 0 ? Number(((Number(r.count || 0) / totalCount) * 100).toFixed(1)) : 0,
  }));
  if (returnsCount > 0 && filters.orderStatus === 'all') {
    items.push({
      status: 'returned',
      count: returnsCount,
      amountPaise: 0,
      percentage: totalCount > 0 ? Number(((returnsCount / totalCount) * 100).toFixed(1)) : 0,
    });
  }
  return { totalOrders: totalCount, distribution: items.sort((a, b) => b.count - a.count) };
}

/**
 * Chart 4: Category-Wise Sales (Preserves historical reporting via order item snapshots if catalogue category renamed/deleted)
 */
export async function getRetailerCategorySales(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = (filters.orderType === 'all' || filters.orderType === 'pos') && !(filters.orderStatus !== 'all' && filters.orderStatus !== 'delivered');

  const [orders, posBills, products, categories] = await Promise.all([
    includeOnline
      ? Order.find(buildOnlineOrderMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('status paymentMode paymentStatus items')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('items')
          .lean()
      : Promise.resolve([]),
    Product.find({ sellerType: 'shop', sellerId: ctx.shop._id }).select('_id categoryId').lean(),
    Category.find().select('_id name nameI18n').lean(),
  ]);

  const prodToCatId = new Map(products.map((p) => [String(p._id), String(p.categoryId)]));
  const catIdToDoc = new Map(categories.map((c) => [String(c._id), c]));

  const aggMap = new Map<string, { categoryId: string; categoryName: string; categoryNameHi?: string; revenuePaise: number; quantity: number }>();

  const recordItem = (productId: Types.ObjectId, snapshotCatName: string | undefined, qty: number, lineTotalPaise: number) => {
    const catId = prodToCatId.get(String(productId));
    const catDoc = catId ? catIdToDoc.get(catId) : undefined;
    const key = catDoc ? String(catDoc._id) : `snapshot:${snapshotCatName || 'Uncategorized'}`;
    const label = catDoc?.name || snapshotCatName || 'Other / Archived Category';
    const cur = aggMap.get(key) || {
      categoryId: catId || 'archived',
      categoryName: label,
      categoryNameHi: catDoc?.nameI18n?.hi,
      revenuePaise: 0,
      quantity: 0,
    };
    cur.revenuePaise += Number(lineTotalPaise || 0);
    cur.quantity += Number(qty || 0);
    aggMap.set(key, cur);
  };

  for (const o of orders) {
    if (!isOrderRecognizedSale(o)) continue;
    for (const it of o.items || []) {
      recordItem(it.productId, it.categoryName, it.quantity, it.lineTotalPaise);
    }
  }
  for (const b of posBills) {
    for (const it of b.items || []) {
      recordItem(it.productId, undefined, it.quantity, it.lineTotalPaise);
    }
  }

  const rows = [...aggMap.values()].sort((a, b) => b.revenuePaise - a.revenuePaise);
  const grandTotal = rows.reduce((s, r) => s + r.revenuePaise, 0);
  return {
    totalRevenuePaise: grandTotal,
    categories: rows.map((r) => ({
      ...r,
      revenueInr: Number((r.revenuePaise / 100).toFixed(2)),
      contributionPct: grandTotal > 0 ? Number(((r.revenuePaise / grandTotal) * 100).toFixed(1)) : 0,
    })),
  };
}

/**
 * Chart 5: Top Products (Authenticated Retailer Only, Supports Revenue / Quantity / Frequency Sorting)
 */
export async function getRetailerTopProducts(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const rawSort = String(query.sortBy || 'revenue').toLowerCase();
  const sortBy: 'revenue' | 'quantity' | 'frequency' =
    rawSort === 'quantity' ? 'quantity' : rawSort === 'frequency' ? 'frequency' : 'revenue';
  const limit = Math.min(25, Math.max(5, Number(query.limit || 10)));

  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = (filters.orderType === 'all' || filters.orderType === 'pos') && !(filters.orderStatus !== 'all' && filters.orderStatus !== 'delivered');

  const [orders, posBills, products, inventories] = await Promise.all([
    includeOnline
      ? Order.find(buildOnlineOrderMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('status paymentMode paymentStatus items')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('items')
          .lean()
      : Promise.resolve([]),
    Product.find({ sellerType: 'shop', sellerId: ctx.shop._id }).select('_id name sku primaryImageUrl images unit packSize').lean(),
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shop._id }).select('productId totalStock reservedStock availableStock').lean(),
  ]);

  const prodMap = new Map(products.map((p) => [String(p._id), p]));
  const invMap = new Map(inventories.map((i) => [String(i.productId), Math.max(0, Number(i.totalStock || 0) - Number(i.reservedStock || 0))]));

  const statsMap = new Map<
    string,
    { productId: string; name: string; sku: string; imageUrl?: string; quantitySold: number; revenuePaise: number; orderFrequency: number; currentStock: number }
  >();

  const bump = (productId: Types.ObjectId, nameFallback: string, skuFallback: string | undefined, imageFallback: string | undefined, qty: number, rev: number) => {
    const pid = String(productId);
    const prod = prodMap.get(pid);
    if (!prod) return; // Strictly authenticated retailer's own products only
    const cur = statsMap.get(pid) || {
      productId: pid,
      name: prod.name || nameFallback,
      sku: prod.sku || skuFallback || '—',
      imageUrl: prod.primaryImageUrl || prod.images?.[0] || imageFallback,
      quantitySold: 0,
      revenuePaise: 0,
      orderFrequency: 0,
      currentStock: invMap.get(pid) ?? 0,
    };
    cur.quantitySold += Number(qty || 0);
    cur.revenuePaise += Number(rev || 0);
    cur.orderFrequency += 1;
    statsMap.set(pid, cur);
  };

  for (const o of orders) {
    if (!isOrderRecognizedSale(o)) continue;
    for (const it of o.items || []) {
      bump(it.productId, it.name, it.sku, it.imageUrl, it.quantity, it.lineTotalPaise);
    }
  }
  for (const b of posBills) {
    for (const it of b.items || []) {
      bump(it.productId, it.name, it.barcode, undefined, it.quantity, it.lineTotalPaise);
    }
  }

  const allRows = [...statsMap.values()];
  const totalRevenue = allRows.reduce((s, r) => s + r.revenuePaise, 0);

  allRows.sort((a, b) => {
    if (sortBy === 'quantity') return b.quantitySold - a.quantitySold;
    if (sortBy === 'frequency') return b.orderFrequency - a.orderFrequency;
    return b.revenuePaise - a.revenuePaise;
  });

  return {
    sortBy,
    totalRevenuePaise: totalRevenue,
    products: allRows.slice(0, limit).map((r) => ({
      ...r,
      revenueInr: Number((r.revenuePaise / 100).toFixed(2)),
      contributionPct: totalRevenue > 0 ? Number(((r.revenuePaise / totalRevenue) * 100).toFixed(1)) : 0,
    })),
  };
}

/**
 * Chart 6: Customer Growth (Registered New vs Returning Over Time + Separate Guest Walk-in POS Count)
 */
export async function getRetailerCustomerGrowth(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const [allRegisteredOrders, posBillsInWindow] = await Promise.all([
    Order.find({
      sellerType: 'shop',
      sellerId: ctx.shop._id,
      orderType: 'b2c',
      status: { $nin: CANCELLED_STATUSES },
    })
      .select('buyerId createdAt')
      .sort({ createdAt: 1 })
      .lean(),
    PosBill.find({ shopId: ctx.shop._id, createdAt: { $gte: filters.from, $lte: filters.to } })
      .select('customerId createdAt')
      .lean(),
  ]);

  // First appearance timestamp across registered buyers (never counts walk-in POS without customerId as registered!)
  const firstOrderAt = new Map<string, Date>();
  for (const o of allRegisteredOrders) {
    const bid = String(o.buyerId);
    const dt = new Date((o as { createdAt?: Date }).createdAt || 0);
    if (!firstOrderAt.has(bid) || dt < firstOrderAt.get(bid)!) {
      firstOrderAt.set(bid, dt);
    }
  }

  const bucketMap = new Map<string, { period: string; newSet: Set<string>; returningSet: Set<string>; guestPosCount: number }>();
  const ensureBucket = (key: string) => {
    const cur = bucketMap.get(key) || { period: key, newSet: new Set(), returningSet: new Set(), guestPosCount: 0 };
    bucketMap.set(key, cur);
    return cur;
  };

  for (const o of allRegisteredOrders) {
    const dt = new Date((o as { createdAt?: Date }).createdAt || 0);
    if (dt < filters.from || dt > filters.to) continue;
    const key = getIstParts(dt).monthStr;
    const bkt = ensureBucket(key);
    const bid = String(o.buyerId);
    const first = firstOrderAt.get(bid);
    if (first && first >= filters.from && getIstParts(first).monthStr === key) {
      bkt.newSet.add(bid);
    } else {
      bkt.returningSet.add(bid);
    }
  }

  let guestPosTotal = 0;
  for (const b of posBillsInWindow) {
    const dt = new Date((b as { createdAt?: Date }).createdAt || 0);
    const key = getIstParts(dt).monthStr;
    const bkt = ensureBucket(key);
    if (b.customerId) {
      const bid = String(b.customerId);
      const first = firstOrderAt.get(bid);
      if (!first || first >= filters.from) {
        bkt.newSet.add(bid);
      } else {
        bkt.returningSet.add(bid);
      }
    } else {
      guestPosTotal++;
      bkt.guestPosCount += 1;
    }
  }

  const sorted = [...bucketMap.values()].sort((a, b) => a.period.localeCompare(b.period));
  let cumulativeNew = 0;
  const series = sorted.map((b) => {
    const newCount = b.newSet.size;
    const returningCount = b.returningSet.size;
    cumulativeNew += newCount;
    return {
      period: b.period,
      newCustomers: newCount,
      returningCustomers: returningCount,
      totalUniqueActive: new Set([...b.newSet, ...b.returningSet]).size,
      cumulativeTracked: cumulativeNew,
      guestWalkInPosOrders: b.guestPosCount,
    };
  });

  return {
    totalLifetimeRegisteredCustomers: firstOrderAt.size,
    guestWalkInPosOrders: guestPosTotal,
    series,
  };
}

/**
 * Chart 7: Payment Distribution (Strict distinction: Collected vs Uncollected COD vs Failed vs Credit vs Refunded)
 */
export async function getRetailerPaymentDistribution(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const includeOnline = filters.orderType === 'all' || filters.orderType === 'online';
  const includePos = (filters.orderType === 'all' || filters.orderType === 'pos') && !(filters.orderStatus !== 'all' && filters.orderStatus !== 'delivered');

  const [orders, posBills] = await Promise.all([
    includeOnline
      ? Order.find(buildOnlineOrderMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('paymentMode paymentStatus status totalPaise')
          .lean()
      : Promise.resolve([]),
    includePos
      ? PosBill.find(buildPosMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds))
          .select('paymentMode totalPaise')
          .lean()
      : Promise.resolve([]),
  ]);

  const allOrderIds = orders.map((o) => o._id);
  const failedOrRefundedPayments = allOrderIds.length
    ? await Payment.find({ orderId: { $in: allOrderIds }, status: { $in: ['failed', 'refunded'] } })
        .select('mode status amountPaise')
        .lean()
    : [];

  interface MethodStat {
    method: string;
    collectedCount: number;
    collectedPaise: number;
    pendingCodCount: number;
    pendingCodPaise: number;
    failedCount: number;
    failedPaise: number;
    refundedCount: number;
    refundedPaise: number;
    creditUsedCount: number;
    creditUsedPaise: number;
  }

  const map = new Map<string, MethodStat>();
  const ensure = (method: string) => {
    const cur = map.get(method) || {
      method,
      collectedCount: 0,
      collectedPaise: 0,
      pendingCodCount: 0,
      pendingCodPaise: 0,
      failedCount: 0,
      failedPaise: 0,
      refundedCount: 0,
      refundedPaise: 0,
      creditUsedCount: 0,
      creditUsedPaise: 0,
    };
    map.set(method, cur);
    return cur;
  };

  for (const o of orders) {
    const m = ensure(o.paymentMode);
    if (o.status === 'refunded' || o.paymentStatus === 'refunded' || o.paymentStatus === 'refund_pending') {
      m.refundedCount += 1;
      m.refundedPaise += Number(o.totalPaise || 0);
      continue;
    }
    if (o.paymentStatus === 'failed') {
      m.failedCount += 1;
      m.failedPaise += Number(o.totalPaise || 0);
      continue;
    }
    if (CANCELLED_STATUSES.includes(o.status)) continue;

    if (o.paymentMode === 'cash') {
      if (o.status === 'delivered' || o.paymentStatus === 'paid') {
        m.collectedCount += 1;
        m.collectedPaise += Number(o.totalPaise || 0);
      } else {
        // Uncollected COD is strictly separated from collected cash
        m.pendingCodCount += 1;
        m.pendingCodPaise += Number(o.totalPaise || 0);
      }
    } else if (o.paymentMode === 'shopkeeper_credit') {
      m.creditUsedCount += 1;
      m.creditUsedPaise += Number(o.totalPaise || 0);
    } else if (o.paymentStatus === 'paid' || o.paymentStatus === 'authorized') {
      m.collectedCount += 1;
      m.collectedPaise += Number(o.totalPaise || 0);
    }
  }

  for (const b of posBills) {
    const m = ensure(b.paymentMode);
    if (b.paymentMode === 'shopkeeper_credit') {
      m.creditUsedCount += 1;
      m.creditUsedPaise += Number(b.totalPaise || 0);
    } else {
      m.collectedCount += 1;
      m.collectedPaise += Number(b.totalPaise || 0);
    }
  }

  for (const p of failedOrRefundedPayments) {
    const m = ensure(p.mode);
    if (p.status === 'failed' && m.failedCount === 0) {
      m.failedCount += 1;
      m.failedPaise += Number(p.amountPaise || 0);
    }
  }

  const rows = [...map.values()].map((r) => ({
    ...r,
    recognizedPaise: r.collectedPaise + r.creditUsedPaise,
    recognizedCount: r.collectedCount + r.creditUsedCount,
  }));
  const totalRecognized = rows.reduce((s, r) => s + r.recognizedPaise, 0);

  return {
    totalRecognizedPaise: totalRecognized,
    methods: rows
      .map((r) => ({
        ...r,
        percentage: totalRecognized > 0 ? Number(((r.recognizedPaise / totalRecognized) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.recognizedPaise - a.recognizedPaise),
  };
}

/**
 * Operational Section A: Recent Customer Orders (Paginated + State Machine Actions)
 */
export async function getRetailerRecentOrders(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const filters = computeRetailerDateWindow(query);
  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(25, Math.max(5, Number(query.limit || 8)));
  const categoryProdIds = await resolveCategoryProductIds(ctx.shop._id, filters.categoryId);
  const match = buildOnlineOrderMatch(ctx.shop._id, filters, filters.from, filters.to, categoryProdIds);

  const [total, orders] = await Promise.all([
    Order.countDocuments(match),
    Order.find(match)
      .populate('buyerId', 'fullName mobile')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('orderNumber buyerId totalPaise paymentMode paymentStatus status deliveryAddress createdAt')
      .lean(),
  ]);

  return {
    page,
    limit,
    total,
    orders: orders.map((o) => ({
      ...o,
      allowedNextStatuses: SHOPKEEPER_ORDER_TRANSITIONS[o.status] || [],
    })),
  };
}

/**
 * Operational Section B: Recent Wholesale Purchases (B2B POs)
 */
export async function getRetailerRecentPurchases(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const visibility = getVisibility(ctx);
  if (!visibility.canViewWholesale) {
    return { authorized: false, page: 1, limit: 8, total: 0, purchases: [] };
  }
  const filters = computeRetailerDateWindow(query);
  const page = Math.max(1, Number(query.page || 1));
  const limit = Math.min(25, Math.max(5, Number(query.limit || 8)));
  const match = { orderType: 'b2b', buyerId: ctx.shop.ownerId, createdAt: { $gte: filters.from, $lte: filters.to } };

  const [total, purchases, grnReceipts] = await Promise.all([
    Order.countDocuments(match),
    Order.find(match)
      .populate('sellerId', 'companyName city')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .select('orderNumber sellerId totalPaise paymentMode paymentStatus status createdAt')
      .lean(),
    RetailerB2BPurchaseReceipt.find({ shopId: ctx.shop._id }).select('orderId').lean(),
  ]);

  const grnSet = new Set(grnReceipts.map((g) => String(g.orderId)));
  return {
    authorized: true,
    page,
    limit,
    total,
    purchases: purchases.map((p) => ({
      ...p,
      pendingGrn: ['delivered', 'partially_delivered'].includes(p.status) && !grnSet.has(String(p._id)),
    })),
  };
}

/**
 * Operational Section C: Low Stock Alerts (Strict tenant isolation + deduplication)
 */
export async function getRetailerLowStockAlerts(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const visibility = getVisibility(ctx);
  if (!visibility.canViewInventory) {
    return { authorized: false, items: [] };
  }
  const limit = Math.min(30, Math.max(5, Number(query.limit || 12)));
  const [products, inventories] = await Promise.all([
    Product.find({
      sellerType: 'shop',
      sellerId: ctx.shop._id,
      isActive: { $ne: false },
      status: { $nin: ['inactive', 'archived', 'rejected', 'discontinued'] },
    })
      .select('_id name sku unit packSize')
      .lean(),
    Inventory.find({ sellerType: 'shop', sellerId: ctx.shop._id })
      .select('productId totalStock reservedStock availableStock lowStockThreshold batches')
      .lean(),
  ]);

  const prodMap = new Map(products.map((p) => [String(p._id), p]));
  const alerts: Array<{
    productId: string;
    name: string;
    sku: string;
    unit: string;
    availableStock: number;
    reservedStock: number;
    reorderThreshold: number;
    stockStatus: 'out_of_stock' | 'low_stock';
  }> = [];

  const seen = new Set<string>();
  for (const inv of inventories) {
    const pid = String(inv.productId);
    if (seen.has(pid)) continue;
    const prod = prodMap.get(pid);
    if (!prod) continue;
    seen.add(pid);
    const available = Math.max(0, Number(inv.totalStock || 0) - Number(inv.reservedStock || 0));
    const threshold = Number(inv.lowStockThreshold || 10);
    if (available <= threshold) {
      alerts.push({
        productId: pid,
        name: prod.name,
        sku: prod.sku,
        unit: prod.unit || 'pack',
        availableStock: available,
        reservedStock: Number(inv.reservedStock || 0),
        reorderThreshold: threshold,
        stockStatus: available <= 0 ? 'out_of_stock' : 'low_stock',
      });
    }
  }

  alerts.sort((a, b) => a.availableStock - b.availableStock);
  return { authorized: true, totalAlerts: alerts.length, items: alerts.slice(0, limit) };
}

/**
 * Operational Section D: Credit Due Dates Summary (Customer Receivables vs Wholesaler Payables Strictly Separate!)
 */
export async function getRetailerCreditSummary(ctx: RetailerShopAccessContext) {
  const visibility = getVisibility(ctx);
  const now = Date.now();

  let customerReceivablesDue: Array<{
    id: string;
    partyName: string;
    mobile?: string;
    outstandingPaise: number;
    dueDate?: Date;
    daysDelta: number | null;
    status: 'overdue' | 'due_soon' | 'upcoming';
  }> = [];

  let wholesalerPayablesDue: Array<{
    id: string;
    partyName: string;
    city?: string;
    outstandingPaise: number;
    dueDate?: Date;
    daysDelta: number | null;
    status: 'overdue' | 'due_soon' | 'upcoming';
  }> = [];

  if (visibility.canViewCustomerCredit) {
    const [obs, accounts] = await Promise.all([
      ShopkeeperRepaymentObligation.find({
        shopId: ctx.shop._id,
        status: { $in: ['open', 'partial', 'overdue'] },
        remainingPaise: { $gt: 0 },
      })
        .populate('customerId', 'fullName mobile')
        .sort({ dueDate: 1 })
        .limit(12)
        .lean(),
      ShopkeeperCreditAccount.find({ shopId: ctx.shop._id, outstandingPaise: { $gt: 0 } })
        .populate('customerId', 'fullName mobile')
        .sort({ nextDueDate: 1 })
        .limit(12)
        .lean(),
    ]);

    if (obs.length > 0) {
      customerReceivablesDue = obs.map((o) => {
        const cust = o.customerId as unknown as { fullName?: string; mobile?: string } | null;
        const daysDelta = o.dueDate ? Math.ceil((new Date(o.dueDate).getTime() - now) / 86400_000) : null;
        return {
          id: String(o._id),
          partyName: cust?.fullName || 'Customer',
          mobile: cust?.mobile,
          outstandingPaise: o.remainingPaise,
          dueDate: o.dueDate,
          daysDelta,
          status: daysDelta !== null && daysDelta < 0 ? 'overdue' : daysDelta !== null && daysDelta <= 3 ? 'due_soon' : 'upcoming',
        };
      });
    } else {
      customerReceivablesDue = accounts.map((a) => {
        const cust = a.customerId as unknown as { fullName?: string; mobile?: string } | null;
        const daysDelta = a.nextDueDate ? Math.ceil((new Date(a.nextDueDate).getTime() - now) / 86400_000) : null;
        return {
          id: String(a._id),
          partyName: cust?.fullName || 'Customer',
          mobile: cust?.mobile,
          outstandingPaise: a.outstandingPaise,
          dueDate: a.nextDueDate,
          daysDelta,
          status: daysDelta !== null && daysDelta < 0 ? 'overdue' : daysDelta !== null && daysDelta <= 3 ? 'due_soon' : 'upcoming',
        };
      });
    }
  }

  if (visibility.canViewWholesalerCredit) {
    const supplierAccts = await SupplierCreditAccount.find({
      buyerId: ctx.shop.ownerId,
      outstandingPaise: { $gt: 0 },
    })
      .populate('wholesalerId', 'companyName city')
      .sort({ nextDueDate: 1 })
      .limit(12)
      .lean();

    wholesalerPayablesDue = supplierAccts.map((a) => {
      const ws = a.wholesalerId as unknown as { companyName?: string; city?: string } | null;
      const daysDelta = a.nextDueDate ? Math.ceil((new Date(a.nextDueDate).getTime() - now) / 86400_000) : null;
      return {
        id: String(a._id),
        partyName: ws?.companyName || 'Wholesaler',
        city: ws?.city,
        outstandingPaise: a.outstandingPaise,
        dueDate: a.nextDueDate,
        daysDelta,
        status: daysDelta !== null && daysDelta < 0 ? 'overdue' : daysDelta !== null && daysDelta <= 5 ? 'due_soon' : 'upcoming',
      };
    });
  }

  return {
    customerReceivablesAuthorized: visibility.canViewCustomerCredit,
    wholesalerPayablesAuthorized: visibility.canViewWholesalerCredit,
    customerReceivablesDue,
    wholesalerPayablesDue,
  };
}

/**
 * Operational Section E: Recent Financial Transactions
 */
export async function getRetailerRecentTransactions(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const visibility = getVisibility(ctx);
  if (!visibility.canViewFinance && !visibility.canViewOrders && !visibility.canManagePos) {
    return { authorized: false, transactions: [] };
  }
  const filters = computeRetailerDateWindow(query);
  const limit = Math.min(25, Math.max(5, Number(query.limit || 12)));

  const shopOrderIds = await Order.find({
    sellerType: 'shop',
    sellerId: ctx.shop._id,
    orderType: 'b2c',
  })
    .select('_id')
    .lean()
    .then((docs) => docs.map((d) => d._id));

  const [payments, posBills, settlements, khataTxns, supplierTxns] = await Promise.all([
    shopOrderIds.length
      ? Payment.find({ orderId: { $in: shopOrderIds }, createdAt: { $gte: filters.from, $lte: filters.to } })
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
      : Promise.resolve([]),
    PosBill.find({ shopId: ctx.shop._id, createdAt: { $gte: filters.from, $lte: filters.to } })
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean(),
    visibility.canViewFinance
      ? Settlement.find({ sellerType: 'shop', sellerId: ctx.shop._id, createdAt: { $gte: filters.from, $lte: filters.to } })
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
      : Promise.resolve([]),
    visibility.canViewCustomerCredit
      ? ShopkeeperCreditTransaction.find({ shopId: ctx.shop._id, createdAt: { $gte: filters.from, $lte: filters.to } })
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
      : Promise.resolve([]),
    visibility.canViewWholesalerCredit
      ? SupplierCreditTransaction.find({ buyerId: ctx.shop.ownerId, createdAt: { $gte: filters.from, $lte: filters.to } })
          .sort({ createdAt: -1 })
          .limit(limit)
          .lean()
      : Promise.resolve([]),
  ]);

  const txns: Array<{
    id: string;
    ref: string;
    type: string;
    amountPaise: number;
    method: string;
    status: string;
    date: Date;
    targetTab: string;
  }> = [];

  for (const p of payments) {
    txns.push({
      id: String(p._id),
      ref: p.paymentRef,
      type: 'b2c_payment',
      amountPaise: p.amountPaise,
      method: p.mode,
      status: p.status,
      date: new Date((p as { createdAt?: Date }).createdAt || 0),
      targetTab: 'b2c_orders',
    });
  }
  for (const b of posBills) {
    txns.push({
      id: String(b._id),
      ref: b.billNumber,
      type: 'pos_sale',
      amountPaise: b.totalPaise,
      method: b.paymentMode,
      status: 'completed',
      date: new Date((b as { createdAt?: Date }).createdAt || 0),
      targetTab: 'pos',
    });
  }
  for (const s of settlements) {
    txns.push({
      id: String(s._id),
      ref: s.settlementRef,
      type: 'payout_settlement',
      amountPaise: s.netPayablePaise,
      method: s.utrNumber ? `UTR ${s.utrNumber}` : 'bank_transfer',
      status: s.status,
      date: new Date(s.settledAt || s.createdAt || 0),
      targetTab: 'finance',
    });
  }
  for (const k of khataTxns) {
    txns.push({
      id: String(k._id),
      ref: k.transactionRef,
      type: `khata_${k.type}`,
      amountPaise: k.amountPaise,
      method: k.paymentMethod || 'shopkeeper_credit',
      status: k.verificationStatus || 'verified',
      date: new Date((k as { createdAt?: Date }).createdAt || 0),
      targetTab: 'khata',
    });
  }
  for (const st of supplierTxns) {
    txns.push({
      id: String(st._id),
      ref: st.transactionRef,
      type: `b2b_credit_${st.type}`,
      amountPaise: st.amountPaise,
      method: 'supplier_credit',
      status: 'posted',
      date: new Date((st as { createdAt?: Date }).createdAt || 0),
      targetTab: 'wholesale_credit',
    });
  }

  txns.sort((a, b) => b.date.getTime() - a.date.getTime());
  return { authorized: true, transactions: txns.slice(0, limit) };
}

/**
 * Operational Section F: Recent Business Activity (Audit + Domain Event Outbox scoped strictly to this shop)
 */
export async function getRetailerRecentActivity(ctx: RetailerShopAccessContext, query: Record<string, unknown>) {
  const limit = Math.min(25, Math.max(5, Number(query.limit || 12)));
  const shopIdStr = String(ctx.shop._id);
  const ownerIdStr = String(ctx.shop.ownerId);

  const [auditLogs, domainEvents] = await Promise.all([
    RetailerStaffAuditLog.find({ shopId: ctx.shop._id }).sort({ createdAt: -1 }).limit(limit).lean(),
    DomainEventOutbox.find({
      $or: [{ targetUserIds: ownerIdStr }, { 'payload.shopId': shopIdStr }],
    })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('eventId eventType aggregateType aggregateId payload createdAt')
      .lean(),
  ]);

  const combined = [
    ...auditLogs.map((a) => ({
      id: String(a._id),
      kind: 'staff_audit',
      action: a.action,
      module: a.module,
      actor: `${a.actorName} (${a.roleCode})`,
      ref: a.resourceId || a.resourceType || '',
      timestamp: new Date((a as { createdAt?: Date }).createdAt || 0),
    })),
    ...domainEvents.map((e) => ({
      id: String(e._id),
      kind: 'domain_event',
      action: e.eventType,
      module: e.aggregateType,
      actor: 'Real-Time Sync',
      ref: e.aggregateId,
      timestamp: new Date((e as { createdAt?: Date }).createdAt || 0),
    })),
  ]
    .sort((a, b) => b.timestamp.getTime() - a.timestamp.getTime())
    .slice(0, limit);

  return { activities: combined };
}

/**
 * Full consolidated bundle used when loading `/api/shopkeeper/erp/dashboard` or `/api/retailer/dashboard/consolidated`
 */
export async function buildConsolidatedRetailerDashboard(
  ctx: RetailerShopAccessContext,
  query: Record<string, unknown>
) {
  const [
    overview,
    salesTrends,
    monthlyRevenue,
    orderStatus,
    categorySales,
    topProducts,
    customerGrowth,
    paymentDistribution,
    recentOrders,
    recentPurchases,
    lowStockAlerts,
    creditSummary,
    recentTransactions,
    recentActivity,
  ] = await Promise.all([
    getRetailerOverviewSummary(ctx, query),
    getRetailerSalesTrends(ctx, query),
    getRetailerMonthlyRevenue(ctx, query),
    getRetailerOrderStatusDistribution(ctx, query),
    getRetailerCategorySales(ctx, query),
    getRetailerTopProducts(ctx, query),
    getRetailerCustomerGrowth(ctx, query),
    getRetailerPaymentDistribution(ctx, query),
    getRetailerRecentOrders(ctx, query),
    getRetailerRecentPurchases(ctx, query),
    getRetailerLowStockAlerts(ctx, query),
    getRetailerCreditSummary(ctx),
    getRetailerRecentTransactions(ctx, query),
    getRetailerRecentActivity(ctx, query),
  ]);

  const finKpis = overview.kpis.finance as Record<string, Record<string, unknown> | boolean>;
  const commObj = finKpis.authorized ? (finKpis.commission as Record<string, unknown> | undefined) : undefined;
  const netObj = finKpis.authorized ? (finKpis.netEarnings as Record<string, unknown> | undefined) : undefined;
  const pendObj = finKpis.authorized ? (finKpis.pendingPayout as Record<string, unknown> | undefined) : undefined;
  const availObj = finKpis.authorized ? (finKpis.availableBalance as Record<string, unknown> | undefined) : undefined;
  const ccObj = overview.kpis.customerCredit as Record<string, unknown>;
  const wcObj = overview.kpis.wholesalerCredit as Record<string, unknown>;

  return {
    ...overview,
    // Backward-compatible summary fields consumed by existing regression suites
    b2cMetrics: {
      grossRevenuePaise: overview.kpis.totalSales.valuePaise,
      onlineRevenuePaise: overview.kpis.totalSales.grossOnlinePaise,
      posRevenuePaise: overview.kpis.totalSales.grossPosPaise,
      totalOrders: overview.kpis.totalOrders.onlineCount,
      posBillsCount: overview.kpis.totalOrders.posCount,
      deliveredCount: overview.kpis.completedOrders.onlineDeliveredCount,
      pendingCount: overview.kpis.pendingOrders.count,
      averageOrderValuePaise: overview.kpis.averageOrderValue.valuePaise,
      activeProducts: overview.kpis.lowStockProducts.activeCatalogCount,
    },
    b2bMetrics: {
      totalPurchaseOrders: recentPurchases.total,
    },
    financeMetrics: {
      authorized: finKpis.authorized,
      platformCommissionPaise: Number(commObj?.totalPaise || 0),
      netB2cAfterCommissionPaise: Number(netObj?.totalPaise || 0),
      settledPayoutPaise: Number(availObj?.settledTotalPaise || 0),
      pendingPayoutPaise: Number(pendObj?.totalPaise || 0),
      availableBalancePaise: Number(availObj?.availablePaise || 0),
      customerKhataReceivablePaise: Number(ccObj?.outstandingPaise || 0),
      wholesalerCreditPayablePaise: Number(wcObj?.outstandingPaise || 0),
    },
    inventoryAlerts: {
      lowStockCount: overview.kpis.lowStockProducts.count,
      outOfStockCount: overview.kpis.lowStockProducts.outOfStockCount,
    },
    charts: {
      salesTrends,
      monthlyRevenue,
      orderStatus,
      categorySales,
      topProducts,
      customerGrowth,
      paymentDistribution,
    },
    sections: {
      recentOrders,
      recentPurchases,
      lowStockAlerts,
      creditSummary,
      recentTransactions,
      recentActivity,
    },
  };
}
