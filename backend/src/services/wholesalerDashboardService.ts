import { Types } from 'mongoose';
import { Inventory, Product } from '../models/Catalog.js';
import { CommissionHold, CommissionTransaction } from '../models/CommissionManagement.js';
import {
  Payment,
  Refund,
  Settlement,
  SupplierCreditAccount,
  SupplierCreditTransaction,
} from '../models/Finance.js';
import { Order } from '../models/Orders.js';
import { RetailerRelationship } from '../models/WholesalerErp.js';
import { AppError } from '../utils/errors.js';

const IST_OFFSET_MS = 5.5 * 3600 * 1000;
const IST_TZ = '+05:30';

export type DashboardRange =
  | 'today'
  | 'yesterday'
  | '7d'
  | '30d'
  | '90d'
  | 'this_month'
  | 'last_month'
  | 'this_year'
  | 'custom';

function getIstParts(d: Date) {
  const ist = new Date(d.getTime() + IST_OFFSET_MS);
  return {
    year: ist.getUTCFullYear(),
    month: ist.getUTCMonth(), // 0-indexed
    day: ist.getUTCDate(),
    dayStr: ist.toISOString().slice(0, 10),
    monthStr: ist.toISOString().slice(0, 7),
    yearStr: String(ist.getUTCFullYear()),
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
    return endOfDay ? istEndOfDay(y, m, d) : istStartOfDay(y, m, d);
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) {
    throw new AppError(400, 'Invalid date filter format', 'INVALID_DATE_RANGE');
  }
  const parts = getIstParts(parsed);
  return endOfDay ? istEndOfDay(parts.year, parts.month, parts.day) : istStartOfDay(parts.year, parts.month, parts.day);
}

export function computeWholesalerDateWindow(query: Record<string, unknown>) {
  const rawRange = String(query.range || 'this_month').toLowerCase();
  const allowed: Set<string> = new Set([
    'today',
    'yesterday',
    '7d',
    '30d',
    '90d',
    'this_month',
    'last_month',
    'this_year',
    'custom',
  ]);
  const range = (allowed.has(rawRange) ? rawRange : 'this_month') as DashboardRange;

  const now = new Date();
  const todayIst = getIstParts(now);

  let from: Date;
  let to: Date = istEndOfDay(todayIst.year, todayIst.month, todayIst.day);

  if (range === 'today') {
    from = istStartOfDay(todayIst.year, todayIst.month, todayIst.day);
  } else if (range === 'yesterday') {
    const yDate = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 1));
    from = istStartOfDay(yDate.getUTCFullYear(), yDate.getUTCMonth(), yDate.getUTCDate());
    to = istEndOfDay(yDate.getUTCFullYear(), yDate.getUTCMonth(), yDate.getUTCDate());
  } else if (range === '7d') {
    const sDate = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 6));
    from = istStartOfDay(sDate.getUTCFullYear(), sDate.getUTCMonth(), sDate.getUTCDate());
  } else if (range === '30d') {
    const sDate = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 29));
    from = istStartOfDay(sDate.getUTCFullYear(), sDate.getUTCMonth(), sDate.getUTCDate());
  } else if (range === '90d') {
    const sDate = new Date(Date.UTC(todayIst.year, todayIst.month, todayIst.day - 89));
    from = istStartOfDay(sDate.getUTCFullYear(), sDate.getUTCMonth(), sDate.getUTCDate());
  } else if (range === 'last_month') {
    const firstPrev = new Date(Date.UTC(todayIst.year, todayIst.month - 1, 1));
    const lastPrev = new Date(Date.UTC(todayIst.year, todayIst.month, 0));
    from = istStartOfDay(firstPrev.getUTCFullYear(), firstPrev.getUTCMonth(), firstPrev.getUTCDate());
    to = istEndOfDay(lastPrev.getUTCFullYear(), lastPrev.getUTCMonth(), lastPrev.getUTCDate());
  } else if (range === 'this_year') {
    from = istStartOfDay(todayIst.year, 0, 1);
  } else if (range === 'custom') {
    if (!query.from || !query.to) {
      throw new AppError(400, 'Both "from" and "to" dates are required for custom range', 'INVALID_DATE_RANGE');
    }
    from = parseYmdIstBoundary(String(query.from), false);
    to = parseYmdIstBoundary(String(query.to), true);
    if (from.getTime() > to.getTime()) {
      throw new AppError(400, '"from" date cannot be after "to" date', 'INVALID_DATE_RANGE');
    }
  } else {
    // this_month
    from = istStartOfDay(todayIst.year, todayIst.month, 1);
  }

  return { range, from, to, timezone: 'Asia/Kolkata' };
}

const COMPLETED_STATUSES = ['delivered', 'partially_delivered'];
const CANCELLED_STATUSES = ['cancelled', 'rejected'];
const PENDING_STATUSES = [
  'pending',
  'pending_acceptance',
  'confirmed',
  'accepted',
  'processing',
  'packed',
  'ready_for_pickup',
  'dispatched',
  'out_for_delivery',
];

const RECOGNIZED_MATCH = {
  status: { $nin: ['cancelled', 'rejected', 'refunded'] },
  $or: [{ status: { $in: COMPLETED_STATUSES } }, { paymentStatus: 'paid' }],
};

export async function buildWholesalerLiveDashboard(
  wholesalerId: Types.ObjectId,
  query: Record<string, unknown>
) {
  const { range, from, to, timezone } = computeWholesalerDateWindow(query);
  const topLimitRaw = Number(query.topLimit || 10);
  const topLimit = topLimitRaw === 5 ? 5 : topLimitRaw === 20 ? 20 : 10;
  const monthlyMode = String(query.monthlyMode || 'monthly').toLowerCase() === 'yearly' ? 'yearly' : 'monthly';

  const now = new Date();
  const istNow = getIstParts(now);
  const todayStart = istStartOfDay(istNow.year, istNow.month, istNow.day);
  const todayEnd = istEndOfDay(istNow.year, istNow.month, istNow.day);
  const monthStart = istStartOfDay(istNow.year, istNow.month, 1);

  const wsOrderScope = { sellerType: 'wholesaler', sellerId: wholesalerId };

  // Collect all wholesaler order IDs & refund totals cleanly
  const allOrderIdsDocs = await Order.find(wsOrderScope).select('_id buyerId status').lean();
  const allOrderIds = allOrderIdsDocs.map((o) => o._id);
  const uniqueOrderBuyerIds = new Set(allOrderIdsDocs.map((o) => String(o.buyerId)));

  const [
    lifetimeRevAgg,
    todayRevAgg,
    monthRevAgg,
    periodOrderStatsAgg,
    refundsAgg,
    retailerRels,
    totalProductsCount,
    approvedProductsCount,
    lowStockCount,
    commissionAgg,
    settlements,
    activeHoldsAgg,
    creditAccounts,
    creditTxnsAll,
    dailySalesAgg,
    monthlyRevAgg,
    yearlyRevAgg,
    orderTrendsAgg,
    retailerRevAgg,
    categorySalesAgg,
    topProductsAgg,
    periodPayments,
    periodRepayments,
  ] = await Promise.all([
    // 1. Lifetime recognized wholesaler revenue (ex-cancelled/unpaid)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH } },
      {
        $group: {
          _id: null,
          netRevenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
          grossGmvPaise: { $sum: '$totalPaise' },
        },
      },
    ]),
    // 2. Today's recognized revenue (IST business day)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: todayStart, $lte: todayEnd } } },
      {
        $group: {
          _id: null,
          netRevenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
        },
      },
    ]),
    // 3. Monthly recognized revenue (IST calendar month)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: monthStart, $lte: todayEnd } } },
      {
        $group: {
          _id: null,
          netRevenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
        },
      },
    ]),
    // 7-10. Period Orders breakdown (strictly scoped to [from, to])
    Order.aggregate([
      { $match: { ...wsOrderScope, createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: null,
          totalOrders: { $sum: 1 },
          pendingOrders: { $sum: { $cond: [{ $in: ['$status', PENDING_STATUSES] }, 1, 0] } },
          completedOrders: { $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, 1, 0] } },
          cancelledOrders: { $sum: { $cond: [{ $in: ['$status', CANCELLED_STATUSES] }, 1, 0] } },
        },
      },
    ]),
    // Processed / approved refunds on wholesaler orders
    Refund.aggregate([
      { $match: { orderId: { $in: allOrderIds }, status: { $in: ['processed', 'successful', 'approved'] } } },
      {
        $group: {
          _id: null,
          totalRefundedPaise: { $sum: '$amountPaise' },
          todayRefundedPaise: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', todayStart] }, { $lte: ['$createdAt', todayEnd] }] },
                '$amountPaise',
                0,
              ],
            },
          },
          monthRefundedPaise: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', monthStart] }, { $lte: ['$createdAt', todayEnd] }] },
                '$amountPaise',
                0,
              ],
            },
          },
          rangeRefundedPaise: {
            $sum: {
              $cond: [
                { $and: [{ $gte: ['$createdAt', from] }, { $lte: ['$createdAt', to] }] },
                '$amountPaise',
                0,
              ],
            },
          },
        },
      },
    ]),
    // 4-6. Unique retailer relationships
    RetailerRelationship.find({ wholesalerId }).select('buyerId status approvedAt createdAt').lean(),
    // 11. Products
    Product.countDocuments({ sellerType: 'wholesaler', sellerId: wholesalerId, status: { $ne: 'rejected' } }),
    Product.countDocuments({ sellerType: 'wholesaler', sellerId: wholesalerId, isActive: true, moderationStatus: 'approved' }),
    // 12. Low Stock (totalStock - reservedStock <= lowStockThreshold)
    Inventory.countDocuments({
      sellerType: 'wholesaler',
      sellerId: wholesalerId,
      $expr: {
        $lte: [
          { $max: [0, { $subtract: [{ $ifNull: ['$totalStock', 0] }, { $ifNull: ['$reservedStock', 0] }] }] },
          { $ifNull: ['$lowStockThreshold', 20] },
        ],
      },
    }),
    // 13. Central Commission Management Ledger (Authoritative)
    CommissionTransaction.aggregate([
      {
        $match: {
          $or: [{ sellerType: 'wholesaler', sellerId: wholesalerId }, { wholesalerId }],
          status: { $in: ['pending', 'eligible', 'earned', 'partially_reversed', 'settled', 'on_hold'] },
        },
      },
      {
        $group: {
          _id: null,
          totalCommissionPaise: { $sum: { $max: [0, '$netCommissionPaise'] } },
          reversedCommissionPaise: { $sum: { $ifNull: ['$reversedAmountPaise', 0] } },
        },
      },
    ]),
    // 14-15. Settlements
    Settlement.find({ sellerType: 'wholesaler', sellerId: wholesalerId }).select('status netPayablePaise').lean(),
    // Active commission holds for wholesaler
    CommissionHold.aggregate([
      { $match: { sellerId: wholesalerId, status: 'active' } },
      { $lookup: { from: 'commissiontransactions', localField: 'commissionTransactionId', foreignField: '_id', as: 'tx' } },
      { $unwind: { path: '$tx', preserveNullAndEmptyArrays: true } },
      { $group: { _id: null, heldPaise: { $sum: { $ifNull: ['$tx.netCommissionPaise', 0] } } } },
    ]),
    // 17-18 & Chart 7: Credit accounts
    SupplierCreditAccount.find({ wholesalerId, status: { $ne: 'rejected' } })
      .populate('buyerId', 'fullName mobile')
      .lean(),
    // 16: Posted credit transactions
    SupplierCreditTransaction.find({ wholesalerId }).select('type amountPaise createdAt').lean(),
    // Chart 1: Daily Sales (IST grouped, [from, to])
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: IST_TZ } },
          revenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    // Chart 2 (Monthly): Calendar months with actual transactions (never fabricated)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m', date: '$createdAt', timezone: IST_TZ } },
          revenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    // Chart 2 (Yearly): Calendar years with actual transactions
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y', date: '$createdAt', timezone: IST_TZ } },
          revenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    // Chart 3: Order Trends over time
    Order.aggregate([
      { $match: { ...wsOrderScope, createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: IST_TZ } },
          total: { $sum: 1 },
          pending: { $sum: { $cond: [{ $in: ['$status', PENDING_STATUSES] }, 1, 0] } },
          completed: { $sum: { $cond: [{ $in: ['$status', COMPLETED_STATUSES] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $in: ['$status', CANCELLED_STATUSES] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
    // Chart 4: Retailer-wise Revenue
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: from, $lte: to } } },
      {
        $group: {
          _id: '$buyerId',
          revenuePaise: {
            $sum: { $ifNull: ['$sellerPayablePaise', { $subtract: ['$totalPaise', { $ifNull: ['$platformFeePaise', 0] }] }] },
          },
          orders: { $sum: 1 },
        },
      },
      { $sort: { revenuePaise: -1 } },
      { $limit: 10 },
      { $lookup: { from: 'users', localField: '_id', foreignField: '_id', as: 'buyer' } },
      { $unwind: { path: '$buyer', preserveNullAndEmptyArrays: true } },
    ]),
    // Chart 5: Category-wise Sales (handles variants via product lookup without duplicate category counting)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: from, $lte: to } } },
      { $unwind: '$items' },
      { $lookup: { from: 'products', localField: 'items.productId', foreignField: '_id', as: 'prod' } },
      { $unwind: { path: '$prod', preserveNullAndEmptyArrays: true } },
      { $lookup: { from: 'categories', localField: 'prod.categoryId', foreignField: '_id', as: 'cat' } },
      { $unwind: { path: '$cat', preserveNullAndEmptyArrays: true } },
      {
        $group: {
          _id: { $ifNull: ['$cat._id', 'uncategorized'] },
          category: { $first: { $ifNull: ['$cat.name', 'Wholesale Grocery'] } },
          revenuePaise: { $sum: '$items.lineTotalPaise' },
          qty: { $sum: '$items.quantity' },
        },
      },
      { $sort: { revenuePaise: -1 } },
    ]),
    // Chart 6: Top-selling Products (Top 5 / 10 / 20 with image & order count)
    Order.aggregate([
      { $match: { ...wsOrderScope, ...RECOGNIZED_MATCH, createdAt: { $gte: from, $lte: to } } },
      { $unwind: '$items' },
      {
        $group: {
          _id: '$items.productId',
          name: { $first: '$items.name' },
          sku: { $first: '$items.sku' },
          qty: { $sum: '$items.quantity' },
          revenuePaise: { $sum: '$items.lineTotalPaise' },
          orderIds: { $addToSet: '$_id' },
        },
      },
      { $lookup: { from: 'products', localField: '_id', foreignField: '_id', as: 'prod' } },
      { $unwind: { path: '$prod', preserveNullAndEmptyArrays: true } },
      {
        $project: {
          productId: '$_id',
          name: { $ifNull: ['$prod.name', '$name'] },
          sku: { $ifNull: ['$prod.sku', '$sku'] },
          image: { $arrayElemAt: ['$prod.images', 0] },
          qty: 1,
          revenuePaise: 1,
          ordersCount: { $size: '$orderIds' },
        },
      },
      { $sort: { revenuePaise: -1 } },
      { $limit: topLimit },
    ]),
    // Chart 8: Payments & Repayments within selected range
    Payment.find({ orderId: { $in: allOrderIds }, createdAt: { $gte: from, $lte: to } })
      .select('paymentRef mode amountPaise status createdAt')
      .lean(),
    SupplierCreditTransaction.find({ wholesalerId, type: 'repayment', createdAt: { $gte: from, $lte: to } })
      .select('transactionRef paymentMethod amountPaise createdAt')
      .lean(),
  ]);

  const refSummary = refundsAgg[0] || {
    totalRefundedPaise: 0,
    todayRefundedPaise: 0,
    monthRefundedPaise: 0,
    rangeRefundedPaise: 0,
  };

  // Revenue KPIs (net wholesaler revenue less refunds)
  const rawTotalRev = lifetimeRevAgg[0]?.netRevenuePaise || 0;
  const totalRevenuePaise = Math.max(0, rawTotalRev - (refSummary.totalRefundedPaise || 0));
  const todayRevenuePaise = Math.max(0, (todayRevAgg[0]?.netRevenuePaise || 0) - (refSummary.todayRefundedPaise || 0));
  const monthlyRevenuePaise = Math.max(0, (monthRevAgg[0]?.netRevenuePaise || 0) - (refSummary.monthRefundedPaise || 0));

  // Retailer KPIs
  const uniqueRetailerIds = new Set([...uniqueOrderBuyerIds, ...retailerRels.map((r) => String(r.buyerId))]);
  const totalRetailers = uniqueRetailerIds.size;
  const activeRetailers = retailerRels.filter((r) => r.status === 'active' || r.status === 'approved').length;
  const newRetailers = retailerRels.filter((r) => {
    if (!(r.status === 'active' || r.status === 'approved')) return false;
    const dt = new Date(r.approvedAt || (r as { createdAt?: Date }).createdAt || 0);
    return dt >= from && dt <= to;
  }).length;
  const relByBuyer = new Map(retailerRels.map((r) => [String(r.buyerId), String(r._id)]));

  // Order KPIs
  const ordStats = periodOrderStatsAgg[0] || {
    totalOrders: 0,
    pendingOrders: 0,
    completedOrders: 0,
    cancelledOrders: 0,
  };

  // Commission & Settlement KPIs
  const totalCommissionPaise = commissionAgg[0]?.totalCommissionPaise || 0;
  const reversedCommissionPaise = commissionAgg[0]?.reversedCommissionPaise || 0;
  const completedSettlementPaise = settlements
    .filter((s) => s.status === 'settled' || s.status === 'reconciled')
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
  const pendingSettlementPaise = settlements
    .filter((s) => ['pending', 'processing', 'on_hold'].includes(s.status))
    .reduce((sum, s) => sum + (s.netPayablePaise || 0), 0);
  const heldPaise = activeHoldsAgg[0]?.heldPaise || 0;
  const availableBalancePaise = Math.max(
    0,
    totalRevenuePaise - completedSettlementPaise - pendingSettlementPaise - heldPaise
  );

  // Credit KPIs (16 from transactions, 17-18 from accounts)
  const creditSalesPaise = creditTxnsAll
    .filter((t) => t.type === 'credit_sale')
    .reduce((s, t) => s + (t.amountPaise || 0), 0);
  const creditReversalsPaise = creditTxnsAll
    .filter((t) => t.type === 'reversal')
    .reduce((s, t) => s + (t.amountPaise || 0), 0);
  const creditIssuedPaise = Math.max(0, creditSalesPaise - creditReversalsPaise);
  const creditOutstandingPaise = creditAccounts.reduce((s, a) => s + Math.max(0, a.outstandingPaise || 0), 0);
  const overdueAmountPaise = creditAccounts
    .filter((a) => (a.outstandingPaise || 0) > 0 && a.nextDueDate && new Date(a.nextDueDate) < now)
    .reduce((s, a) => s + (a.outstandingPaise || 0), 0);

  // Chart 5 Percentage contribution
  const totalCatRev = categorySalesAgg.reduce((s, c) => s + (c.revenuePaise || 0), 0);
  const categorySales = categorySalesAgg.map((c) => ({
    categoryId: String(c._id),
    category: c.category,
    revenuePaise: c.revenuePaise || 0,
    qty: c.qty || 0,
    percentage: totalCatRev > 0 ? Number((((c.revenuePaise || 0) / totalCatRev) * 100).toFixed(1)) : 0,
  }));

  // Chart 7 Credit Utilization
  const totalCreditLimitPaise = creditAccounts
    .filter((a) => a.status === 'active')
    .reduce((s, a) => s + Math.max(0, a.creditLimitPaise || 0), 0);
  const availableCreditPaise = Math.max(0, totalCreditLimitPaise - creditOutstandingPaise);
  const utilizationPct =
    totalCreditLimitPaise > 0 ? Number(Math.min(100, (creditOutstandingPaise / totalCreditLimitPaise) * 100).toFixed(1)) : 0;

  const creditUtilizationAccounts = creditAccounts.slice(0, 10).map((a) => {
    const limit = Math.max(0, a.creditLimitPaise || 0);
    const out = Math.max(0, a.outstandingPaise || 0);
    const isOverdue = out > 0 && a.nextDueDate && new Date(a.nextDueDate) < now;
    return {
      accountId: String(a._id),
      buyerId: String((a.buyerId as unknown as { _id?: unknown })?._id || a.buyerId),
      name: (a.buyerId as unknown as { fullName?: string })?.fullName || 'Retailer',
      limitPaise: limit,
      outstandingPaise: out,
      availablePaise: Math.max(0, limit - out),
      overduePaise: isOverdue ? out : 0,
      utilizationPct: limit > 0 ? Number(Math.min(100, (out / limit) * 100).toFixed(1)) : 0,
    };
  });

  // Chart 8 Payment Collection (Payments + Credit Repayments deduplicated, plus Refunds/Failed)
  const seenPayRefs = new Set<string>();
  const payModeMap = new Map<string, { mode: string; collectedPaise: number; pendingPaise: number; failedPaise: number }>();
  const payTrendMap = new Map<string, { date: string; collectedPaise: number; pendingPaise: number; refundedPaise: number }>();

  let totalCollectedPaise = 0;
  let pendingCollectionPaise = 0;
  let failedCollectionPaise = 0;

  for (const p of periodPayments) {
    const ref = p.paymentRef || String(p._id);
    if (seenPayRefs.has(ref)) continue;
    seenPayRefs.add(ref);
    const mKey = (p.mode || 'upi').toUpperCase();
    const mRow = payModeMap.get(mKey) || { mode: mKey, collectedPaise: 0, pendingPaise: 0, failedPaise: 0 };
    const dayStr = getIstParts(new Date((p as { createdAt?: Date }).createdAt || now)).dayStr;
    const tRow = payTrendMap.get(dayStr) || { date: dayStr, collectedPaise: 0, pendingPaise: 0, refundedPaise: 0 };

    if (p.status === 'verified') {
      mRow.collectedPaise += p.amountPaise || 0;
      tRow.collectedPaise += p.amountPaise || 0;
      totalCollectedPaise += p.amountPaise || 0;
    } else if (p.status === 'pending' || p.status === 'initiated') {
      mRow.pendingPaise += p.amountPaise || 0;
      tRow.pendingPaise += p.amountPaise || 0;
      pendingCollectionPaise += p.amountPaise || 0;
    } else if (p.status === 'failed') {
      mRow.failedPaise += p.amountPaise || 0;
      failedCollectionPaise += p.amountPaise || 0;
    } else if (p.status === 'refunded') {
      tRow.refundedPaise += p.amountPaise || 0;
    }
    payModeMap.set(mKey, mRow);
    payTrendMap.set(dayStr, tRow);
  }

  for (const rep of periodRepayments) {
    const ref = rep.transactionRef || String(rep._id);
    if (seenPayRefs.has(ref)) continue;
    seenPayRefs.add(ref);
    const mKey = `CREDIT (${(rep.paymentMethod || 'CASH/UPI').toUpperCase()})`;
    const mRow = payModeMap.get(mKey) || { mode: mKey, collectedPaise: 0, pendingPaise: 0, failedPaise: 0 };
    const dayStr = getIstParts(new Date((rep as { createdAt?: Date }).createdAt || now)).dayStr;
    const tRow = payTrendMap.get(dayStr) || { date: dayStr, collectedPaise: 0, pendingPaise: 0, refundedPaise: 0 };

    mRow.collectedPaise += rep.amountPaise || 0;
    tRow.collectedPaise += rep.amountPaise || 0;
    totalCollectedPaise += rep.amountPaise || 0;

    payModeMap.set(mKey, mRow);
    payTrendMap.set(dayStr, tRow);
  }

  const netCollectedPaise = Math.max(0, totalCollectedPaise - (refSummary.rangeRefundedPaise || 0));
  const totalDuePaise = pendingCollectionPaise + creditOutstandingPaise;

  return {
    range,
    from,
    to,
    timezone,
    monthlyMode,
    topLimit,
    lastUpdatedAt: now.toISOString(),
    stats: {
      revenue: {
        totalRevenuePaise,
        todayRevenuePaise,
        monthlyRevenuePaise,
        refundsDeductedPaise: refSummary.totalRefundedPaise || 0,
      },
      retailers: {
        totalRetailers,
        activeRetailers,
        newRetailers,
      },
      orders: {
        totalOrders: ordStats.totalOrders || 0,
        pendingOrders: ordStats.pendingOrders || 0,
        completedOrders: ordStats.completedOrders || 0,
        cancelledOrders: ordStats.cancelledOrders || 0,
        lifetimeTotalOrders: allOrderIdsDocs.length,
      },
      products: {
        totalProducts: totalProductsCount,
        approvedProducts: approvedProductsCount,
        lowStock: lowStockCount,
      },
      finance: {
        totalCommissionPaise,
        reversedCommissionPaise,
        pendingSettlementPaise,
        completedSettlementPaise,
        availableBalancePaise,
      },
      credit: {
        creditIssuedPaise,
        creditOutstandingPaise,
        overdueAmountPaise,
        totalCreditLimitPaise,
      },
    },
    charts: {
      dailySales: dailySalesAgg.map((d) => ({
        date: String(d._id),
        revenuePaise: d.revenuePaise || 0,
        orders: d.orders || 0,
      })),
      monthlyRevenue: (() => {
        if (monthlyMode === 'yearly') {
          return yearlyRevAgg.map((y) => ({
            period: String(y._id),
            month: String(y._id),
            revenuePaise: y.revenuePaise || 0,
            orders: y.orders || 0,
          }));
        }
        const byMonth = new Map<string, { revenuePaise: number; orders: number }>();
        for (const m of monthlyRevAgg) {
          byMonth.set(String(m._id), {
            revenuePaise: m.revenuePaise || 0,
            orders: m.orders || 0,
          });
        }
        const nowIst = getIstParts(now);
        const continuousKeys: string[] = [];
        for (let offset = 11; offset >= 0; offset--) {
          const d = new Date(Date.UTC(nowIst.year, nowIst.month - offset, 1));
          const key = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
          continuousKeys.push(key);
          if (!byMonth.has(key)) {
            byMonth.set(key, { revenuePaise: 0, orders: 0 });
          }
        }
        const allSortedKeys = Array.from(byMonth.keys()).sort((a, b) => a.localeCompare(b));
        return allSortedKeys.map((key) => {
          const row = byMonth.get(key) || { revenuePaise: 0, orders: 0 };
          return {
            period: key,
            month: key,
            revenuePaise: row.revenuePaise,
            orders: row.orders,
          };
        });
      })(),
      yearlyRevenue: yearlyRevAgg.map((y) => ({
        year: String(y._id),
        revenuePaise: y.revenuePaise || 0,
        orders: y.orders || 0,
      })),
      orderTrends: orderTrendsAgg.map((t) => ({
        date: String(t._id),
        total: t.total || 0,
        pending: t.pending || 0,
        completed: t.completed || 0,
        cancelled: t.cancelled || 0,
      })),
      retailerRevenue: retailerRevAgg.map((r) => ({
        buyerId: String(r._id),
        relationshipId: relByBuyer.get(String(r._id)) || null,
        name: r.buyer?.fullName || 'Retailer',
        revenuePaise: r.revenuePaise || 0,
        orders: r.orders || 0,
        avgOrderValuePaise: r.orders ? Math.round((r.revenuePaise || 0) / r.orders) : 0,
      })),
      categorySales,
      topProducts: topProductsAgg.map((p) => ({
        productId: String(p.productId),
        name: p.name || 'Product',
        sku: p.sku || '',
        image: p.image || '',
        qty: p.qty || 0,
        revenuePaise: p.revenuePaise || 0,
        ordersCount: p.ordersCount || 0,
      })),
      creditUtilization: creditUtilizationAccounts,
      creditUtilizationSummary: {
        totalCreditLimitPaise,
        creditUtilizedPaise: creditOutstandingPaise,
        availableCreditPaise,
        outstandingCreditPaise: creditOutstandingPaise,
        overdueCreditPaise: overdueAmountPaise,
        utilizationPct,
      },
      paymentCollection: Array.from(payModeMap.values()),
      paymentCollectionTrends: Array.from(payTrendMap.values()).sort((a, b) => a.date.localeCompare(b.date)),
      paymentCollectionSummary: {
        totalDuePaise,
        totalCollectedPaise: netCollectedPaise,
        pendingCollectionPaise,
        overdueCollectionPaise: overdueAmountPaise,
        failedPaise: failedCollectionPaise,
        refundedPaise: refSummary.rangeRefundedPaise || 0,
      },
    },
  };
}
